import { createHash, createHmac } from 'node:crypto';
import type { IceEnv } from '../config/ice';

interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

export interface IceConfig {
  roomId: string;
  iceServers: IceServer[];
  expiresAt: number | null;
}

export type IssueIceConfig = (roomId: string, uid: string) => IceConfig | undefined;

export function createIceConfig({ stunUrls, turn }: IceEnv, now = Date.now): IssueIceConfig {
  return (roomId, uid) => {
    if (!stunUrls.length && !turn) return;

    const iceServers: IceServer[] = [];
    if (stunUrls.length) iceServers.push({ urls: [...stunUrls] });
    if (!turn) return { roomId, iceServers, expiresAt: null };

    const expiresAt = Math.floor(now() / 1000) + turn.ttlSeconds;
    const account = createHash('sha256').update(uid).digest('hex');
    const username = `${expiresAt}:${account}`;
    const credential = createHmac('sha1', turn.secret).update(username).digest('base64');
    iceServers.push({ urls: [...turn.urls], username, credential });
    return { roomId, iceServers, expiresAt };
  };
}
