import { messages, type ClientEvents, type ServerEvents } from '../sockets/contracts';
import * as m from './models';

export const guide = [
  'maxLength cuenta puntos de código. Aplica también x-maxUtf16 en unidades UTF-16, x-maxTrimmedUtf16 después de trim(), x-maxUtf8Bytes en bytes UTF-8 y x-maxJsonBytes en bytes UTF-8 de JSON.stringify del campo, incluidas comillas y escapes. Los validadores estándar pueden ignorar estas extensiones.',
  'UNAUTHENTICATED corresponde al handshake. FORBIDDEN indica pérdida o denegación de acceso. Los códigos de x-errors corresponden a cada operación. Un timeout o una desconexión del transporte no constituyen un ACK de error.',
  'Conecta a http://localhost:3001 o https://bakend-realtime.onrender.com desde un origen permitido. Usa Socket.IO 4 en el espacio / con ruta de transporte /socket.io/ (polling o WebSocket). Un cliente WebSocket puro no interpreta Socket.IO. Los canales AsyncAPI identifican eventos. study:{roomId} y media:{roomId} son grupos internos de sockets, independientes de las rutas HTTP.',
  'En el handshake envía el ID token de Firebase en auth.token. Se comprueban revocación, UID sin barras, ausencia de tenant y proveedor Google (google.com) o correo y contraseña (password). El perfil completo exige nombres, correo, avatar, proveedor, fechas y nombre de usuario normalizado con reserva única. El rechazo produce connect_error con message “Autenticación requerida” y data.code UNAUTHENTICATED.',
  'La identidad procede del socket. Espera el ACK de room:join antes de entrar en media y el de webrtc:join antes de señalizar. Se revalidan el token original, perfil y acceso a la sala activa (propietario o participante). Perder study cancela media y libera la presentación propia. Una identidad inválida en operaciones multimedia puede expulsar de varias salas. Las difusiones grupales usan la membresía vigente del adaptador. Un socket pasivo puede seguir recibiendo eventos hasta la detección.',
  'Al desconectar se retiran presencia y sesión. Al reconectar renueva auth.token, vuelve a entrar en study, recupera historial por ID sin duplicar y vuelve a entrar en media con el nuevo peerId. Descarta señales antiguas. No se garantiza ACK tras desconexión ni reproducción de eventos perdidos.',
  'Sesiones y presentaciones residen en memoria. La exclusividad solo cubre una instancia. Autorizar señalización no garantiza captura ni transmisión. El navegador gestiona permisos, pistas, negociación y conectividad ICE. Las pruebas automatizadas no demuestran entrega multimedia real.',
  'Límite de entrada de 32 KiB. La cola multimedia admite 128 pendientes por socket y ráfagas de 256 con reposición de 128/s. ICE tiene cuota propia. x-socketio-event indica el nombre en emit/on, x-ack describe el callback opcional privado y x-errors enumera los códigos aplicables. Las notificaciones no requieren ACK ni generan respuesta de error.',
];
type Operation = {
  event: string;
  action: 'receive' | 'send';
  story: string;
  description: string;
  payload: m.Model;
  errors: m.Code[];
  ack?: ReturnType<typeof m.ack>;
};
export const operations: Operation[] = [];
const room = m.object(m.room);
const study = 'Requiere study y acceso revalidado.';
const media = 'Requiere sesión media vigente y acceso revalidado.';
function receive(
  event: keyof ClientEvents,
  story: string,
  description: string,
  payload: m.Model,
  data: m.Model,
  extra: m.Code[],
) {
  const rtc = event.startsWith('webrtc:');
  const errors: m.Code[] = ['INVALID_ROOM', 'INTERNAL_ERROR', ...extra];
  if (event !== 'room:leave') errors.push('FORBIDDEN');
  if (rtc && event !== 'webrtc:leave') errors.push('MEDIA_LIMIT');
  operations.push({
    event,
    action: 'receive',
    story,
    payload,
    errors,
    ack: m.ack(data, errors),
    description:
      'Socket autenticado. ' +
      description +
      ' Sin callback, los fallos llegan al emisor por ' +
      (rtc ? 'webrtc:error.' : 'room:error.'),
  });
}
function send(
  event: keyof ServerEvents,
  story: string,
  description: string,
  payload: m.Model,
  errors: m.Code[] = [],
) {
  operations.push({
    event,
    action: 'send',
    story,
    description: 'Destinatarios autenticados. ' + description,
    payload,
    errors,
  });
}

