import { isIceUrl, type CloudflareTurnEnv } from '../config/ice';
import type { IceConfig, IceServer } from './ice-config.service';

const TIMEOUT_MS = 5000;
const MAX_ACTIVE = 16;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw providerError();
  return value as Record<string, unknown>;
}

function providerError() {
  return new Error('No se pudieron obtener credenciales TURN');
}

function validCredential(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/[\r\n\0]/.test(value);
}

function parseServers(body: unknown, secret: string): IceServer[] {
  const { iceServers } = record(body);
  if (!Array.isArray(iceServers) || !iceServers.length) throw providerError();
  const servers = iceServers.map((entry: unknown): IceServer => {
    const { urls, username, credential } = record(entry);
    if (!Array.isArray(urls) || !urls.length ||
        !urls.every((url): url is string => typeof url === 'string' && !url.includes(secret))) {
      throw providerError();
    }
    if (urls.every(url => isIceUrl(url, true))) return { urls };
    if (urls.every(url => isIceUrl(url, false)) && validCredential(username) &&
        validCredential(credential) && !username.includes(secret) && !credential.includes(secret)) {
      return { urls, username, credential };
    }
    throw providerError();
  });
  if (!servers.some(server => server.username !== undefined)) throw providerError();
  return servers;
}

export function createCloudflareIceConfig(
  { stunUrls, cloudflare }: { stunUrls: string[]; cloudflare: CloudflareTurnEnv },
  { request = fetch, now = Date.now, timeoutMs = TIMEOUT_MS, maxActive = MAX_ACTIVE } = {},
) {
  const { keyId, secret, ttlSeconds } = cloudflare;
  const endpoint = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`;
  let active = 0;

  return async (roomId: string, _uid: string, signal: AbortSignal): Promise<IceConfig> => {
    if (active >= maxActive || signal.aborted) throw providerError();
    const expiresAt = Math.floor(now() / 1000) + ttlSeconds;
    const controller = new AbortController();
    const cancellation = AbortSignal.any([signal, controller.signal]);
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    active++;

    return new Promise((resolve, reject) => {
      const cancel = () => reject(providerError());
      cancellation.addEventListener('abort', cancel, { once: true });
      void (async () => {
        try {
          const response = await request(endpoint, {
            method: 'POST',
            headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ttl: ttlSeconds }),
            redirect: 'error',
            signal: cancellation,
          });
          if (!response.ok) {
            await response.body?.cancel();
            throw providerError();
          }
          const iceServers = parseServers(await response.json(), secret);
          cancellation.throwIfAborted();
          if (stunUrls.length) iceServers.unshift({ urls: [...stunUrls] });
          resolve({ roomId, iceServers, expiresAt });
        } catch {
          reject(providerError());
        } finally {
          // Cancelar la espera no libera el cupo de la operación HTTP.
          active--;
          clearTimeout(timer);
          cancellation.removeEventListener('abort', cancel);
        }
      })();
    });
  };
}
