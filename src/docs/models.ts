import { messages } from '../sockets/contracts';

export type Code = keyof typeof messages;
export type Model = { schema: Record<string, unknown>; example: unknown };
export function string(example: string, rules = {}): Model {
  return { schema: { type: 'string', ...rules }, example };
}
export function integer(example: number, rules = {}): Model {
  return { schema: { type: 'integer', ...rules }, example };
}
export function bool(example: boolean): Model {
  return { schema: { type: 'boolean' }, example };
}
export function nullable(model: Model): Model {
  return { schema: { oneOf: [model.schema, { type: 'null' }] }, example: model.example };
}
export function list(model: Model): Model {
  return { schema: { type: 'array', items: model.schema }, example: [model.example] };
}
export function object(fields: Record<string, Model>, optional: string[] = []): Model {
  const entries = Object.entries(fields);
  return {
    schema: {
      type: 'object',
      required: Object.keys(fields).filter((key) => !optional.includes(key)),
      properties: Object.fromEntries(entries.map(([key, field]) => [key, field.schema])),
    },
    example: Object.fromEntries(entries.map(([key, field]) => [key, field.example])),
  };
}
export function failure(codes: Code[]) {
  return object({ code: string(codes[0], { enum: codes }), message: string(messages[codes[0]]) });
}
export function ack(data: Model, codes: Code[]) {
  const success = object({ ok: { schema: { const: true }, example: true }, data });
  const error = object({ ok: { schema: { const: false }, example: false }, error: failure(codes) });
  return { oneOf: [success.schema, error.schema], examples: [success.example, error.example] };
}

export const room = { roomId: string('SalaDemo123456789012', { pattern: '^[A-Za-z0-9]{20}$' }) };
export const uid = string('usuario-demo');
const peerId = string('peer-demo');
export const flags = { cameraEnabled: bool(false), micEnabled: bool(false) };
const participant = { peerId, uid, ...flags };
export const member = object({ ...room, ...participant });
export const shareId = string('12345678-1234-4abc-8abc-123456789abc', {
  pattern: '^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-4[a-fA-F0-9]{3}-[89aAbB][a-fA-F0-9]{3}-[a-fA-F0-9]{12}$',
});
export const state = { ...room, presentation: nullable(object({ shareId, peerId, uid })) };
export const snapshot = { ...state, participants: list(object(participant)) };
export const joined = object({ ...snapshot, peerId });
export const content = string('¿Repasamos álgebra?', {
  pattern: '\\S',
  minLength: 1,
  'x-maxTrimmedUtf16': 2000,
  description: 'De 1 a 2000 unidades UTF-16 tras trim().',
});
export const message = object({
  ...room,
  id: string('mensaje1'),
  authorUid: uid,
  content,
  createdAt: string('2026-01-01T10:00:00.000Z'),
});
export const history = object(
  {
    ...room,
    limit: integer(20, { minimum: 1, maximum: 50, default: 50 }),
    before: string('mensaje2', { pattern: '^[A-Za-z0-9_-]{1,128}$' }),
  },
  ['limit', 'before'],
);
export const page = object({
  ...room,
  messages: list(message),
  hasMore: bool(true),
  nextCursor: nullable(string('mensaje1')),
});
export const ice = object({
  ...room,
  expiresAt: nullable(integer(1900000000)),
  iceServers: list(
    object(
      {
        urls: list(string('turn:relay.example.test:3478')),
        username: string('usuario-ficticio'),
        credential: string('valor-ficticio'),
      },
      ['username', 'credential'],
    ),
  ),
});
const iceText = {
  maxLength: 256,
  'x-maxUtf16': 256,
  description: 'Hasta 256 unidades UTF-16. Un carácter suplementario ocupa dos unidades.',
};
const iceFields = object(
  {
    candidate: string('candidate:1 1 UDP 100 192.0.2.1 5000 typ host', {
      pattern: '^(candidate:\\S[^\\r\\n\\u0000]*)?$',
      maxLength: 4096,
      'x-maxUtf8Bytes': 4096,
      description: 'Hasta 4096 bytes UTF-8. Si hay texto requiere sdpMid no vacío o índice no nulo.',
    }),
    sdpMid: nullable(string('0', iceText)),
    sdpMLineIndex: nullable(integer(0, { minimum: 0, maximum: 65535 })),
    usernameFragment: nullable(string('demo', iceText)),
  },
  ['sdpMid', 'sdpMLineIndex', 'usernameFragment'],
);
const candidate = nullable({
  ...iceFields,
  schema: {
    ...iceFields.schema,
    anyOf: [
      { properties: { candidate: { const: '' } } },
      { required: ['sdpMid'], properties: { sdpMid: { type: 'string', minLength: 1 } } },
      { required: ['sdpMLineIndex'], properties: { sdpMLineIndex: { type: 'integer' } } },
    ],
  },
});
export function signal(type: 'offer' | 'answer' | 'ice-candidate') {
  const body: Record<string, Model> =
    type === 'ice-candidate'
      ? { candidate }
      : {
          description: object({
            type: string(type, { enum: [type] }),
            sdp: string('v=0\r\n', {
              pattern: '\\S',
              minLength: 1,
              maxLength: 28670,
              'x-maxJsonBytes': 28672,
              description: 'Máximo 28 KiB serializado como cadena JSON. Ejemplo abreviado.',
            }),
          }),
        };
  return {
    input: object({ ...room, targetPeerId: string('peer-destino', { maxLength: 128, 'x-maxUtf16': 128 }), ...body }),
    output: object({ ...room, fromPeerId: peerId, fromUid: uid, ...body }),
  };
}
