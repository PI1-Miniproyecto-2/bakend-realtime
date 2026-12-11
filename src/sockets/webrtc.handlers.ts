import { performance } from 'node:perf_hooks';
import type { IssueIceConfig } from '../services/ice-config.service';
import type { createMediaAccess } from '../services/media-access.service';
import type { MediaSession, createMediaSessions } from '../services/media-session.service';
import { isRoomId } from '../services/room.service';
import { RoomError, type IceCandidate, type PresentationState, type RealtimeServer, type RealtimeSocket, type Reply } from './contracts';
import { leaveStudy, roomIdFrom, studyChannel } from './room.handlers';

const MAX_PENDING = 128;
const BURST = 256;
const PER_SECOND = 128;
const SHARE_ID = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;

function screenShareId(value: unknown) {
  if (typeof value !== 'string' || value.length !== 36 || !SHARE_ID.test(value)) {
    throw new RoomError('INVALID_SCREEN_SHARE');
  }
  return value;
}

function description<T extends 'offer' | 'answer'>(value: unknown, type: T) {
  if (!value || typeof value !== 'object' || !('type' in value) || value.type !== type ||
      !('sdp' in value) || typeof value.sdp !== 'string' || !value.sdp.trim() ||
      Buffer.byteLength(JSON.stringify(value.sdp)) > 28 * 1024) {
    throw new RoomError('INVALID_SDP');
  }
  return { type, sdp: value.sdp };
}

function fields(payload: unknown): Record<string, unknown> {
  return payload !== null && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : {};
}

function optionalText(value: unknown): value is string | null | undefined {
  return value === undefined || value === null ||
    (typeof value === 'string' && value.length <= 256);
}

function iceCandidate(value: unknown): IceCandidate | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RoomError('INVALID_ICE');
  const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = value as Record<string, unknown>;
  if (typeof candidate !== 'string' || Buffer.byteLength(candidate) > 4096 ||
      !optionalText(sdpMid) || !optionalText(usernameFragment) ||
      (sdpMLineIndex !== undefined && sdpMLineIndex !== null &&
        (typeof sdpMLineIndex !== 'number' || !Number.isInteger(sdpMLineIndex) ||
          sdpMLineIndex < 0 || sdpMLineIndex > 65535)) ||
      (candidate !== '' && (!/^candidate:\S/.test(candidate) || /[\r\n\0]/.test(candidate) ||
        (!sdpMid && sdpMLineIndex == null)))) {
    throw new RoomError('INVALID_ICE');
  }
  return { candidate, sdpMid, sdpMLineIndex, usernameFragment };
}

