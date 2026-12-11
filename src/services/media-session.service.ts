import { randomUUID } from 'node:crypto';
import type { MediaParticipant } from '../models/media-participant';
import { RoomError, type Presentation, type PresentationState, type RealtimeServer, type RealtimeSocket } from '../sockets/contracts';
import { studyChannel } from '../sockets/room.handlers';

const mediaChannel = (roomId: string) => `media:${roomId}`;

export interface MediaSession {
  controller: AbortController;
  participant?: MediaParticipant;
}

export function createMediaSessions(io: RealtimeServer) {
  const rooms = new Map<string, Map<string, MediaParticipant>>();
  const presentations = new Map<string, { owner: MediaSession; presentation: Presentation }>();
  const studies = new WeakMap<RealtimeSocket, Map<string, {
    controller: AbortController;
    media?: MediaSession;
    leaveCheck?: AbortController;
  }>>();
  const adapter = io.sockets.adapter;
  let closing = false;

  function study(roomId: string, socket: RealtimeSocket) {
    if (closing || !socket.connected || !socket.rooms.has(studyChannel(roomId))) return;
    const memberships = studies.get(socket) ?? new Map();
    studies.set(socket, memberships);
    let membership = memberships.get(roomId);
    if (!membership) {
      membership = { controller: new AbortController() };
      memberships.set(roomId, membership);
    }
    return membership;
  }

  function get(roomId: string, socket: RealtimeSocket):
    (MediaSession & { participant: MediaParticipant }) | undefined {
    const session = study(roomId, socket)?.media;
    if (session?.participant && socket.rooms.has(mediaChannel(roomId))) {
      return session as MediaSession & { participant: MediaParticipant };
    }
  }

  function prepare(roomId: string, socket: RealtimeSocket) {
    const membership = study(roomId, socket);
    if (!membership) return;
    if (!membership.media) {
      membership.leaveCheck?.abort();
      delete membership.leaveCheck;
      membership.media = { controller: new AbortController() };
    }
    return membership.media;
  }

  function presentationState(roomId: string): PresentationState {
    return { roomId, presentation: presentations.get(roomId)?.presentation ?? null };
  }

  function publishPresentation(roomId: string) {
    const state = presentationState(roomId);
    io.to(mediaChannel(roomId)).emit('webrtc:screen-share:state', state);
    return state;
  }

  function snapshot(roomId: string) {
    return {
      ...presentationState(roomId),
      participants: Array.from(rooms.get(roomId)?.values() ?? [], member => ({ ...member })),
    };
  }

  function remove(roomId: string, socket: RealtimeSocket) {
    const membership = studies.get(socket)?.get(roomId);
    const session = membership?.media;
    if (membership && session) {
      session.controller.abort();
      delete membership.media;
    }
    const room = rooms.get(roomId);
    const participant = room?.get(socket.id);
    if (!room || !participant) return;

    room.delete(socket.id);
    if (!room.size) rooms.delete(roomId);
    const released = session !== undefined && presentations.get(roomId)?.owner === session;
    if (released) presentations.delete(roomId);
    if (socket.rooms.has(mediaChannel(roomId))) void socket.leave(mediaChannel(roomId));
    if (released) publishPresentation(roomId);
    const event = { roomId, ...participant };
    socket.emit('webrtc:participant-left', event);
    io.to(mediaChannel(roomId)).emit('webrtc:participant-left', event);
    io.to(mediaChannel(roomId)).emit('webrtc:participants', snapshot(roomId));
  }

  function endStudy(roomId: string, socket: RealtimeSocket) {
    const memberships = studies.get(socket);
    const membership = memberships?.get(roomId);
    membership?.controller.abort();
    membership?.leaveCheck?.abort();
    remove(roomId, socket);
    memberships?.delete(roomId);
  }

  function onLeave(channel: string, peerId: string) {
    const socket = io.sockets.sockets.get(peerId);
    if (!socket) return;
    if (channel.startsWith('study:')) endStudy(channel.slice('study:'.length), socket);
    if (channel.startsWith('media:')) remove(channel.slice('media:'.length), socket);
  }

  adapter.on('leave-room', onLeave);

  return {
    study,
    prepare,
    get,
    join(roomId: string, socket: RealtimeSocket, session: MediaSession) {
      if (study(roomId, socket)?.media !== session) throw new RoomError('NOT_JOINED');
      if (!session.participant) {
        // El adaptador en memoria incorpora el socket de forma síncrona.
        void socket.join(mediaChannel(roomId));
        const participant = {
          peerId: socket.id, uid: socket.data.uid, cameraEnabled: false, micEnabled: false,
        };
        session.participant = participant;
        const room = rooms.get(roomId) ?? new Map<string, MediaParticipant>();
        room.set(socket.id, participant);
        rooms.set(roomId, room);
        socket.to(mediaChannel(roomId)).emit('webrtc:participant-joined', { roomId, ...participant });
        io.to(mediaChannel(roomId)).emit('webrtc:participants', snapshot(roomId));
      }
      return { ...snapshot(roomId), peerId: socket.id };
    },
    startPresentation(roomId: string, owner: MediaSession & { participant: MediaParticipant }) {
      const active = presentations.get(roomId);
      if (active) {
        if (active.owner !== owner) throw new RoomError('SCREEN_SHARE_BUSY');
        return presentationState(roomId);
      }

      const { peerId, uid } = owner.participant;
      presentations.set(roomId, { owner, presentation: { shareId: randomUUID(), peerId, uid } });
      return publishPresentation(roomId);
    },
    stopPresentation(roomId: string, owner: MediaSession, shareId: string) {
      const active = presentations.get(roomId);
      if (!active) return presentationState(roomId);
      if (active.owner !== owner) throw new RoomError('FORBIDDEN');
      if (active.presentation.shareId !== shareId) return presentationState(roomId);

      presentations.delete(roomId);
      return publishPresentation(roomId);
    },
    remove,
    removeSocket(socket: RealtimeSocket) {
      for (const roomId of studies.get(socket)?.keys() ?? []) endStudy(roomId, socket);
    },
    publishState(roomId: string, participant: MediaParticipant) {
      io.to(mediaChannel(roomId)).emit('webrtc:media-state', { roomId, ...participant });
    },
    close() {
      closing = true;
      for (const socket of io.sockets.sockets.values()) {
        for (const roomId of studies.get(socket)?.keys() ?? []) endStudy(roomId, socket);
      }
      adapter.off('leave-room', onLeave);
    },
  };
}
