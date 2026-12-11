import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'dotenv';
import { readIceEnv } from './ice';

export function readEnv(env: Readonly<NodeJS.ProcessEnv> = process.env) {
  const port = Number(env.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT debe ser un puerto válido');
  }

  const origins = (env.CORS_ORIGINS ??
    (env.NODE_ENV === 'production' ? '' : 'http://localhost:5173'))
    .split(',').map(origin => origin.trim()).filter(Boolean);

  for (const origin of origins) {
    if (!/^https?:\/\//.test(origin) || URL.parse(origin)?.origin !== origin) {
      throw new Error('CORS_ORIGINS requiere orígenes HTTP(S) exactos');
    }
  }
  if (env.NODE_ENV === 'production' && origins.length === 0) {
    throw new Error('CORS_ORIGINS es obligatorio en producción');
  }

  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  if (!projectId) {
    throw new Error('FIREBASE_PROJECT_ID es obligatorio');
  }

  return { port, origins, projectId, ice: readIceEnv(env) };
}

const iceVariables = [
  'STUN_URLS', 'TURN_PROVIDER', 'TURN_URLS', 'TURN_SHARED_SECRET', 'TURN_TTL_SECONDS',
  'CLOUDFLARE_TURN_KEY_ID', 'CLOUDFLARE_TURN_KEY_SECRET',
] as const;

export function readStartupEnv(
  option: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
  directory = process.cwd(),
) {
  if (env.NODE_ENV === 'production' || option === undefined) return readEnv(env);
  if (option !== '--local-env=coturn' && option !== '--local-env=cloudflare') {
    throw new Error('Modo de configuración local inválido');
  }

  const cloudflare = option === '--local-env=cloudflare';
  const filename = cloudflare ? '.env.local' : '.env';
  let file: Record<string, string>;
  try {
    file = parse(readFileSync(resolve(directory, filename)));
  } catch {
    throw new Error(`No se pudo leer ${filename} para el desarrollo local`);
  }

  const effectiveEnv = { ...file, ...env };
  // Cada modo local obtiene todo su bloque ICE del mismo archivo.
  for (const key of iceVariables) effectiveEnv[key] = file[key];
  try {
    const config = readEnv(effectiveEnv);
    if (cloudflare !== !!config.ice.cloudflare) throw new Error('Proveedor incompatible');
    // Firebase y ADC consultan process.env al inicializarse.
    for (const [key, value] of Object.entries(file)) {
      if (!iceVariables.some(iceKey => iceKey === key)) env[key] ??= value;
    }
    return config;
  } catch {
    throw new Error(`Configuración inválida en ${filename}. Revisa las variables de Realtime y del proveedor TURN`);
  }
}