export function registerWebrtcHandlers(
  io: RealtimeServer,
  socket: RealtimeSocket,
  access: ReturnType<typeof createMediaAccess>,
  media: ReturnType<typeof createMediaSessions>,
  issueIceConfig?: IssueIceConfig,
) {
  const lifetime = new AbortController();
  let tail = Promise.resolve();
  let pending = 0;
  let tokens = BURST;
  let last = performance.now();

  type Session = NonNullable<ReturnType<typeof media.get>>;

  function fail<T>(ack: Reply<T> | undefined, cause: unknown) {
    if (!socket.connected) return;
    const failure = cause instanceof RoomError ? cause : new RoomError('INTERNAL_ERROR');
    const error = { code: failure.code, message: failure.message };
    if (typeof ack === 'function') ack({ ok: false, error });
    else socket.emit('webrtc:error', error);
  }

  async function reply<T>(
    ack: Reply<T> | undefined, operation: () => Promise<T>, beforeAck?: () => void,
  ) {
    if (lifetime.signal.aborted) return;
    try {
      const data = await operation();
      if (socket.connected && typeof ack === 'function') {
        beforeAck?.();
        ack({ ok: true, data });
      }
    } catch (cause) {
      fail(ack, cause);
    }
  }

  function schedule<T>(ack: Reply<T> | undefined, operation: () => Promise<T>) {
    const now = performance.now();
    tokens = Math.min(BURST, tokens + (now - last) * PER_SECOND / 1000);
    last = now;
    if (pending >= MAX_PENDING || tokens < 1) {
      fail(ack, new RoomError('MEDIA_LIMIT'));
      return false;
    }

    tokens--;
    pending++;
    tail = tail.then(() => reply(ack, operation)).finally(() => pending--);
    return true;
  }

  // Una identidad revocada afecta a toda la conexión, con el alcance que
  // tenía al empezar la comprobación. Las membresías nuevas quedan fuera.
  function identityEviction(member: RealtimeSocket) {
    const prefix = studyChannel('');
    const memberships = [...member.rooms]
      .filter(channel => channel.startsWith(prefix))
      .map(channel => {
        const roomId = channel.slice(prefix.length);
        const study = media.study(roomId, member);
        return { roomId, study, session: study?.media };
      });
    return () => Promise.all(memberships.map(({ roomId, study, session }) => {
      if (study && media.study(roomId, member) === study && study.media === session) {
        return leaveStudy(io, member, roomId);
      }
    }));
  }

  async function requireAccess(
    roomId: string,
    signal: AbortSignal,
    current: () => boolean,
    stale: 'NOT_JOINED' | 'MEDIA_NOT_JOINED',
  ) {
    if (!current()) throw new RoomError(stale);
    const evictIdentity = identityEviction(socket);
    const result = await access(socket, roomId, [signal], current);
    if (!current()) throw new RoomError(stale);
    if (result === 'unavailable') throw new RoomError('INTERNAL_ERROR');
    if (result !== 'allowed') {
      if (result === 'identity') await evictIdentity();
      else await leaveStudy(io, socket, roomId);
      throw new RoomError('FORBIDDEN');
    }
  }

  function requireParticipant(roomId: string, expected: Session | undefined) {
    if (!expected || media.get(roomId, socket) !== expected) throw new RoomError('MEDIA_NOT_JOINED');
    return expected;
  }

  let iceTokens = 4;
  let lastIceRequest = performance.now();
  let pendingIceConfig = false;

  socket.on('webrtc:ice-config', (payload, ack) => {
    const now = performance.now();
    iceTokens = Math.min(4, iceTokens + (now - lastIceRequest) / 10_000);
    lastIceRequest = now;
    if (pendingIceConfig || iceTokens < 1) {
      fail(ack, new RoomError('MEDIA_LIMIT'));
      return;
    }
    iceTokens--;
    pendingIceConfig = true;
    let current: (() => boolean) | undefined;
    void reply(ack, async () => {
      const roomId = roomIdFrom(payload);
      const study = media.study(roomId, socket);
      if (!study) throw new RoomError('NOT_JOINED');
      current = () => !lifetime.signal.aborted && media.study(roomId, socket) === study;
      await requireAccess(roomId, study.controller.signal, current, 'NOT_JOINED');
      if (!current()) throw new RoomError('NOT_JOINED');
      const issued = issueIceConfig?.(roomId, socket.data.uid, study.controller.signal);
      const config = issued instanceof Promise
        ? await issued.catch(() => {
          throw new RoomError(current?.() ? 'INTERNAL_ERROR' : 'NOT_JOINED');
        })
        : issued;
      if (issued instanceof Promise) {
        await requireAccess(roomId, study.controller.signal, current, 'NOT_JOINED');
      }
      if (!config) throw new RoomError('ICE_NOT_CONFIGURED');
      return config;
    }, () => {
      if (!current?.()) throw new RoomError('NOT_JOINED');
    }).finally(() => { pendingIceConfig = false; });
  });

  socket.on('webrtc:join', (payload, ack) => {
    const requestedRoom = fields(payload).roomId;
    // La sesión se reserva al recibir el paquete, antes de alcanzar la cola.
    let session: MediaSession | undefined;
    if (schedule(ack, async () => {
      const roomId = roomIdFrom(payload);
      const current = () => !lifetime.signal.aborted && (session
        ? !session.controller.signal.aborted
        : !media.study(roomId, socket));
      const signal = session?.controller.signal ?? lifetime.signal;
      await requireAccess(roomId, signal, current, 'NOT_JOINED');
      if (!session || !current()) throw new RoomError('NOT_JOINED');
      return media.join(roomId, socket, session);
    }) && isRoomId(requestedRoom)) {
      session = media.prepare(requestedRoom, socket);
    }
  });

  socket.on('webrtc:leave', (payload, ack) => {
    void reply(ack, async () => {
      const roomId = roomIdFrom(payload);
      media.remove(roomId, socket);

      // La salida se aplica antes de verificar el acceso residual a study.
      const study = media.study(roomId, socket);
      const check = new AbortController();
      study?.leaveCheck?.abort();
      if (study) study.leaveCheck = check;
      const current = () => !lifetime.signal.aborted && !check.signal.aborted &&
        media.study(roomId, socket) === study && (!study || study.leaveCheck === check);
      const signals = study ? [study.controller.signal, check.signal] : [lifetime.signal];
      const evictIdentity = identityEviction(socket);
      const result = await access(socket, roomId, signals, current, !!study);
      if (!current()) return { roomId };
      if (study) delete study.leaveCheck;
      if (result === 'unavailable') throw new RoomError('INTERNAL_ERROR');
      if (result !== 'allowed') {
        if (result === 'identity') await evictIdentity();
        else await leaveStudy(io, socket, roomId);
        throw new RoomError('FORBIDDEN');
      }
      return { roomId };
    });
  });

  function relay(
    payload: unknown,
    ack: Reply<{ roomId: string }> | undefined,
    prepare: (input: Record<string, unknown>) => (target: RealtimeSocket, roomId: string) => void,
  ) {
    const input = fields(payload);
    const requestedRoom = input.roomId;
    const requestedPeer = input.targetPeerId;
    const target = typeof requestedPeer === 'string' && requestedPeer.length <= 128 &&
      requestedPeer !== socket.id ? io.sockets.sockets.get(requestedPeer) : undefined;
    const targetSession = target && typeof requestedRoom === 'string'
      ? media.get(requestedRoom, target)
      : undefined;
    const senderSession = typeof requestedRoom === 'string' ? media.get(requestedRoom, socket) : undefined;

    schedule(ack, async () => {
      const roomId = roomIdFrom(payload);
      const send = prepare(input);
      const sender = requireParticipant(roomId, senderSession);
      const senderCurrent = () => media.get(roomId, socket) === sender;
      const targetCurrent = () => !!target && !!targetSession && media.get(roomId, target) === targetSession;
      const recipient = targetCurrent() ? target : undefined;
      if (targetSession && !recipient) throw new RoomError('INVALID_TARGET');
      const signals = targetSession
        ? [sender.controller.signal, targetSession.controller.signal]
        : [sender.controller.signal];
      const evictSenderIdentity = identityEviction(socket);
      const evictTargetIdentity = recipient && identityEviction(recipient);
      const [senderAccess, targetAccess] = await Promise.all([
        access(socket, roomId, signals, senderCurrent),
        recipient ? access(recipient, roomId, signals, targetCurrent) : 'missing',
      ]);

      requireParticipant(roomId, sender);
      if (recipient && !targetCurrent()) throw new RoomError('INVALID_TARGET');
      if (senderAccess === 'unavailable') throw new RoomError('INTERNAL_ERROR');
      if (senderAccess !== 'allowed') {
        if (senderAccess === 'identity') await evictSenderIdentity();
        else await leaveStudy(io, socket, roomId);
        throw new RoomError('FORBIDDEN');
      }
      if (!recipient || targetAccess !== 'allowed') {
        if (targetAccess === 'identity') await evictTargetIdentity?.();
        if (recipient && targetAccess === 'membership') await leaveStudy(io, recipient, roomId);
        throw new RoomError('INVALID_TARGET');
      }
      send(recipient, roomId);
      return { roomId };
    });
  }

  const origin = (roomId: string) => ({ roomId, fromPeerId: socket.id, fromUid: socket.data.uid });

  socket.on('webrtc:offer', (payload, ack) => relay(payload, ack, input => {
    const sdp = description(input.description, 'offer');
    return (target, roomId) => target.emit('webrtc:offer', { ...origin(roomId), description: sdp });
  }));

  socket.on('webrtc:answer', (payload, ack) => relay(payload, ack, input => {
    const sdp = description(input.description, 'answer');
    return (target, roomId) => target.emit('webrtc:answer', { ...origin(roomId), description: sdp });
  }));

  socket.on('webrtc:ice-candidate', (payload, ack) => relay(payload, ack, input => {
    const candidate = iceCandidate(input.candidate);
    return (target, roomId) => target.emit('webrtc:ice-candidate', { ...origin(roomId), candidate });
  }));

  socket.on('webrtc:media-state', (payload, ack) => {
    const input = fields(payload);
    const roomId = input.roomId;
    const receivedSession = typeof roomId === 'string' ? media.get(roomId, socket) : undefined;

    schedule(ack, async () => {
      const roomId = roomIdFrom(payload);
      const { cameraEnabled, micEnabled } = input;
      if (typeof cameraEnabled !== 'boolean' || typeof micEnabled !== 'boolean') {
        throw new RoomError('INVALID_MEDIA_STATE');
      }

      const session = requireParticipant(roomId, receivedSession);
      await requireAccess(roomId, session.controller.signal, () => media.get(roomId, socket) === session,
        'MEDIA_NOT_JOINED');
      const participant = requireParticipant(roomId, session).participant;
      participant.cameraEnabled = cameraEnabled;
      participant.micEnabled = micEnabled;
      media.publishState(roomId, participant);
      return { roomId };
    });
  });

  function screenShare(payload: unknown, ack: Reply<PresentationState> | undefined, stop: boolean) {
    const { roomId: requestedRoom, shareId } = fields(payload);
    const receivedSession = typeof requestedRoom === 'string' ? media.get(requestedRoom, socket) : undefined;

    schedule(ack, async () => {
      const roomId = roomIdFrom(payload);
      const id = stop ? screenShareId(shareId) : undefined;
      const session = requireParticipant(roomId, receivedSession);
      await requireAccess(roomId, session.controller.signal, () => media.get(roomId, socket) === session,
        'MEDIA_NOT_JOINED');
      const current = requireParticipant(roomId, session);
      // La adquisición y la mutación son síncronas tras verificar la sesión vigente.
      return id
        ? media.stopPresentation(roomId, current, id)
        : media.startPresentation(roomId, current);
    });
  }

  socket.on('webrtc:screen-share:start', (payload, ack) => screenShare(payload, ack, false));
  socket.on('webrtc:screen-share:stop', (payload, ack) => screenShare(payload, ack, true));

  const cleanup = () => {
    lifetime.abort();
    media.removeSocket(socket);
  };
  socket.on('disconnecting', cleanup);
  socket.on('disconnect', cleanup);
  return () => tail;
}
