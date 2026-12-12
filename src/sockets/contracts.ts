import type { IceConfig } from '../services/ice-config.service';
import type { MediaParticipant } from '../models/media-participant';

import type { Server, Socket } from 'socket.io';
import type { Message, MessageHistory } from '../models/message';

export const messages = {
  INVALID_SDP: 'Descripción SDP inválida',
  ICE_NOT_CONFIGURED: 'El servicio no tiene servidores ICE configurados',
  INVALID_ICE: 'Candidato ICE inválido',
  INVALID_SCREEN_SHARE: 'Identificador de presentación inválido',
  SCREEN_SHARE_BUSY: 'Ya existe una presentación activa en la sala',
  INVALID_MEDIA_STATE: 'Los estados de cámara y micrófono deben ser booleanos',
  INVALID_TARGET: 'El participante destinatario no está disponible',
  MEDIA_NOT_JOINED: 'Debes entrar a la videollamada primero',
  MEDIA_LIMIT: 'Demasiadas operaciones de videollamada',
  INVALID_ROOM: 'Identificador de sala inválido',
  FORBIDDEN: 'Acceso a la sala denegado',
  NOT_JOINED: 'Debes entrar a la sala primero',
  INVALID_MESSAGE: 'El mensaje debe tener entre 1 y 2000 caracteres',
  INTERNAL_ERROR: 'No se pudo completar la operación',
  PERSISTENCE_ERROR: 'No se pudo guardar el mensaje',

  // US-08-08: Errores del historial.
  INVALID_HISTORY_LIMIT: 'El límite debe ser un número entero entre 1 y 50',
  INVALID_HISTORY_CURSOR: 'La referencia del historial es inválida',
  HISTORY_ERROR: 'No se pudo recuperar el historial de mensajes',
};

export class RoomError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
  }
}

export interface ErrorBody {
  code: keyof typeof messages;
  message: string;
}

export type Reply<T> = (
  result:
    | { ok: true; data: T }
    | { ok: false; error: ErrorBody }
) => void;

export interface RoomPayload {
  roomId: string;
}

export interface Presence extends RoomPayload {
  users: string[];
}

export interface Presentation {
  shareId: string;
  peerId: string;
  uid: string;
}

export interface PresentationState extends RoomPayload {
  presentation: Presentation | null;
}

export interface Participants extends PresentationState {
  participants: MediaParticipant[];
}

export interface MediaJoin extends Participants {
  peerId: string;
}

export type ParticipantEvent = RoomPayload & MediaParticipant;

export interface IceCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

export interface SignalOrigin extends RoomPayload {
  fromPeerId: string;
  fromUid: string;
}

export interface DescriptionSignal<T extends 'offer' | 'answer'> extends SignalOrigin {
  description: { type: T; sdp: string };
}

export interface ClientEvents {
  'webrtc:screen-share:start': (payload: unknown, ack?: Reply<PresentationState>) => void;
  'webrtc:screen-share:stop': (payload: unknown, ack?: Reply<PresentationState>) => void;
  'webrtc:ice-config': (payload: unknown, ack?: Reply<IceConfig>) => void;
  'webrtc:join': (payload: unknown, ack?: Reply<MediaJoin>) => void;
  'webrtc:leave': (payload: unknown, ack?: Reply<RoomPayload>) => void;
  'webrtc:offer': (payload: unknown, ack?: Reply<RoomPayload>) => void;
  'webrtc:answer': (payload: unknown, ack?: Reply<RoomPayload>) => void;
  'webrtc:ice-candidate': (payload: unknown, ack?: Reply<RoomPayload>) => void;
  'webrtc:media-state': (payload: unknown, ack?: Reply<RoomPayload>) => void;

  'room:join': (
    payload: unknown,
    ack?: Reply<RoomPayload>
  ) => void;

  'room:leave': (
    payload: unknown,
    ack?: Reply<RoomPayload>
  ) => void;

  'chat:send': (
    payload: unknown,
    ack?: Reply<Message>
  ) => void;

  // US-08-08: Solicitar historial paginado.
  'chat:history': (
    payload: unknown,
    ack?: Reply<MessageHistory>
  ) => void;
}

export interface ServerEvents {
  'webrtc:screen-share:state': (payload: PresentationState) => void;
  'webrtc:participants': (payload: Participants) => void;
  'webrtc:participant-joined': (payload: ParticipantEvent) => void;
  'webrtc:participant-left': (payload: ParticipantEvent) => void;
  'webrtc:offer': (payload: DescriptionSignal<'offer'>) => void;
  'webrtc:answer': (payload: DescriptionSignal<'answer'>) => void;
  'webrtc:ice-candidate': (payload: SignalOrigin & { candidate: IceCandidate | null }) => void;
  'webrtc:media-state': (payload: ParticipantEvent) => void;
  'webrtc:error': (error: ErrorBody) => void;

  'chat:message': (message: Message) => void;
  'room:users': (presence: Presence) => void;
  'room:error': (error: ErrorBody) => void;

  // US-10-06: Notificar edición de sala.
  'room:updated': (payload: {
    roomId: string;
    name: string;
  }) => void;

  // US-11-06: Notificar eliminación de sala.
  'room:deleted': (payload: {
    roomId: string;
  }) => void;
}

interface Session {
  uid: string;
  revalidate: (signal?: AbortSignal) => Promise<boolean>;
}

export type RealtimeServer = Server<
  ClientEvents,
  ServerEvents,
  Record<never, never>,
  Session
>;

export type RealtimeSocket = Socket<
  ClientEvents,
  ServerEvents,
  Record<never, never>,
  Session
>;
