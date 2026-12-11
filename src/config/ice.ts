import { isIP } from 'node:net';

export interface CloudflareTurnEnv {
  keyId: string;
  secret: string;
  ttlSeconds: number;
}

export type IceEnv = { stunUrls: string[] } & (
  | { turn?: { urls: string[]; secret: string; ttlSeconds: number }; cloudflare?: never }
  | { cloudflare: CloudflareTurnEnv; turn?: never }
);

const DEFAULT_TTL = 3600;

function validHost(host: string) {
  if (host.startsWith('[')) return isIP(host.slice(1, -1)) === 6;
  if (isIP(host) === 4) return true;
  const name = host.replace(/\.$/, '');
  return name.length <= 253 && !/^[\d.]+$/.test(name) &&
    name.split('.').every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label));
}

export function isIceUrl(url: string, stun: boolean): boolean {
  const parts = /^(stuns?|turns?):(\[[a-f\d:.]+\]|[a-z\d.-]+)(?::(\d{1,5}))?(\?transport=(?:udp|tcp))?$/i.exec(url);
  return !!parts && parts[0] === url && parts[1].toLowerCase().startsWith('stun') === stun &&
    validHost(parts[2]) && (!parts[3] || (Number(parts[3]) >= 1 && Number(parts[3]) <= 65535)) &&
    !(stun && parts[4]);
}

function urlsFrom(value: string | undefined, variable: 'STUN_URLS' | 'TURN_URLS') {
  if (!value?.trim()) return [];
  const urls = value.split(',').map(url => url.trim());
  if (urls.some(url => !isIceUrl(url, variable === 'STUN_URLS'))) {
    throw new Error(`${variable} contiene una dirección ICE inválida`);
  }
  return [...new Set(urls)];
}

export function readIceEnv(env: Readonly<NodeJS.ProcessEnv>): IceEnv {
  const stunUrls = urlsFrom(env.STUN_URLS, 'STUN_URLS');
  const provider = env.TURN_PROVIDER?.trim() || 'coturn';
  if (provider !== 'coturn' && provider !== 'cloudflare') {
    throw new Error('TURN_PROVIDER debe ser coturn o cloudflare');
  }
  const keyId = env.CLOUDFLARE_TURN_KEY_ID?.trim();
  const cloudflareSecret = env.CLOUDFLARE_TURN_KEY_SECRET;
  const rawTtl = env.TURN_TTL_SECONDS?.trim();
  const ttlSeconds = rawTtl ? Number(rawTtl) : DEFAULT_TTL;
  if ((rawTtl && !/^\d+$/.test(rawTtl)) || !Number.isInteger(ttlSeconds) ||
      ttlSeconds < 60 || ttlSeconds > 86400) {
    throw new Error('TURN_TTL_SECONDS debe ser un entero entre 60 y 86400');
  }

  if (provider === 'cloudflare') {
    if (env.TURN_URLS?.trim() || env.TURN_SHARED_SECRET?.trim()) {
      throw new Error('Cloudflare requiere dejar vacíos TURN_URLS y TURN_SHARED_SECRET');
    }
    if (!keyId || !/^[a-zA-Z0-9_-]+$/.test(keyId) ||
        !cloudflareSecret || /[^!-~]/.test(cloudflareSecret)) {
      throw new Error('Cloudflare requiere CLOUDFLARE_TURN_KEY_ID y CLOUDFLARE_TURN_KEY_SECRET válidos');
    }
    return { stunUrls, cloudflare: { keyId, secret: cloudflareSecret, ttlSeconds } };
  }
  if (keyId || cloudflareSecret?.trim()) {
    throw new Error('Las credenciales Cloudflare requieren TURN_PROVIDER=cloudflare');
  }

  const turnUrls = urlsFrom(env.TURN_URLS, 'TURN_URLS');
  const secret = env.TURN_SHARED_SECRET;
  const hasSecret = !!secret?.trim();
  if (!!turnUrls.length !== hasSecret || (hasSecret && /[\r\n\0]/.test(secret!))) {
    throw new Error('TURN_URLS requiere un TURN_SHARED_SECRET válido y viceversa');
  }

  return {
    stunUrls,
    turn: turnUrls.length && secret ? { urls: turnUrls, secret, ttlSeconds } : undefined,
  };
}
