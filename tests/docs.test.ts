import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import SwaggerParser from '@apidevtools/swagger-parser';
import { Parser } from '@asyncapi/parser';
import Ajv from 'ajv';
import { io } from 'socket.io-client';
import { messages } from '../src/sockets/contracts';
import { inventory } from './docs-inventory';
import type { Message } from '../src/models/message';
import { operations } from '../src/docs/asyncapi';

// pretest compila para que las peticiones ejerciten exactamente dist.
const { createApp }: typeof import('../src/app') = require('../dist/app');
const saved: Message[] = [];
const denied = 'B'.repeat(20);
const app = createApp({
  origins: [],
  verifyToken: async (token) => {
    if (token !== 'demo') throw Error('Rechazado');
    return { uid: 'usuario-demo', firebase: { sign_in_provider: 'password' } };
  },
  hasCompleteProfile: async () => true,
  authorizer: { canAccess: async (id) => id !== denied },
  messages: {
    async save(input) {
      const message = { ...input, id: String(saved.length + 1), createdAt: new Date().toISOString() };
      saved.push(message);
      return message;
    },
    async history({ roomId }) {
      return { roomId, messages: saved.filter(m => m.roomId === roomId), hasMore: false, nextCursor: null };
    },
  },
  issueIceConfig: roomId => ({
    roomId, iceServers: [{ urls: ['stun:example.test:3478'] }], expiresAt: null,
  }),
});
let base: string;
before(async () => {
  app.http.listen(0, '127.0.0.1');
  await once(app.http, 'listening');
  const address = app.http.address();
  assert(address && typeof address !== 'string');
  base = 'http://127.0.0.1:' + address.port;
});
after(() => app.close());
async function get(path: string, type = 'application/json') {
  const response = await fetch(base + path);
  assert.equal(response.status, 200);
  assert(response.headers.get('content-type')?.startsWith(type));
  return response.text();
}
async function spec(path = '/asyncapi.json') {
  return JSON.parse(await get(path));
}
test('DOC-01 salud pública exacta', async () => {
  assert.deepEqual(await spec('/health'), { status: 'ok' });
  assert.equal((await fetch(base + '/health?extra')).status, 404);
});
test('DOC-02 Swagger local', async () => {
  const html = await get('/api-docs/', 'text/html');
  assert.match(html, /SwaggerUIBundle/);
  assert.match(html, /href="\/realtime-docs\/"/);
});
test('DOC-03 versión OpenAPI', async () => {
  assert.equal((await spec('/openapi.json')).openapi, '3.0.3');
});
test('DOC-04 validación formal OpenAPI', async () => {
  await SwaggerParser.validate(await spec('/openapi.json'));
});
test('DOC-05 inventario HTTP sin operaciones Socket.IO', async () => {
  const { paths } = await spec('/openapi.json');
  const source = readFileSync('src/app.ts', 'utf8');
  assert.deepEqual(
    Object.keys(paths),
    [...source.matchAll(/request.url === '([^']+)'/g)].map((m) => m[1]),
  );
  assert.deepEqual(Object.keys(paths['/health']), ['get']);
  const body = paths['/health'].get.responses['200'].content['application/json'];
  assert.deepEqual(body.example, await spec('/health'));
  assert(new Ajv().validate(body.schema, body.example));
});
test('DOC-06 índice accesible de eventos', async () => {
  const html = await get('/realtime-docs/', 'text/html');
  for (const op of operations) assert(html.includes('>' + op.event + '</h2>'));
  assert(html.includes('UNAUTHENTICATED'));
});
test('DOC-07 versión AsyncAPI', async () => {
  assert.equal((await spec()).asyncapi, '3.0.0');
});
test('DOC-08 validación formal AsyncAPI', async () => {
  const { document, diagnostics } = await new Parser().parse(await spec());
  assert.deepEqual(
    diagnostics.filter((d) => d.severity === 0),
    [],
  );
  assert(document);
});
test('DOC-09 registros, emisiones y contratos en ambas direcciones', async () => {
  const { operations: actions } = await spec();
  const names = inventory();
  assert.equal(Object.keys(actions).length, 27);
  assert.equal(Object.keys((await spec()).channels).length, 23);
  for (const action of ['receive', 'send'] as const) {
    const documented = Object.values<Record<string, string>>(actions).filter(op => op.action === action);
    assert.deepEqual(documented.map(op => op['x-socketio-event']).sort(), [...names[action]].sort());
  }
});
test('DOC-10 esquemas, ejemplos, ACK y restricciones', async () => {
  const { channels, operations: actions } = await spec();
  const ajv = new Ajv({ strict: false });
  for (const [id, op] of Object.entries<Record<string, any>>(actions)) {
    const msg = channels[op.channel.$ref.split('/').pop()].messages[id];
    const validate = ajv.compile<Record<string, unknown>>(msg.payload);
    const payload = msg.examples[0].payload;
    assert(validate(payload), id + ajv.errorsText(validate.errors));
    for (const field of msg.payload.required) {
      assert(!validate({ ...payload, [field]: undefined }), id + field);
    }
    if (op.action === 'receive') {
      assert(!validate({ ...payload, roomId: 'corta' }));
      const ack = op['x-ack'];
      for (const example of ack.examples) assert(ajv.validate(ack, example), id);
    }
  }
  const schema = (key: string) => channels[key].messages['receive_' + key].payload;
  const roomId = 'A'.repeat(20);
  assert(ajv.validate(schema('chat_history'), { roomId }));
  assert(!ajv.validate(schema('chat_history'), { roomId, limit: 51 }));
  assert(!ajv.validate(schema('webrtc_media_state'), { roomId, cameraEnabled: 1, micEnabled: false }));
  assert(!ajv.validate(schema('webrtc_screen_share_stop'), { roomId, shareId: 'x' }));
  assert(ajv.validate(schema('webrtc_ice_candidate'), { roomId, targetPeerId: 'p', candidate: null }));
});
test('DOC-11 catálogo de errores vigente', async () => {
  const doc = await spec();
  const codes = Object.values<Record<string, any>>(doc.operations)
    .filter((op) => op.action === 'receive')
    .flatMap((op) => op['x-errors']);
  assert.deepEqual(new Set(codes), new Set(Object.keys(messages)));
  assert.deepEqual(doc['x-error-messages'], messages);
  assert(doc.info.description.includes('UNAUTHENTICATED'));
});
test('DOC-12 interfaces compiladas y recursos locales', async () => {
  for (const path of ['/api-docs/', '/realtime-docs/']) {
    const html = await get(path, 'text/html');
    assert.match(html, /lang="es"/);
    assert.match(html, /href="#principal"/);
    assert.match(html, /:focus-visible/);
    assert.doesNotMatch(html, /(?:src|href)="https?:/);
  }
  assert((await get('/api-docs/swagger-ui.css', 'text/css')).includes('.swagger-ui'));
  assert((await get('/api-docs/swagger-ui-bundle.js', 'text/javascript')).includes('SwaggerUIBundle'));
  assert.equal((await fetch(base + '/api-docs/package.json')).status, 404);
});
test('DOC-13 Socket.IO sigue rechazando conexiones anónimas', { timeout: 5000 }, async (t) => {
  const client = io(base, { reconnection: false });
  t.after(() => {
    client.close();
  });
  const error = await new Promise<Error>((resolve) => client.once('connect_error', resolve));
  assert.deepEqual((error as Error & { data: unknown }).data, { code: 'UNAUTHENTICATED' });
});
test('DOC-14 sin secretos en especificaciones ni vistas', async () => {
  for (const path of ['/api-docs/', '/realtime-docs/', '/openapi.json', '/asyncapi.json']) {
    const text = await get(path, path.endsWith('/') ? 'text/html' : 'application/json');
    assert.doesNotMatch(
      text,
      /BEGIN .*PRIVATE KEY|eyJ[\w-]+\.[\w-]+\.|CLOUDFLARE_TURN_KEY|TURN_SHARED_SECRET|GOOGLE_APPLICATION_CREDENTIALS|private_key_id/,
    );
  }
});

type Code = keyof typeof messages;
const room = { roomId: 'A'.repeat(20) };

async function session(t: import('node:test').TestContext) {
  const client = io(base, { auth: { token: 'demo' }, reconnection: false, forceNew: true });
  t.after(() => { client.close(); });
  await new Promise<void>((resolve, reject) => {
    client.once('connect', resolve);
    client.once('connect_error', reject);
  });
  const { operations, channels } = await spec();
  const ajv = new Ajv({ strict: false });
  const measures = {
    'x-maxTrimmedUtf16': (s: string) => s.trim().length,
    'x-maxUtf16': (s: string) => s.length,
    'x-maxUtf8Bytes': (s: string) => Buffer.byteLength(s),
    'x-maxJsonBytes': (s: string) => Buffer.byteLength(JSON.stringify(s)),
  };
  for (const [keyword, measure] of Object.entries(measures)) {
    ajv.addKeyword({ keyword, type: 'string', schemaType: 'number',
      validate: (limit: number, value: string) => measure(value) <= limit });
  }
  const success = new Set<string>();
  const failure = new Set<string>();
  async function request(event: string, payload: object, error?: Code, validInput = true) {
    const key = event.replace(/[:-]/g, '_');
    const id = 'receive_' + key;
    const op = operations[id];
    assert.equal(ajv.validate(channels[key].messages[id].payload, payload), validInput,
      event + ' entrada ' + ajv.errorsText());
    const result = await client.timeout(3000).emitWithAck(event, payload);
    assert.equal(result.ok, !error, event + ' ' + result.error?.code);
    assert(ajv.validate<typeof result>(op['x-ack'], result), event + ajv.errorsText());
    if (error) {
      assert(op['x-errors'].includes(error), event);
      assert.deepEqual(result.error, { code: error, message: messages[error] });
      failure.add(event);
    } else {
      success.add(event);
    }
    return result.data;
  }
  return { client, request, success, failure };
}

test('DOC-15 ACK positivos y negativos de las 13 operaciones', { timeout: 15000 }, async t => {
  const { request, success, failure, client } = await session(t);
  const peer = await session(t);
  await request('room:join', { roomId: denied }, 'FORBIDDEN');
  await request('webrtc:ice-config', room, 'NOT_JOINED');
  await request('webrtc:join', room, 'NOT_JOINED');
  await request('room:join', room);
  await request('chat:send', { ...room, content: '' }, 'INVALID_MESSAGE', false);
  const message = await request('chat:send', { ...room, content: ' Hola ' });
  assert.equal(message.content, 'Hola');
  await request('chat:history', { ...room, limit: 51 }, 'INVALID_HISTORY_LIMIT', false);
  assert.deepEqual((await request('chat:history', room)).messages, [message]);
  await request('webrtc:ice-config', room);
  await request('webrtc:join', room);
  await peer.request('room:join', room);
  await peer.request('webrtc:join', room);
  const target = { ...room, targetPeerId: peer.client.id };
  for (const type of ['offer', 'answer', 'ice-candidate']) {
    const event = 'webrtc:' + type;
    const ice = type === 'ice-candidate';
    await request(event, target, ice ? 'INVALID_ICE' : 'INVALID_SDP', false);
    const body = ice ? { candidate: null } : { description: { type, sdp: 'v=0\r\n' } };
    const received = new Promise(resolve => peer.client.once(event, resolve));
    await request(event, { ...target, ...body });
    assert.deepEqual(await received, { ...room, fromPeerId: client.id, fromUid: 'usuario-demo', ...body });
  }
  await request('webrtc:media-state', room, 'INVALID_MEDIA_STATE', false);
  await request('webrtc:media-state', { ...room, cameraEnabled: true, micEnabled: false });
  const active = await request('webrtc:screen-share:start', room);
  await peer.request('webrtc:screen-share:start', room, 'SCREEN_SHARE_BUSY');
  await request('webrtc:screen-share:stop', room, 'INVALID_SCREEN_SHARE', false);
  await request('webrtc:screen-share:stop', { ...room, shareId: active.presentation.shareId });
  for (const event of ['webrtc:leave', 'room:leave']) {
    await request(event, {}, 'INVALID_ROOM', false);
    await request(event, room);
  }
  const expected = new Set(operations.filter(op => op.action === 'receive').map(op => op.event));
  assert.equal(expected.size, 13);
  assert.deepEqual(success, expected);
  assert.deepEqual(new Set([...failure, ...peer.failure]), expected);
});

test('DOC-16 contenido normalizado y longitud UTF-16', async t => {
  const { request } = await session(t);
  const chat = { roomId: 'C'.repeat(20) };
  await request('room:join', chat);
  for (const content of ['', ' \t\n ', 'a'.repeat(2001), '😀'.repeat(1000) + 'a']) {
    await request('chat:send', { ...chat, content }, 'INVALID_MESSAGE', false);
  }
  for (const content of ['a', 'a'.repeat(2000), '  ' + '😀'.repeat(1000) + '  ']) {
    assert.equal((await request('chat:send', { ...chat, content })).content, content.trim());
  }
});

test('DOC-17 SDP serializado, candidato UTF-8 y sdpMid UTF-16', async t => {
  const sender = await session(t);
  const peer = await session(t);
  for (const socket of [sender, peer]) {
    await socket.request('room:join', room);
    await socket.request('webrtc:join', room);
  }
  const target = { ...room, targetPeerId: peer.client.id };
  for (const sdp of ['s'.repeat(28670), '"'.repeat(14335), 'é'.repeat(14335)]) {
    assert.equal(Buffer.byteLength(JSON.stringify(sdp)), 28672);
    const description = { type: 'offer', sdp };
    await sender.request('webrtc:offer', { ...target, description });
    await sender.request('webrtc:offer', { ...target, description: { ...description, sdp: sdp + 'a' } },
      'INVALID_SDP', false);
  }
  const candidate = 'candidate:' + 'é'.repeat(2043);
  assert.equal(Buffer.byteLength(candidate), 4096);
  for (const sdpMid of ['a'.repeat(256), '😀'.repeat(128), '\ud800'.repeat(256)]) {
    const ice = { candidate, sdpMid };
    await sender.request('webrtc:ice-candidate', { ...target, candidate: ice });
    for (const invalid of [{ ...ice, candidate: candidate + 'x' }, { ...ice, sdpMid: sdpMid + 'x' },
      { ...ice, sdpMid: '😀'.repeat(129) }]) {
      await sender.request('webrtc:ice-candidate', { ...target, candidate: invalid }, 'INVALID_ICE', false);
    }
  }
});

test('DOC-18 códigos permitidos por operación y por ACK', async () => {
  const access: Code[] = ['FORBIDDEN'];
  const media: Code[] = [...access, 'MEDIA_LIMIT'];
  const participant: Code[] = [...media, 'MEDIA_NOT_JOINED'];
  const sdp: Code[] = [...participant, 'INVALID_TARGET', 'INVALID_SDP'];
  const matrix: Record<string, Code[]> = {
    'room:join': access,
    'room:leave': [],
    'chat:send': [...access, 'NOT_JOINED', 'INVALID_MESSAGE', 'PERSISTENCE_ERROR'],
    'chat:history': [...access, 'NOT_JOINED', 'INVALID_HISTORY_LIMIT', 'INVALID_HISTORY_CURSOR', 'HISTORY_ERROR'],
    'webrtc:ice-config': [...media, 'NOT_JOINED', 'ICE_NOT_CONFIGURED'],
    'webrtc:join': [...media, 'NOT_JOINED'],
    'webrtc:leave': access,
    'webrtc:offer': sdp,
    'webrtc:answer': sdp,
    'webrtc:ice-candidate': [...participant, 'INVALID_TARGET', 'INVALID_ICE'],
    'webrtc:media-state': [...participant, 'INVALID_MEDIA_STATE'],
    'webrtc:screen-share:start': [...participant, 'SCREEN_SHARE_BUSY'],
    'webrtc:screen-share:stop': [...participant, 'INVALID_SCREEN_SHARE'],
  };
  const { operations } = await spec();
  for (const [event, codes] of Object.entries(matrix)) {
    const op = operations['receive_' + event.replace(/[:-]/g, '_')];
    const expected = ['INVALID_ROOM', 'INTERNAL_ERROR', ...codes].sort();
    assert.deepEqual([...op['x-errors']].sort(), expected, event);
    const error = op['x-ack'].oneOf.find((branch: { properties: { ok: { const: boolean } } }) =>
      branch.properties.ok.const === false);
    assert.deepEqual([...error.properties.error.properties.code.enum].sort(), expected, event);
  }
});

test('DOC-19 CSP, recursos permitidos y consultas sin reflejo HTML', async () => {
  for (const path of ['/api-docs/', '/realtime-docs/']) {
    const response = await fetch(base + path + '?q=%3Cscript%3EpruebaC08');
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert(!html.includes('pruebaC08'));
    const csp = response.headers.get('content-security-policy');
    assert(csp);
    assert.match(csp, /default-src 'none'/);
    assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
    if (path === '/api-docs/') {
      const init = html.match(/<script>(.*?)<\/script>/s)?.[1];
      assert(init);
      assert(csp.includes("'sha256-" + createHash('sha256').update(init).digest('base64') + "'"));
    }
  }
  for (const path of ['.env', 'swagger-ui-bundle.js.map', '%2e%2e%2fpackage.json', 'index.html']) {
    assert.equal((await fetch(base + '/api-docs/' + path)).status, 404);
  }
  assert.equal((await fetch(base + '/asyncapi.json', { method: 'POST' })).status, 404);
});