receive(
  'room:join',
  'TS-02',
  'Verifica acceso y une a study. Incluso al repetir publica room:users al grupo.',
  room,
  room,
  [],
);
receive(
  'room:leave',
  'TS-02',
  'Sin revalidación. Sale de study y media y actualiza presencia del grupo restante. Sin efecto si ya salió.',
  room,
  room,
  [],
);
send(
  'room:users',
  'TS-02',
  'Todo study sustituye la lista de UID únicos tras entradas, salidas, desconexiones o cambios observados.',
  m.object({ ...m.room, users: m.list(m.uid) }),
);
receive(
  'chat:send',
  'TS-02',
  study +
    ' Recorta y persiste en Firestore antes de emitir chat:message a todo study. Repetir puede duplicar.',
  m.object({ ...m.room, content: m.content }),
  m.message,
  ['NOT_JOINED', 'INVALID_MESSAGE', 'PERSISTENCE_ERROR'],
);
send(
  'chat:message',
  'TS-02',
  'Todo study, incluido el autor, recibe el mensaje guardado. Deduplica por id frente al ACK.',
  m.message,
);
receive(
  'chat:history',
  'US-08',
  study +
    ' Revalida también tras leer. Solo ACK, sin difusión ni escritura. Página cronológica anterior al mensaje before de la sala. Usa nextCursor como before mientras hasMore sea verdadero.',
  m.history,
  m.page,
  ['NOT_JOINED', 'INVALID_HISTORY_LIMIT', 'INVALID_HISTORY_CURSOR', 'HISTORY_ERROR'],
);
send(
  'room:updated',
  'US-10',
  'Study recibe el primer nombre observado en Firestore y sus cambios. Sustituye el título.',
  m.object({ ...m.room, name: m.string('Álgebra') }),
);
send(
  'room:deleted',
  'US-11',
  'Study recibe aviso si la sala desaparece o queda inactiva. Se retira a todos de study y media.',
  room,
);
receive(
  'webrtc:ice-config',
  'TS-03',
  study +
    ' Solo ACK, sin ingresar en media. Una solicitud simultánea, ráfaga de cuatro y reposición cada 10 s. TURN temporal de Cloudflare o Coturn con expiresAt Unix en segundos, null para solo STUN. No registres credenciales.',
  room,
  m.ice,
  ['NOT_JOINED', 'ICE_NOT_CONFIGURED'],
);
receive(
  'webrtc:join',
  'TS-03',
  study +
    ' Crea participante por socket con cámara y micro apagados. Avisa al resto y publica lista al grupo. Repetir devuelve la instantánea sin nueva difusión.',
  room,
  m.joined,
  ['NOT_JOINED'],
);
receive(
  'webrtc:leave',
  'TS-03',
  'Retira media si existe y libera presentación antes de revalidar identidad y acceso residual a study. Avisa de la baja al grupo y al saliente. Un fallo no revierte la salida.',
  room,
  room,
  [],
);
send(
  'webrtc:participants',
  'TS-03',
  'Todo media sustituye participantes y presentación tras altas y bajas. Para resincronizar repite webrtc:join.',
  m.object(m.snapshot),
);
send(
  'webrtc:participant-joined',
  'TS-03',
  'Los demás en media añaden el nuevo peerId, incluso si ya conocen el UID.',
  m.member,
);
send(
  'webrtc:participant-left',
  'TS-03',
  'Media restante y saliente si sigue conectado eliminan el peerId tras salida, expulsión o desconexión.',
  m.member,
);
for (const type of ['offer', 'answer', 'ice-candidate'] as const) {
  const signal = m.signal(type);
  const name =
    type === 'offer' ? 'oferta SDP' : type === 'answer' ? 'respuesta SDP' : 'candidato ICE (null indica fin)';
  receive(
    `webrtc:${type}`,
    'TS-03',
    media +
      ' Revalida también al otro peer de la misma sala. Reenvía únicamente a ese destino cada ' +
      name +
      ' sin persistir ni deduplicar.',
    signal.input,
    room,
    ['MEDIA_NOT_JOINED', 'INVALID_TARGET', type === 'ice-candidate' ? 'INVALID_ICE' : 'INVALID_SDP'],
  );
  send(
    `webrtc:${type}`,
    'TS-03',
    'Solo el peer destino autorizado recibe la señal de negociación con origen derivado del socket. Procesa en el navegador cada ' +
      name +
      '.',
    signal.output,
  );
}
receive(
  'webrtc:media-state',
  'US-13',
  media + ' Sustituye ambos indicadores y difunde a todo media incluso al repetir. No controla pistas.',
  m.object({ ...m.room, ...m.flags }),
  room,
  ['MEDIA_NOT_JOINED', 'INVALID_MEDIA_STATE'],
);
send(
  'webrtc:media-state',
  'US-13',
  'Todo media incluido el emisor actualiza los indicadores del peerId, sin alterar la presentación.',
  m.member,
);
receive(
  'webrtc:screen-share:start',
  'US-14',
  media +
    ' Reserva la sala y publica el estado a media. La misma sesión obtiene la presentación activa sin redifusión. Otra recibe SCREEN_SHARE_BUSY. Un reintento antiguo tras finalizar puede reabrirla. No reintentes automáticamente por roomId. Corrección del contrato pendiente.',
  room,
  m.object(m.state),
  ['MEDIA_NOT_JOINED', 'SCREEN_SHARE_BUSY'],
);
receive(
  'webrtc:screen-share:stop',
  'US-14',
  media +
    ' Solo la sesión propietaria con UUID v4 coincidente libera y publica a media. Otra sesión recibe FORBIDDEN si está ocupada. Con ID antiguo del propietario o sala libre devuelve el estado sin cambios.',
  m.object({ ...m.room, shareId: m.shareId }),
  { ...m.object(m.state), example: { ...(room.example as object), presentation: null } },
  ['MEDIA_NOT_JOINED', 'INVALID_SCREEN_SHARE'],
);
send(
  'webrtc:screen-share:state',
  'US-14',
  'Todo media sustituye la presentación al iniciar o liberar, incluso por salida del propietario. null indica libre.',
  m.object(m.state),
);
for (const event of ['room:error', 'webrtc:error'] as const) {
  const rtc = event === 'webrtc:error';
  const codes = [
    ...new Set(
      operations
        .filter((op) => op.action === 'receive' && op.event.startsWith('webrtc:') === rtc)
        .flatMap((op) => op.errors),
    ),
  ];
  send(
    event,
    rtc ? 'TS-03' : 'TS-02',
    'El solicitante sin callback recibe el fallo de su operación. ' +
      (rtc
        ? 'Revisa el acceso antes de continuar.'
        : 'Firestore también avisa al expulsado con FORBIDDEN o a todo study con INTERNAL_ERROR si falla la observación y retira al grupo. En este caso el mensaje es “No se pudo verificar el estado de la sala”.'),
    m.failure(codes),
    codes,
  );
}

const channels: Record<string, { address: string; messages: Record<string, unknown> }> = {};
const actions: Record<string, unknown> = {};
for (const op of operations) {
  const key = op.event.replace(/[:-]/g, '_');
  const id = op.action + '_' + key;
  const channel = (channels[key] ??= { address: op.event, messages: {} });
  channel.messages[id] = {
    name: op.event,
    payload: op.payload.schema,
    examples: [{ payload: op.payload.example }],
  };
  actions[id] = {
    action: op.action,
    title: op.story + ' · ' + op.event,
    description: op.description,
    channel: { $ref: '#/channels/' + key },
    messages: [{ $ref: '#/channels/' + key + '/messages/' + id }],
    'x-socketio-event': op.event,
    'x-ack': op.ack,
    'x-errors': op.errors,
  };
}
export const asyncapi = {
  asyncapi: '3.0.0',
  info: { title: 'AulaPro · Socket.IO', version: '5.0.0', description: guide.join('\n\n') },
  channels,
  operations: actions,
  'x-error-messages': messages,
};
