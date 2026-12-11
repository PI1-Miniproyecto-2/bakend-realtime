import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { readStartupEnv } from '../src/config/env';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'aulapro-env-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const coturn = [
  'FIREBASE_PROJECT_ID=local-coturn',
  'TURN_URLS=turn:coturn.test',
  'TURN_SHARED_SECRET=fake-coturn-secret',
  'TURN_TTL_SECONDS=900',
];
const cloudflare = [
  'FIREBASE_PROJECT_ID=local-cloudflare',
  'TURN_PROVIDER=cloudflare',
  'CLOUDFLARE_TURN_KEY_ID=fake-id',
  'CLOUDFLARE_TURN_KEY_SECRET=fake-cloudflare-secret',
  'GOOGLE_APPLICATION_CREDENTIALS=/test-only/fake-adc.json',
];

function writeEnv(dir: string, name: string, lines: string[]) {
  writeFileSync(join(dir, name), lines.join('\n'), { mode: 0o600 });
}

test('dev selecciona .env y conserva Coturn aunque haya variables Cloudflare heredadas', t => {
  const dir = fixture(t);
  writeEnv(dir, '.env', coturn);
  writeEnv(dir, '.env.local', cloudflare);
  const config = readStartupEnv('--local-env=coturn', {
    TURN_PROVIDER: 'cloudflare',
    CLOUDFLARE_TURN_KEY_ID: 'inherited-mock-id',
    CLOUDFLARE_TURN_KEY_SECRET: 'inherited-mock-secret',
  }, dir);
  assert.equal(config.projectId, 'local-coturn');
  assert.deepEqual(config.ice.turn, {
    urls: ['turn:coturn.test'], secret: 'fake-coturn-secret', ttlSeconds: 900,
  });
  assert.equal(config.ice.cloudflare, undefined);
});

test('dev:cloudflare selecciona solo .env.local para ICE y prepara ADC', t => {
  const dir = fixture(t);
  writeEnv(dir, '.env', coturn);
  writeEnv(dir, '.env.local', cloudflare);
  const env: NodeJS.ProcessEnv = {
    PORT: '4555',
    TURN_PROVIDER: 'coturn',
    TURN_URLS: 'turn:inherited.test',
    TURN_SHARED_SECRET: 'inherited-fake-coturn',
    TURN_TTL_SECONDS: '999',
    DOTENV_CONFIG_PATH: join(dir, '.env'),
  };
  const config = readStartupEnv('--local-env=cloudflare', env, dir);
  assert.equal(config.projectId, 'local-cloudflare');
  assert.equal(config.port, 4555);
  assert.deepEqual(config.ice.cloudflare, {
    keyId: 'fake-id', secret: 'fake-cloudflare-secret', ttlSeconds: 3600,
  });
  assert.equal(config.ice.turn, undefined);
  assert.equal(env.GOOGLE_APPLICATION_CREDENTIALS, '/test-only/fake-adc.json');
});

test('arranque de producción usa las variables inyectadas e ignora ambos archivos', t => {
  const dir = fixture(t);
  writeEnv(dir, '.env', coturn);
  writeEnv(dir, '.env.local', cloudflare);
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'production',
    FIREBASE_PROJECT_ID: 'render-fake-project',
    CORS_ORIGINS: 'https://frontend.test',
    TURN_PROVIDER: 'cloudflare',
    CLOUDFLARE_TURN_KEY_ID: 'render-fake-id',
    CLOUDFLARE_TURN_KEY_SECRET: 'render-fake-secret',
  };
  for (const mode of [undefined, '--local-env=cloudflare']) {
    const config = readStartupEnv(mode, env, dir);
    assert.equal(config.projectId, 'render-fake-project');
    assert.equal(config.ice.cloudflare?.keyId, 'render-fake-id');
    assert.equal(config.ice.turn, undefined);
    assert.equal(env.GOOGLE_APPLICATION_CREDENTIALS, undefined);
  }
});

test('npm start sin modo local tampoco carga archivos con NODE_ENV sin definir', t => {
  const dir = fixture(t);
  writeEnv(dir, '.env', coturn);
  assert.throws(() => readStartupEnv(undefined, {}, dir), /FIREBASE_PROJECT_ID/);
});

test('Cloudflare rechaza un archivo incompleto, mixto o del proveedor equivocado', t => {
  const dir = fixture(t);
  const env = { CLOUDFLARE_TURN_KEY_SECRET: 'inherited-fake-secret' };
  for (const lines of [
    cloudflare.filter(line => !line.startsWith('CLOUDFLARE_TURN_KEY_SECRET=')),
    [...cloudflare, 'TURN_SHARED_SECRET=mixed-fake-secret'],
    coturn,
  ]) {
    writeEnv(dir, '.env.local', lines);
    assert.throws(() => readStartupEnv('--local-env=cloudflare', env, dir), {
      message: 'Configuración inválida en .env.local. Revisa las variables de Realtime y del proveedor TURN',
    });
  }
});

test('el proceso local Cloudflare termina con error seguro si falta su archivo', t => {
  const dir = fixture(t);
  writeEnv(dir, '.env', coturn);
  const child = spawnSync(process.execPath, [
    '--import', require.resolve('tsx'), resolve('src/server.ts'), '--local-env=cloudflare',
  ], { cwd: dir, encoding: 'utf8', env: {}, timeout: 5000 });
  assert.ifError(child.error);
  assert.equal(child.status, 1);
  assert.equal(child.stdout, '');
  assert.equal(child.stderr.trim(), 'No se pudo leer .env.local para el desarrollo local');
});
