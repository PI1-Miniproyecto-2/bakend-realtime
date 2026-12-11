import { createApp } from './app';
import { createIceConfig } from './services/ice-config.service';
import { createCloudflareIceConfig } from './services/cloudflare-turn.service';
import { readStartupEnv } from './config/env';
import { createFirebase } from './config/firebase';
import { createMessageStore } from './services/message.service';
import { createCompleteProfileCheck } from './services/profile.service';
import { createRoomReader, FirestoreRoomAuthorizer } from './services/room.service';

async function start({ port, origins, projectId, ice }: ReturnType<typeof readStartupEnv>) {
  const firebase = createFirebase(projectId);
  const app = createApp({
    origins,
    issueIceConfig: ice.cloudflare ? createCloudflareIceConfig(ice) : createIceConfig(ice),
    verifyToken: firebase.verifyToken,
    authorizer: new FirestoreRoomAuthorizer(createRoomReader(firebase.firestore)),
    hasCompleteProfile: createCompleteProfileCheck(firebase.firestore),
    messages: createMessageStore(firebase.firestore),
    firestore: firebase.firestore,
  });

  let shutdown: Promise<void> | undefined;
  function close() {
    shutdown ??= app.close().then(() => undefined).finally(firebase.close);
    return shutdown;
  }

  try {
    await new Promise<void>((resolve, reject) => {
      app.http.once('error', reject);
      app.http.listen(port, '0.0.0.0', () => {
        app.http.off('error', reject);
        resolve();
      });
    });
  } catch {
    await close();
    throw new Error('No se pudo abrir el puerto del servicio');
  }

  console.info(`Servicio de tiempo real escuchando en el puerto ${port}`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      void close().catch(() => {
        console.error('No se pudo completar el cierre del servicio');
        process.exitCode = 1;
      });
    });
  }
}

async function main() {
  let config: ReturnType<typeof readStartupEnv>;
  try {
    config = readStartupEnv(process.argv[2]);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Configuración de Realtime inválida');
    process.exitCode = 1;
    return;
  }

  await start(config).catch(() => {
    console.error('No se pudo iniciar el servicio. Revisa la configuración y el puerto.');
    process.exitCode = 1;
  });
}

void main();
