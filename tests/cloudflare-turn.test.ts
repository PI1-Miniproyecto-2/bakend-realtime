import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { readIceEnv } from '../src/config/ice';
import { createCloudflareIceConfig } from '../src/services/cloudflare-turn.service';

const keyId = 'key-test';
const secret = 'private-fake-bearer';
const turnEnv = {
  TURN_PROVIDER: 'cloudflare', CLOUDFLARE_TURN_KEY_ID: keyId, CLOUDFLARE_TURN_KEY_SECRET: secret,
};
const config = { stunUrls: [], cloudflare: { keyId, secret, ttlSeconds: 120 } };
const iceServers = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] },
  {
    urls: [
      'turn:turn.cloudflare.com:3478?transport=udp',
      'turn:turn.cloudflare.com:3478?transport=tcp',
      'turns:turn.cloudflare.com:5349?transport=tcp',
      'turn:turn.cloudflare.com:443?transport=udp',
      'turn:turn.cloudflare.com:80?transport=tcp',
      'turns:turn.cloudflare.com:443?transport=tcp',
    ],
    username: 'temporary-user',
    credential: 'temporary-password',
  },
];
const safeError = { message: 'No se pudieron obtener credenciales TURN' };

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test('selecciona Coturn explícito o implícito con el mismo resultado', () => {
  const legacy = { TURN_URLS: 'turn:local.test', TURN_SHARED_SECRET: 'fake' };
  assert.deepEqual(readIceEnv({ ...legacy, TURN_PROVIDER: 'coturn' }), readIceEnv(legacy));
  assert.deepEqual(readIceEnv({ TURN_PROVIDER: 'coturn' }), readIceEnv({}));
});

test('selecciona Cloudflare sin las variables de Coturn y valida TTL', () => {
  assert.deepEqual(readIceEnv({ ...turnEnv, TURN_TTL_SECONDS: '120' }), config);
  assert.throws(() => readIceEnv({ ...turnEnv, TURN_TTL_SECONDS: '86401' }), /TURN_TTL_SECONDS/);
});

test('rechaza proveedores desconocidos, ambiguos e incompletos', () => {
  assert.throws(() => readIceEnv({ TURN_PROVIDER: 'otro' }), /TURN_PROVIDER/);
  for (const overrides of [
    { CLOUDFLARE_TURN_KEY_ID: '' }, { CLOUDFLARE_TURN_KEY_ID: '..' },
    { CLOUDFLARE_TURN_KEY_SECRET: '' }, { CLOUDFLARE_TURN_KEY_SECRET: 'fake\n' },
    { TURN_URLS: 'turn:local.test' }, { TURN_SHARED_SECRET: 'fake' }, { TURN_PROVIDER: 'coturn' },
  ]) {
    assert.throws(() => readIceEnv({ ...turnEnv, ...overrides }), /Cloudflare/);
  }
});

test('Cloudflare usa el endpoint fijo y calcula expiración desde el inicio del POST', async () => {
  let time = 1_700_000_000_999;
  const issuer = createCloudflareIceConfig({ ...config, stunUrls: ['stun:local.test'] }, {
    now: () => time,
    async request(url, options) {
      assert.equal(url, 'https://rtc.live.cloudflare.com/v1/turn/keys/key-test/credentials/generate-ice-servers');
      assert.equal(options?.method, 'POST');
      assert.equal(options?.redirect, 'error');
      assert.deepEqual(options?.headers, { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' });
      assert.equal(options?.body, '{"ttl":120}');
      time += 2500;
      return Response.json({
        iceServers: iceServers.map(server => ({ ...server, private: secret })),
        expiresAt: 42,
        private: secret,
      }, { status: 201 });
    },
  });
  assert.deepEqual(await issuer('room', 'uid', new AbortController().signal), {
    roomId: 'room', expiresAt: 1_700_000_120,
    iceServers: [{ urls: ['stun:local.test'] }, ...iceServers],
  });
});

for (const status of [400, 401, 403, 429, 500, 503]) {
  test(`Cloudflare HTTP ${status} devuelve un fallo seguro sin reintentos`, async () => {
    let calls = 0;
    const issuer = createCloudflareIceConfig(config, {
      async request() {
        calls++;
        return new Response(secret, { status });
      },
    });
    await assert.rejects(issuer('room', 'uid', new AbortController().signal), safeError);
    assert.equal(calls, 1);
  });
}

for (const [label, request] of Object.entries({
  red: async () => { throw new Error(secret); },
  'JSON inválido': async () => new Response('['),
  'ICE de forma antigua': async () => Response.json({ iceServers: iceServers[1] }),
  'solo STUN': async () => Response.json({ iceServers: [iceServers[0]] }),
  'credenciales ausentes': async () => Response.json({ iceServers: [{ urls: iceServers[1].urls }] }),
  'credenciales vacías': async () => Response.json({ iceServers: [{ ...iceServers[1], credential: ' ' }] }),
  'URL inválida': async () => Response.json({ iceServers: [{ ...iceServers[1], urls: ['turn:turn.cloudflare.com:65536'] }] }),
  'secreto reflejado': async () => Response.json({ iceServers: [{ ...iceServers[1], credential: secret }] }),
})) {
  test(`Cloudflare rechaza ${label} con un fallo seguro`, async () => {
    const issuer = createCloudflareIceConfig(config, { request });
    await assert.rejects(issuer('room', 'uid', new AbortController().signal), safeError);
  });
}

for (const reason of ['timeout', 'cancelación']) {
  test(`Cloudflare conserva el cupo HTTP tras ${reason} incluso mientras lee el cuerpo`, async () => {
    const controller = new AbortController();
    const release = gate();
    const reading = gate();
    let calls = 0;
    const issuer = createCloudflareIceConfig(config, {
      timeoutMs: 30, maxActive: 1,
      async request(_url, options) {
        calls++;
        if (calls > 1) return Response.json({ iceServers });
        return new Response(new ReadableStream({
          async pull(stream) {
            reading.resolve();
            await release.promise;
            assert.equal(options?.signal?.aborted, true);
            stream.enqueue(Buffer.from(JSON.stringify({ iceServers })));
            stream.close();
          },
        }));
      },
    });
    const rejected = assert.rejects(issuer('room', 'uid', controller.signal), safeError);
    await reading.promise;
    if (reason === 'cancelación') controller.abort();
    try {
      await rejected;
      await assert.rejects(issuer('room', 'uid', new AbortController().signal), safeError);
      assert.equal(calls, 1);
    } finally {
      release.resolve();
    }
    await setImmediate();
    assert.deepEqual((await issuer('room', 'uid', new AbortController().signal)).iceServers, iceServers);
    assert.equal(calls, 2);
  });
}
