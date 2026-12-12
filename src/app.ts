import { serveDocs } from './docs/http';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { socketAuth, type TokenVerifier } from './middlewares/socket-auth.middleware';
import type { CompleteProfileCheck } from './services/profile.service';
import type { MessageStore } from './services/message.service';
import { denyRoomAccess, type RoomAuthorizer } from './services/room.service';
import type { RealtimeServer } from './sockets/contracts';
import { registerRoomHandlers } from './sockets/room.handlers';
import type { Firestore } from 'firebase-admin/firestore';
import { registerWebrtcHandlers } from './sockets/webrtc.handlers';
import type { IssueIceConfig } from './services/ice-config.service';
import { createMediaAccess } from './services/media-access.service';
import { createMediaSessions } from './services/media-session.service';
import { registerRoomEvents } from './services/room-events.service';

interface AppOptions {
  origins: readonly string[];
  verifyToken: TokenVerifier;
  messages: MessageStore;
  hasCompleteProfile: CompleteProfileCheck;
  authorizer?: RoomAuthorizer;
  firestore?: Firestore;
  issueIceConfig?: IssueIceConfig;
}

export function createApp(options: AppOptions) {
  const http = createServer((request, response) => {
    if (serveDocs(request, response)) return;
    const healthy = request.method === 'GET' && request.url === '/health';
    response.writeHead(healthy ? 200 : 404, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(healthy ? { status: 'ok' } : { error: 'Not found' }));
  });
  const allowedOrigins = new Set(options.origins);
  const io: RealtimeServer = new Server(http, {
    cors: { origin: [...allowedOrigins] },
    allowRequest(request, accept) {
      const origin = request.headers.origin;
      accept(null, origin === undefined || allowedOrigins.has(origin));
    },
    maxHttpBufferSize: 32 * 1024,
  });
  const media = createMediaSessions(io);
  const authorizer = options.authorizer ?? denyRoomAccess;
  const access = createMediaAccess(authorizer);
  const closeRoomEvents = options.firestore
  ? registerRoomEvents(io, options.firestore)
  : () => {};
  const sessions = new Set<() => Promise<void>>();
  io.use(socketAuth(options.verifyToken, options.hasCompleteProfile));
  io.on('connection', socket => {
    const drainRoom = registerRoomHandlers(io, socket, authorizer, options.messages);
    const drainMedia = registerWebrtcHandlers(io, socket, access, media, options.issueIceConfig);
    const drain = async () => { await Promise.all([drainRoom(), drainMedia()]); };
    sessions.add(drain);
    socket.on('disconnect', () => {
      void drain().finally(() => sessions.delete(drain));
    });
  });

  let shutdown: Promise<void> | undefined;
  return {
    http,
    close() {
      return shutdown ??= close();
    },
  };

  async function close() {
    closeRoomEvents();
    media.close();
    await io.close();
    await Promise.all([...sessions].map(drain => drain()));
  }
}
