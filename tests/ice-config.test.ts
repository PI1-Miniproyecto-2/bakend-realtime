import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readIceEnv } from '../src/config/ice';
import { createIceConfig } from '../src/services/ice-config.service';

const roomId = 'A'.repeat(20);

test('ICE admite entorno vacío y no emite una configuración', () => {
  const settings = readIceEnv({});
  assert.deepEqual(settings.stunUrls, []);
  assert.equal(settings.turn, undefined);
  assert.equal(createIceConfig(settings)(roomId, 'alice'), undefined);
});

test('ICE admite solo STUN, incluidos DNS, IPv4 e IPv6', () => {
  const urls = ['stun:stun.example.test', 'stuns:[2001:db8::1]:5349', 'stun:192.0.2.1:3478'];
  const settings = readIceEnv({ STUN_URLS: urls.join(', ') });
  assert.deepEqual(createIceConfig(settings)(roomId, 'alice'), {
    roomId, iceServers: [{ urls }], expiresAt: null,
  });
});

test('ICE devuelve STUN y TURN con credenciales REST deterministas, sin secreto', () => {
  const secret = 'secreto-ficticio';
  const config = createIceConfig(readIceEnv({
    STUN_URLS: 'stun:ice.example.test',
    TURN_URLS: 'turn:ice.example.test:3478?transport=udp,turns:ice.example.test:5349?transport=tcp',
    TURN_SHARED_SECRET: secret,
  }), () => 1_700_000_000_999)(roomId, 'alice');
  assert.deepEqual(config, {
    roomId,
    iceServers: [
      { urls: ['stun:ice.example.test'] },
      {
        urls: ['turn:ice.example.test:3478?transport=udp', 'turns:ice.example.test:5349?transport=tcp'],
        username: '1700003600:2bd806c97f0e00af1a1fc3328fa763a9269723c8db8fac4f93af71db186d6e90',
        credential: '4NL0Nga3W8x1JZbc194ntHBOoO8=',
      },
    ],
    expiresAt: 1_700_003_600,
  });
  assert.ok(!JSON.stringify(config).includes(secret));
});

test('ICE renueva la expiración y la credencial TURN al avanzar el reloj', () => {
  let now = 1_700_000_000_000;
  const issue = createIceConfig(readIceEnv({
    TURN_URLS: 'turn:ice.example.test', TURN_SHARED_SECRET: 'ficticio', TURN_TTL_SECONDS: '60',
  }), () => now);
  const first = issue(roomId, 'alice')!;
  assert.equal(first.expiresAt, 1_700_000_060);
  now += 61_000;
  const second = issue(roomId, 'alice')!;
  assert.equal(second.expiresAt, 1_700_000_121);
  assert.notEqual(second.iceServers[0].credential, first.iceServers[0].credential);
  assert.notEqual(second.iceServers[0].username, issue(roomId, 'bob')!.iceServers[0].username);
});

test('ICE rechaza direcciones STUN inválidas sin mostrar su contenido', () => {
  for (const invalid of ['stun:', 'turn:host.test', 'https://host.test', 'stun://host.test',
    'stun:alice:privado@host.test', 'stun:host.test?transport=udp', 'stun:host.test:0',
    'stun:host.test:65536', 'stun:host.test,,stun:other.test', 'stun:256.0.0.1', 'stun:[::x]']) {
    assert.throws(() => readIceEnv({ STUN_URLS: invalid }), {
      message: 'STUN_URLS contiene una dirección ICE inválida',
    });
  }
});

test('ICE rechaza direcciones TURN con credenciales, query o autoridad inválida', () => {
  for (const invalid of ['turn:', 'stun:host.test', 'turn://host.test', 'turn:user:secret@host.test',
    'turn:host.test?transport=sctp', 'turn:host.test?credential=secret', 'turn:host.test#fragment',
    'turn:host.test/path', 'turn:host.test,']) {
    assert.throws(() => readIceEnv({ TURN_URLS: invalid, TURN_SHARED_SECRET: 'ficticio' }), {
      message: 'TURN_URLS contiene una dirección ICE inválida',
    });
  }
});

test('ICE rechaza TURN incompleto y TTL fuera del intervalo', () => {
  for (const settings of [{ TURN_URLS: 'turn:host.test' }, { TURN_SHARED_SECRET: 'ficticio' },
    { TURN_URLS: 'turn:host.test', TURN_SHARED_SECRET: '   ' }]) {
    assert.throws(() => readIceEnv(settings), { message: 'TURN_URLS requiere un TURN_SHARED_SECRET válido y viceversa' });
  }
  for (const ttl of ['59', '86401', '0', '-10', '1e3', '3600.5', 'Infinity']) {
    assert.throws(() => readIceEnv({ TURN_TTL_SECONDS: ttl }), {
      message: 'TURN_TTL_SECONDS debe ser un entero entre 60 y 86400',
    });
  }
});
