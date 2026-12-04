import type { RoomAuthorizer } from './room.service';
import type { RealtimeSocket } from '../sockets/contracts';

const ACCESS_TIMEOUT_MS = 5000;
const MAX_CHECKS = 64;
const MAX_CHECKS_PER_PEER = 4;

type AccessPeer = Pick<RealtimeSocket, 'data'>;
type Access = 'allowed' | 'identity' | 'membership' | 'unavailable';

export function createMediaAccess(authorizer: RoomAuthorizer) {
  let active = 0;
  const byPeer = new WeakMap<AccessPeer, number>();

  return function access(
    member: AccessPeer,
    roomId: string,
    signals: readonly AbortSignal[],
    current: () => boolean,
    checkMembership = true,
  ): Promise<Access> {
    const peerChecks = byPeer.get(member) ?? 0;
    if (signals.some(signal => signal.aborted) || !current() || active >= MAX_CHECKS || peerChecks >= MAX_CHECKS_PER_PEER) {
      return Promise.resolve('unavailable');
    }

    active++;
    byPeer.set(member, peerChecks + 1);
    return new Promise(resolve => {
      const timer = setTimeout(cancel, ACCESS_TIMEOUT_MS);
      for (const signal of signals) signal.addEventListener('abort', cancel, { once: true });
      const cancellation = new AbortController();

      function cleanup() {
        clearTimeout(timer);
        for (const signal of signals) signal.removeEventListener('abort', cancel);
      }

      function cancel() {
        cancellation.abort();
        cleanup();
        resolve('unavailable');
      }

      void (async () => {
        try {
          const valid = await member.data.revalidate(cancellation.signal).catch(() => false);
          if (cancellation.signal.aborted || !current()) return resolve('unavailable');
          if (!valid) return resolve('identity');
          const allowed = !checkMembership || await authorizer.canAccess(roomId, member.data.uid).catch(() => false);
          if (cancellation.signal.aborted || !current()) return resolve('unavailable');
          resolve(allowed ? 'allowed' : 'membership');
        } catch {
          resolve('unavailable');
        } finally {
          cleanup();
          // El timeout libera al llamador. El cupo pertenece a la llamada real al SDK.
          active--;
          const remaining = (byPeer.get(member) ?? 1) - 1;
          if (remaining) byPeer.set(member, remaining);
          else byPeer.delete(member);
        }
      })();
    });
  };
}
