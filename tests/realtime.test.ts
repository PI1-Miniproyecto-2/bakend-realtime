import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { io, type Socket } from 'socket.io-client';
import { createMediaAccess } from '../src/services/media-access.service';
import { createCloudflareIceConfig } from '../src/services/cloudflare-turn.service';
import { createIceConfig, type IssueIceConfig } from '../src/services/ice-config.service';
import { createApp } from '../src/app';
import type { Message } from '../src/models/message';
import { createMessageStore } from '../src/services/message.service';
import { createCompleteProfileCheck } from '../src/services/profile.service';
import { createRoomReader, FirestoreRoomAuthorizer } from '../src/services/room.service';
import type { ClientEvents, MediaJoin, Presence, Reply, ServerEvents } from '../src/sockets/contracts';

type Client = Socket<ServerEvents, ClientEvents>;
const origin = 'http://localhost:5173';
const roomA = 'A'.repeat(20);
const roomB = 'B'.repeat(20);
const inactiveRoom = 'C'.repeat(20);
const malformedRoom = 'D'.repeat(20);
const missingRoom = 'E'.repeat(20);
const unavailableRoom = 'F'.repeat(20);

async function setup(
  t: TestContext,
  useDefaultAuthorizer = false,
  enableRoomEvents = false,
  issueIceConfig?: IssueIceConfig,
) {
  const documents = new Map<string, Record<string, unknown>>();
  const saved: Record<string, unknown>[] = [];
  const roomReads: string[] = [];
  const revoked = new Set(['revoked']);
  const tokenChecks = new Map<string, () => Promise<void>>();
  const observerErrors = new Map<string, (error: Error) => void>();
    type RoomSnapshot = {
    exists: boolean;
    data: () => Record<string, unknown> | undefined;
  };

  const listeners = new Map<
    string,
    (snapshot: RoomSnapshot) => void
  >();

  function publishRoom(roomId: string) {
    const path = `rooms/${roomId}`;
    const data = documents.get(path);

    listeners.get(path)?.({
      exists: data !== undefined,
      data: () => data,
    });
  }
  for (const uid of ['alice', 'bob', 'carol', 'incomplete']) {
    documents.set(`users/${uid}`, {
      firstName: 'Nombre', lastName: 'Apellido', username: uid, usernameNormalized: uid,
      email: `${uid}@example.test`, avatarId: 'avatar_book', authProvider: 'password',
      profileCompleted: uid !== 'incomplete', createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
    });
    documents.set(`usernames/${uid}`, { uid });
  }
  const room = (ownerUid: string, participantUids: string[]) => ({
    name: 'Sala de estudio', ownerUid, participantUids, createdAt: Timestamp.now(), status: 'active',
  });
  documents.set(`rooms/${roomA}`, room('alice', ['bob']));
  documents.set(`rooms/${roomB}`, room('carol', ['carol']));
  documents.set(`rooms/${inactiveRoom}`, { ...room('alice', []), status: 'inactive' });
  documents.set(`rooms/${malformedRoom}`, { ...room('alice', []), participantUids: [false] });

  const db = {
    doc(path: string) {
      return {
        path,

        async get() {
          if (path.startsWith('rooms/')) {
            roomReads.push(path);
          }

          if (path === `rooms/${unavailableRoom}`) {
            throw new Error('detalle privado');
          }

          return {
            data: () => documents.get(path),
          };
        },

        onSnapshot(callback: (snapshot: RoomSnapshot) => void, onError: (error: Error) => void) {
          observerErrors.set(path, onError);
          listeners.set(path, callback);

          queueMicrotask(() => {
            if (listeners.get(path) !== callback) return;

            const data = documents.get(path);

            callback({
              exists: data !== undefined,
              data: () => data,
            });
          });

          return () => {
            if (listeners.get(path) === callback) {
              listeners.delete(path);
              observerErrors.delete(path);
            }
          };
        },
      };
    },
    collection(path: string) {
      assert.ok(['usernames', 'realtime_messages'].includes(path));
      return {

where(field: string, operator: string, uid: string) {
  if (path === 'usernames') {
    assert.deepEqual(
      [field, operator],
      ['uid', '==']
    );

    return { uid };
  }

  assert.deepEqual(
    [field, operator],
    ['roomId', '==']
  );

  let results = saved
    .filter(message => message.roomId === uid)
    .sort((a, b) => {
      const dateA = a.createdAt as Timestamp;
      const dateB = b.createdAt as Timestamp;

      return (
        dateB.seconds - dateA.seconds ||
        dateB.nanoseconds - dateA.nanoseconds ||
        String(b.id).localeCompare(String(a.id))
      );
    });

  let maximum = results.length;

  const query = {
    orderBy() {
      return query;
    },

    startAfter(cursor: { id: string }) {
      const index = results.findIndex(
        message => message.id === cursor.id
      );

      results = results.slice(index + 1);
      return query;
    },

    limit(value: number) {
      maximum = value;
      return query;
    },

    async get() {
      return {
        docs: results.slice(0, maximum).map(message => ({
          id: String(message.id),
          data: () => message,
        })),
      };
    },
  };

  return query;
},


doc(documentId?: string) {
  assert.equal(path, 'realtime_messages');

  const id = documentId ?? randomUUID();

  return {
    id,

    async create(message: Record<string, unknown>) {
      if (message.content === 'fallo') {
        throw new Error('detalle privado');
      }

      saved.push(message);
    },

    async get() {
      const message = saved.find(
        item => item.id === id
      );

      return {
        id,
        exists: message !== undefined,
        data: () => message,
        get: (field: string) => message?.[field],
      };
    },
  };
},

      };
    },
    async runTransaction<T>(fn: (tx: {
      get: (ref: { get?: () => Promise<unknown>; uid?: string }) => Promise<unknown>;
    }) => Promise<T>) {
      return fn({
        async get(ref) {
          if (ref.get) return ref.get();
          return { docs: [...documents].filter(([path, data]) =>
            path.startsWith('usernames/') && data.uid === ref.uid).map(([path]) => ({ ref: { path } })) };
        },
      });
    },
  } as unknown as Firestore;
  const authorizer = new FirestoreRoomAuthorizer(createRoomReader(db));
  const app = createApp({
    origins: [origin],
    issueIceConfig,
    authorizer: useDefaultAuthorizer ? undefined : authorizer,
    hasCompleteProfile: createCompleteProfileCheck(db),
    async verifyToken(token) {
      await tokenChecks.get(token)?.();
      if (revoked.has(token) || !['alice', 'bob', 'carol', 'incomplete', 'deleted', 'tenant', 'anonymous'].includes(token)) {
        throw new Error('detalle privado');
      }
      return {
        uid: ['tenant', 'anonymous'].includes(token) ? 'alice' : token,
        firebase: {
          tenant: token === 'tenant' ? 'otro' : undefined,
          sign_in_provider: token === 'anonymous' ? 'anonymous' : 'password',
        },
      };
    },
    messages: createMessageStore(db),
    firestore: enableRoomEvents ? db : undefined,
  });
  const clients: Client[] = [];
  t.after(async () => {
    clients.forEach(client => client.disconnect());
    await app.close();
  });
  await new Promise<void>((resolve, reject) => {
    app.http.once('error', reject);
    app.http.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${(app.http.address() as AddressInfo).port}`;

  function client(token?: string, requestOrigin = origin) {
    const socket: Client = io(url, {
      autoConnect: false,
      forceNew: true,
      reconnection: false,
      transports: ['websocket'],
      extraHeaders: { Origin: requestOrigin },
      auth: { token, uid: 'suplantado' },
    });
    clients.push(socket);
    return socket;
  }

  async function connect(token: string) {
    const socket = client(token);
    await connection(socket);
    return socket;
  }
  return {
    url,
    client,
    connect,
    saved,
    documents,
    roomReads,
    revoked,
    publishRoom,
    listeners,
    observerErrors,
    tokenChecks,
    close: app.close,
  };
  
}

function connection(client: Client) {
  return new Promise<void>((resolve, reject) => {
    client.once('connect', resolve);
    client.once('connect_error', reject);
    client.connect();
  });
}

const nextPresence = (client: Client) =>
  new Promise<Presence>(resolve => client.once('room:users', resolve));

test('GET /health responde con JSON', { timeout: 5000 }, async t => {
  const { url } = await setup(t);
  const response = await fetch(`${url}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok' });
});

test('autentica un token válido y rechaza tokens ausentes o inválidos', { timeout: 5000 }, async t => {
  const { client, connect } = await setup(t);
  assert.equal((await connect('alice')).connected, true);
  for (const token of [undefined, 'inválido', 'tenant', 'incomplete', 'deleted', 'revoked', 'anonymous']) {
    await assert.rejects(connection(client(token)), {
      message: 'Autenticación requerida',
      data: { code: 'UNAUTHENTICATED' },
    });
  }
  await assert.rejects(connection(client('alice', 'https://otro.example')));
});

test('deniega salas por defecto y comprueba autorización por UID', { timeout: 5000 }, async t => {
  const defaultApp = await setup(t, true);
  const alice = await defaultApp.connect('alice');
  const denied = await alice.timeout(1000).emitWithAck('room:join', { roomId: roomA });
  assert.equal(denied.ok ? null : denied.error.code, 'FORBIDDEN');

  const simulatedApp = await setup(t);
  const carol = await simulatedApp.connect('carol');
  const forbidden = await carol.timeout(1000).emitWithAck('room:join', { roomId: roomA, uid: 'alice' });
  assert.equal(forbidden.ok ? null : forbidden.error.code, 'FORBIDDEN');
  const owner = await simulatedApp.connect('alice');
  for (const roomId of [missingRoom, inactiveRoom, malformedRoom, unavailableRoom]) {
    const result = await owner.timeout(1000).emitWithAck('room:join', { roomId });
    assert.equal(result.ok ? null : result.error.code, 'FORBIDDEN');
  }
  const count = simulatedApp.roomReads.length;
  const invalid = await owner.timeout(1000).emitWithAck('room:join', { roomId: '../users/alice' });
  assert.equal(invalid.ok ? null : invalid.error.code, 'INVALID_ROOM');
  assert.equal(simulatedApp.roomReads.length, count);
});

test('entrada, salida y desconexión actualizan presencia por UID', { timeout: 5000 }, async t => {
  const { connect } = await setup(t);
  const alice = await connect('alice');
  const secondTab = await connect('alice');
  const bob = await connect('bob');

  assert.deepEqual(await alice.timeout(1000).emitWithAck('room:join', { roomId: roomA }),
    { ok: true, data: { roomId: roomA } });
  const duplicate = nextPresence(alice);
  assert.equal((await secondTab.timeout(1000).emitWithAck('room:join', { roomId: roomA })).ok, true);
  assert.deepEqual(await duplicate, { roomId: roomA, users: ['alice'] });

  const arrival = nextPresence(alice);
  assert.equal((await bob.timeout(1000).emitWithAck('room:join', { roomId: roomA })).ok, true);
  assert.deepEqual(await arrival, { roomId: roomA, users: ['alice', 'bob'] });

  const leave = nextPresence(alice);
  assert.equal((await bob.timeout(1000).emitWithAck('room:leave', { roomId: roomA })).ok, true);
  assert.deepEqual(await leave, { roomId: roomA, users: ['alice'] });
  assert.equal((await bob.timeout(1000).emitWithAck('room:leave', { roomId: roomA })).ok, true);
  const outside = await bob.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' });
  assert.equal(outside.ok ? null : outside.error.code, 'NOT_JOINED');

  const disconnect = nextPresence(alice);
  secondTab.disconnect();
  assert.deepEqual(await disconnect, { roomId: roomA, users: ['alice'] });

  const rejoin = nextPresence(bob);
  assert.equal((await bob.timeout(1000).emitWithAck('room:join', { roomId: roomA })).ok, true);
  await rejoin;
  const lastTab = nextPresence(bob);
  alice.disconnect();
  assert.deepEqual(await lastTab, { roomId: roomA, users: ['bob'] });
});

test('persiste antes de emitir y aísla mensajes entre salas', { timeout: 5000 }, async t => {
  const { connect, saved } = await setup(t);
  const alice = await connect('alice');
  const bob = await connect('bob');
  const carol = await connect('carol');
  for (const [client, roomId] of [[alice, roomA], [bob, roomA], [carol, roomB]] as const) {
    assert.equal((await client.timeout(1000).emitWithAck('room:join', { roomId })).ok, true);
  }

  const received: Message[] = [];
  carol.on('chat:message', message => received.push(message));
  const delivered = new Promise<{ message: Message; stored: Record<string, unknown> }>(resolve =>
    bob.once('chat:message', message => resolve({ message, stored: saved[0] })));
  const result = await alice.timeout(1000).emitWithAck('chat:send', {
    roomId: roomA, content: ' Hola ', authorUid: 'bob', createdAt: '1970-01-01',
  });
  assert.equal(result.ok, true);
  const { message, stored } = await delivered;
  assert.ok(stored.createdAt instanceof Timestamp);
  assert.deepEqual({ ...stored, createdAt: stored.createdAt.toDate().toISOString() }, message);
  assert.equal(saved.length, 1);
  assert.deepEqual(result, { ok: true, data: message });
  assert.equal(message.authorUid, 'alice');
  assert.equal(message.content, 'Hola');
  assert.notEqual(message.createdAt, '1970-01-01');

  const afterFailure: Message[] = [];
  bob.on('chat:message', message => afterFailure.push(message));
  const rejected = await alice.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'fallo' });
  assert.equal(rejected.ok ? null : rejected.error.code, 'PERSISTENCE_ERROR');
  assert.equal(saved.length, 1);
  assert.equal((await bob.timeout(1000).emitWithAck('room:join', { roomId: roomA })).ok, true);
  assert.deepEqual(afterFailure, []);

  // La confirmación en el mismo socket actúa como barrera para los paquetes anteriores.
  assert.equal((await carol.timeout(1000).emitWithAck('room:join', { roomId: roomB })).ok, true);
  assert.deepEqual(received, []);

  const reverse = new Promise<Message>(resolve => alice.once('chat:message', resolve));
  assert.equal((await bob.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Respuesta' })).ok, true);
  assert.equal((await reverse).authorUid, 'bob');
  assert.equal(saved.length, 2);
});

test('valida el contenido y entrega un error seguro sin callback', { timeout: 5000 }, async t => {
  const { connect, saved } = await setup(t);
  const alice = await connect('alice');
  for (const content of ['   ', 'x'.repeat(2001), 123]) {
    const result = await alice.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content });
    assert.equal(result.ok ? null : result.error.code, 'INVALID_MESSAGE');
  }
  const error = new Promise(resolve => alice.once('room:error', resolve));
  alice.emit('chat:send', { roomId: roomA, content: 'Hola' });
  assert.deepEqual(await error, { code: 'NOT_JOINED', message: 'Debes entrar a la sala primero' });
  assert.equal(saved.length, 0);
});

test('expulsa al detectar pérdida de membresía, perfil o token', { timeout: 5000 }, async t => {
  const { connect, documents, revoked, saved } = await setup(t);
  const alice = await connect('alice');
  const bob = await connect('bob');
  const path = `rooms/${roomA}`;
  const room = documents.get(path)!;
  const profile = documents.get('users/bob')!;
  assert.equal((await alice.timeout(1000).emitWithAck('room:join', { roomId: roomA })).ok, true);

  for (const [deny, restore] of [
    [() => documents.set(path, { ...room, participantUids: [] }), () => documents.set(path, room)],
    [() => documents.delete('users/bob'), () => documents.set('users/bob', profile)],
    [() => revoked.add('bob'), () => revoked.delete('bob')],
  ]) {
    const arrival = nextPresence(alice);
    assert.equal((await bob.timeout(1000).emitWithAck('room:join', { roomId: roomA })).ok, true);
    await arrival;
    deny();
    const departure = nextPresence(alice);
    const rejected = await bob.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Bloqueado' });
    assert.equal(rejected.ok ? null : rejected.error.code, 'FORBIDDEN');
    assert.deepEqual(await departure, { roomId: roomA, users: ['alice'] });
    restore();
    const outside = await bob.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Bloqueado' });
    assert.equal(outside.ok ? null : outside.error.code, 'NOT_JOINED');
  }
  assert.equal(saved.length, 0);
  assert.equal((await alice.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Sigo aquí' })).ok, true);
});

test('rechaza un perfil completo con reserva inconsistente', { timeout: 5000 }, async t => {
  const { client, documents } = await setup(t);
  documents.set('usernames/duplicado', { uid: 'alice' });
  await assert.rejects(connection(client('alice')), {
    message: 'Autenticación requerida',
    data: { code: 'UNAUTHENTICATED' },
  });
});

test('persiste envíos simultáneos y limita la presencia a la sala', { timeout: 5000 }, async t => {
  const { connect, saved } = await setup(t);
  const [alice, bob, carol] = await Promise.all(['alice', 'bob', 'carol'].map(connect));
  assert.equal((await carol.timeout(1000).emitWithAck('room:join', { roomId: roomB })).ok, true);
  const presence: Presence[] = [];
  carol.on('room:users', update => presence.push(update));
  for (const socket of [alice, bob]) {
    assert.equal((await socket.timeout(1000).emitWithAck('room:join', { roomId: roomA })).ok, true);
  }

  const received: Message[] = [];
  const delivered = new Promise<void>(resolve => bob.on('chat:message', message => {
    received.push(message);
    if (received.length === 2) resolve();
  }));
  const results = await Promise.all([
    alice.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' }),
    bob.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Qué tal' }),
  ]);
  await delivered;
  assert.ok(results.every(result => result.ok));
  assert.deepEqual(new Set(received.map(message => message.id)), new Set(saved.map(message => message.id)));
  assert.equal(new Set(received.map(message => message.id)).size, 2);
  await carol.timeout(1000).emitWithAck('room:leave', { roomId: roomB });
  assert.deepEqual(presence, []);
});

test('US-08: recupera historial ordenado y paginado', {
  timeout: 5000,
}, async t => {
  const { connect, saved } = await setup(t);

  const alice = await connect('alice');

  for (let i = 1; i <= 120; i++) {
    saved.push({
      id: `mensaje-${i}`,
      roomId: roomA,
      authorUid: 'alice',
      content: `Mensaje ${i}`,
      createdAt: Timestamp.fromMillis(
        1700000000000 + i * 1000
      ),
    });
  }

  assert.equal(
    (await alice.timeout(1000).emitWithAck(
      'room:join',
      { roomId: roomA }
    )).ok,
    true
  );

  const first = await alice.timeout(1000).emitWithAck(
    'chat:history',
    { roomId: roomA }
  );

  assert.ok(first.ok);
  assert.equal(first.data.messages.length, 50);
  assert.equal(first.data.messages[0].content, 'Mensaje 71');
  assert.equal(first.data.messages[49].content, 'Mensaje 120');
  assert.equal(first.data.hasMore, true);
  assert.equal(first.data.nextCursor, 'mensaje-71');

  const second = await alice.timeout(1000).emitWithAck(
    'chat:history',
    {
      roomId: roomA,
      before: first.data.nextCursor,
    }
  );

  assert.ok(second.ok);
  assert.equal(second.data.messages.length, 50);
  assert.equal(second.data.messages[0].content, 'Mensaje 21');
  assert.equal(second.data.messages[49].content, 'Mensaje 70');
  assert.equal(second.data.hasMore, true);

  const third = await alice.timeout(1000).emitWithAck(
    'chat:history',
    {
      roomId: roomA,
      before: second.data.nextCursor,
    }
  );

  assert.ok(third.ok);
  assert.equal(third.data.messages.length, 20);
  assert.equal(third.data.messages[0].content, 'Mensaje 1');
  assert.equal(third.data.messages[19].content, 'Mensaje 20');
  assert.equal(third.data.hasMore, false);
  assert.equal(third.data.nextCursor, null);
});

test('US-08: devuelve historial vacío cuando no hay mensajes', {
  timeout: 5000,
}, async t => {
  const { connect } = await setup(t);
  const alice = await connect('alice');

  await alice.timeout(1000).emitWithAck(
    'room:join',
    { roomId: roomA }
  );

  const result = await alice.timeout(1000).emitWithAck(
    'chat:history',
    { roomId: roomA }
  );

  assert.deepEqual(result, {
    ok: true,
    data: {
      roomId: roomA,
      messages: [],
      hasMore: false,
      nextCursor: null,
    },
  });
});

test('US-08: aísla el historial entre salas', {
  timeout: 5000,
}, async t => {
  const { connect, saved } = await setup(t);

  const alice = await connect('alice');
  const carol = await connect('carol');

  saved.push({
    id: 'mensaje-privado',
    roomId: roomA,
    authorUid: 'alice',
    content: 'Mensaje privado de sala A',
    createdAt: Timestamp.now(),
  });

  await alice.timeout(1000).emitWithAck(
    'room:join',
    { roomId: roomA }
  );

  await carol.timeout(1000).emitWithAck(
    'room:join',
    { roomId: roomB }
  );

  const denied = await carol.timeout(1000).emitWithAck(
    'chat:history',
    { roomId: roomA }
  );

  assert.equal(
    denied.ok ? null : denied.error.code,
    'NOT_JOINED'
  );

  const allowed = await carol.timeout(1000).emitWithAck(
    'chat:history',
    { roomId: roomB }
  );

  assert.ok(allowed.ok);
  assert.deepEqual(allowed.data.messages, []);

  const invalidCursor = await carol.timeout(1000).emitWithAck(
    'chat:history',
    {
      roomId: roomB,
      before: 'mensaje-privado',
    }
  );

  assert.equal(
    invalidCursor.ok ? null : invalidCursor.error.code,
    'INVALID_HISTORY_CURSOR'
  );
});

test('US-08: valida parámetros del historial', {
  timeout: 5000,
}, async t => {
  const { connect } = await setup(t);
  const alice = await connect('alice');

  await alice.timeout(1000).emitWithAck(
    'room:join',
    { roomId: roomA }
  );

  for (const limit of [0, -1, 51, 1.5, '50', null]) {
    const result = await alice.timeout(1000).emitWithAck(
      'chat:history',
      { roomId: roomA, limit }
    );

    assert.equal(
      result.ok ? null : result.error.code,
      'INVALID_HISTORY_LIMIT'
    );
  }

  for (const before of ['', '../users/alice', 123, 'inexistente']) {
    const result = await alice.timeout(1000).emitWithAck(
      'chat:history',
      { roomId: roomA, before }
    );

    assert.equal(
      result.ok ? null : result.error.code,
      'INVALID_HISTORY_CURSOR'
    );
  }
});

test('US-08: protege el historial al perder membresía', {
  timeout: 5000,
}, async t => {
  const { connect, documents } = await setup(t);

  const bob = await connect('bob');

  assert.equal(
    (await bob.timeout(1000).emitWithAck(
      'room:join',
      { roomId: roomA }
    )).ok,
    true
  );

  const path = `rooms/${roomA}`;
  const room = documents.get(path)!;

  documents.set(path, {
    ...room,
    participantUids: [],
  });

  const result = await bob.timeout(1000).emitWithAck(
    'chat:history',
    { roomId: roomA }
  );

  assert.equal(
    result.ok ? null : result.error.code,
    'FORBIDDEN'
  );
});

test('US-08: permite reconectar y recuperar mensajes perdidos', {
  timeout: 5000,
}, async t => {
  const { connect } = await setup(t);

  const alice = await connect('alice');
  const bob = await connect('bob');

  assert.equal(
    (await alice.timeout(1000).emitWithAck(
      'room:join',
      { roomId: roomA }
    )).ok,
    true
  );

  assert.equal(
    (await bob.timeout(1000).emitWithAck(
      'room:join',
      { roomId: roomA }
    )).ok,
    true
  );

  // Bob pierde la conexión.
  const departure = nextPresence(alice);
  bob.disconnect();

  assert.deepEqual(await departure, {
    roomId: roomA,
    users: ['alice'],
  });

  // Alice envía un mensaje mientras Bob está desconectado.
  const sent = await alice.timeout(1000).emitWithAck(
    'chat:send',
    {
      roomId: roomA,
      content: 'Mensaje durante la desconexión',
    }
  );

  assert.ok(sent.ok);

  // Bob establece nuevamente la conexión.
  await connection(bob);

  const arrival = nextPresence(alice);

  const joined = await bob.timeout(1000).emitWithAck(
    'room:join',
    { roomId: roomA }
  );

  assert.ok(joined.ok);

  assert.deepEqual(await arrival, {
    roomId: roomA,
    users: ['alice', 'bob'],
  });

  // Recuperar mensajes enviados durante la desconexión.
  const history = await bob.timeout(1000).emitWithAck(
    'chat:history',
    { roomId: roomA }
  );

  assert.ok(history.ok);
  assert.equal(history.data.messages.length, 1);

  assert.equal(
    history.data.messages[0].content,
    'Mensaje durante la desconexión'
  );

  // Comprobar que recibe mensajes en tiempo real nuevamente.
  const delivered = new Promise<Message>(resolve =>
    bob.once('chat:message', resolve)
  );

  const newMessage = await alice.timeout(1000).emitWithAck(
    'chat:send',
    {
      roomId: roomA,
      content: 'Bienvenido nuevamente',
    }
  );

  assert.ok(newMessage.ok);

  assert.equal(
    (await delivered).content,
    'Bienvenido nuevamente'
  );
});

test('US-08: rechaza reconexión con token revocado', {
  timeout: 5000,
}, async t => {
  const { connect, revoked } = await setup(t);

  const bob = await connect('bob');

  const joined = await bob.timeout(1000).emitWithAck(
    'room:join',
    { roomId: roomA }
  );

  assert.ok(joined.ok);

  bob.disconnect();

  // Simular revocación del token.
  revoked.add('bob');

  await assert.rejects(connection(bob), {
    message: 'Autenticación requerida',
    data: {
      code: 'UNAUTHENTICATED',
    },
  });

  assert.equal(bob.connected, false);
});

test('US-08: impide reingreso si se pierde la membresía', {
  timeout: 5000,
}, async t => {
  const { connect, documents } = await setup(t);

  const bob = await connect('bob');

  assert.ok(
    (await bob.timeout(1000).emitWithAck(
      'room:join',
      { roomId: roomA }
    )).ok
  );

  bob.disconnect();

  const path = `rooms/${roomA}`;
  const room = documents.get(path)!;

  // Retirar la autorización de Bob.
  documents.set(path, {
    ...room,
    participantUids: [],
  });

  await connection(bob);

  const result = await bob.timeout(1000).emitWithAck(
    'room:join',
    { roomId: roomA }
  );

  assert.equal(
    result.ok ? null : result.error.code,
    'FORBIDDEN'
  );

  const history = await bob.timeout(1000).emitWithAck(
    'chat:history',
    { roomId: roomA }
  );

  assert.equal(
    history.ok ? null : history.error.code,
    'NOT_JOINED'
  );
});

// US-10-06: Notificaciones de edición.
test('US-10: notifica la edición únicamente a los participantes de la sala', {
  timeout: 5000,
}, async t => {
  const { connect, documents, publishRoom } =
    await setup(t, false, true);

  const alice = await connect('alice');
  const bob = await connect('bob');
  const carol = await connect('carol');

  for (const [socket, roomId] of [
    [alice, roomA],
    [bob, roomA],
    [carol, roomB],
  ] as const) {
    assert.ok(
      (await socket.timeout(1000).emitWithAck(
        'room:join',
        { roomId }
      )).ok
    );
  }

  const outside: unknown[] = [];

  carol.on('room:updated', event => {
    outside.push(event);
  });

  const ownerUpdate = new Promise(resolve =>
    alice.once('room:updated', resolve)
  );

  const participantUpdate = new Promise(resolve =>
    bob.once('room:updated', resolve)
  );

  const path = `rooms/${roomA}`;

  documents.set(path, {
    ...documents.get(path)!,
    name: 'Matemáticas avanzadas',
  });

  publishRoom(roomA);

  const expected = {
    roomId: roomA,
    name: 'Matemáticas avanzadas',
  };

  assert.deepEqual(await ownerUpdate, expected);
  assert.deepEqual(await participantUpdate, expected);

  await carol.timeout(1000).emitWithAck(
    'room:join',
    { roomId: roomB }
  );

  assert.deepEqual(outside, []);
});


// US-11-06: Notificaciones de eliminación.
test('US-11: notifica la eliminación y expulsa a los participantes', {
  timeout: 5000,
}, async t => {
  const { connect, documents, publishRoom, listeners } =
    await setup(t, false, true);

  const alice = await connect('alice');
  const bob = await connect('bob');
  const carol = await connect('carol');

  for (const [socket, roomId] of [
    [alice, roomA],
    [bob, roomA],
    [carol, roomB],
  ] as const) {
    assert.ok(
      (await socket.timeout(1000).emitWithAck(
        'room:join',
        { roomId }
      )).ok
    );
  }

  const outside: unknown[] = [];

  carol.on('room:deleted', event => {
    outside.push(event);
  });

  const ownerDeleted = new Promise(resolve =>
    alice.once('room:deleted', resolve)
  );

  const participantDeleted = new Promise(resolve =>
    bob.once('room:deleted', resolve)
  );

  documents.delete(`rooms/${roomA}`);
  publishRoom(roomA);

  assert.deepEqual(await ownerDeleted, {
    roomId: roomA,
  });

  assert.deepEqual(await participantDeleted, {
    roomId: roomA,
  });

  const send = await bob.timeout(1000).emitWithAck(
    'chat:send',
    {
      roomId: roomA,
      content: 'Mensaje después de eliminar',
    }
  );

  assert.equal(
    send.ok ? null : send.error.code,
    'NOT_JOINED'
  );

  const history = await bob.timeout(1000).emitWithAck(
    'chat:history',
    { roomId: roomA }
  );

  assert.equal(
    history.ok ? null : history.error.code,
    'NOT_JOINED'
  );

  const rejoin = await bob.timeout(1000).emitWithAck(
    'room:join',
    { roomId: roomA }
  );

  assert.equal(
    rejoin.ok ? null : rejoin.error.code,
    'FORBIDDEN'
  );

  const otherRoom = await carol.timeout(1000).emitWithAck(
    'chat:send',
    {
      roomId: roomB,
      content: 'Mi sala sigue funcionando',
    }
  );

  assert.ok(otherRoom.ok);
  assert.deepEqual(outside, []);
  assert.equal(listeners.has(`rooms/${roomA}`), false);
});


// Seguridad: pérdida de membresía.
test('Realtime: retira al participante cuando pierde acceso a la sala', {
  timeout: 5000,
}, async t => {
  const { connect, documents, publishRoom } =
    await setup(t, false, true);

  const alice = await connect('alice');
  const bob = await connect('bob');

  for (const socket of [alice, bob]) {
    assert.ok(
      (await socket.timeout(1000).emitWithAck(
        'room:join',
        { roomId: roomA }
      )).ok
    );
  }

  const denied = new Promise(resolve =>
    bob.once('room:error', resolve)
  );

  const path = `rooms/${roomA}`;

  documents.set(path, {
    ...documents.get(path)!,
    participantUids: [],
  });

  publishRoom(roomA);

  assert.deepEqual(await denied, {
    code: 'FORBIDDEN',
    message: 'Acceso a la sala denegado',
  });

  const received: Message[] = [];

  bob.on('chat:message', message => {
    received.push(message);
  });

  const sent = await alice.timeout(1000).emitWithAck(
    'chat:send',
    {
      roomId: roomA,
      content: 'Mensaje privado',
    }
  );

  assert.ok(sent.ok);

  const history = await bob.timeout(1000).emitWithAck(
    'chat:history',
    { roomId: roomA }
  );

  assert.equal(
    history.ok ? null : history.error.code,
    'NOT_JOINED'
  );

  assert.deepEqual(received, []);
});


// Liberación de recursos.
test('Realtime: deja de escuchar Firestore cuando la sala queda vacía', {
  timeout: 5000,
}, async t => {
  const { connect, listeners } =
    await setup(t, false, true);

  const alice = await connect('alice');

  assert.ok(
    (await alice.timeout(1000).emitWithAck(
      'room:join',
      { roomId: roomA }
    )).ok
  );

  assert.equal(
    listeners.has(`rooms/${roomA}`),
    true
  );

  assert.ok(
    (await alice.timeout(1000).emitWithAck(
      'room:leave',
      { roomId: roomA }
    )).ok
  );

  assert.equal(
    listeners.has(`rooms/${roomA}`),
    false
  );
});

async function joinStudy(socket: Client, roomId = roomA) {
  assert.deepEqual(await socket.timeout(1000).emitWithAck('room:join', { roomId }),
    { ok: true, data: { roomId } });
}

async function joinMedia(socket: Client, roomId = roomA): Promise<MediaJoin> {
  const result: Parameters<Reply<MediaJoin>>[0] = await socket.timeout(1000).emitWithAck('webrtc:join', { roomId });
  assert.equal(result.ok, true);
  return result.data;
}

async function mediaFixture(t: TestContext, observe = false) {
  const fixture = await setup(t, false, observe);
  const alice = await fixture.connect('alice');
  const bob = await fixture.connect('bob');
  await Promise.all([joinStudy(alice), joinStudy(bob)]);
  await joinMedia(alice);
  await joinMedia(bob);
  return { ...fixture, alice, bob };
}

function nextParticipantLeft(socket: Client) {
  return new Promise<Parameters<ServerEvents['webrtc:participant-left']>[0]>(
    resolve => socket.once('webrtc:participant-left', resolve),
  );
}

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

const offer = { type: 'offer', sdp: 'v=0\r\n' };
const answer = { type: 'answer', sdp: 'v=0\r\n' };
const candidate = {
  candidate: 'candidate:1 1 UDP 2122260223 192.0.2.1 5000 typ host',
  sdpMid: '0', sdpMLineIndex: 0, usernameFragment: null,
};
const webRtcOptions = { timeout: 5000 };

test('WebRTC admite al propietario y publica el listado inicial', webRtcOptions, async t => {
  const { connect } = await setup(t);
  const alice = await connect('alice');
  await joinStudy(alice);
  const list = new Promise<Parameters<ServerEvents['webrtc:participants']>[0]>(
    resolve => alice.once('webrtc:participants', resolve),
  );
  const own = { peerId: alice.id, uid: 'alice', cameraEnabled: false, micEnabled: false };
  assert.deepEqual(await joinMedia(alice), { roomId: roomA, peerId: alice.id, participants: [own], presentation: null });
  assert.deepEqual(await list, { roomId: roomA, participants: [own], presentation: null });
});

test('WebRTC rechaza entrada sin study y sin membresía', webRtcOptions, async t => {
  const { connect } = await setup(t);
  const alice = await connect('alice');
  const carol = await connect('carol');
  const missing = await alice.timeout(1000).emitWithAck('webrtc:join', { roomId: roomA });
  const forbidden = await carol.timeout(1000).emitWithAck('webrtc:join', { roomId: roomA, uid: 'alice' });
  assert.equal(!missing.ok && missing.error.code, 'NOT_JOINED');
  assert.equal(!forbidden.ok && forbidden.error.code, 'FORBIDDEN');
  const invalid = await alice.timeout(1000).emitWithAck('webrtc:join', { roomId: '../users/alice' });
  assert.equal(!invalid.ok && invalid.error.code, 'INVALID_ROOM');
});

test('WebRTC retransmite SDP solo al destinatario y toma la identidad del socket', webRtcOptions, async t => {
  const { alice, bob, connect } = await mediaFixture(t);
  const other = await connect('alice');
  await joinStudy(other);
  await joinMedia(other);
  let leaks = 0;
  other.on('webrtc:offer', () => leaks++);
  alice.on('webrtc:offer', () => leaks++);
  const incomingOffer = new Promise<Parameters<ServerEvents['webrtc:offer']>[0]>(
    resolve => bob.once('webrtc:offer', resolve),
  );
  assert.deepEqual(await alice.timeout(1000).emitWithAck('webrtc:offer', {
    roomId: roomA, targetPeerId: bob.id, description: { ...offer, extra: 'descartado' },
    fromPeerId: other.id, fromUid: 'carol', peerId: other.id, uid: 'carol',
  }), { ok: true, data: { roomId: roomA } });
  assert.deepEqual(await incomingOffer, {
    roomId: roomA, fromPeerId: alice.id, fromUid: 'alice', description: offer,
  });
  const incomingAnswer = new Promise<Parameters<ServerEvents['webrtc:answer']>[0]>(
    resolve => alice.once('webrtc:answer', resolve),
  );
  assert.equal((await bob.timeout(1000).emitWithAck('webrtc:answer', {
    roomId: roomA, targetPeerId: alice.id, description: answer,
  })).ok, true);
  assert.deepEqual(await incomingAnswer, {
    roomId: roomA, fromPeerId: bob.id, fromUid: 'bob', description: answer,
  });
  await joinMedia(other);
  assert.equal(leaks, 0);
});

test('WebRTC retransmite ICE ordenado y admite ambos marcadores de fin', webRtcOptions, async t => {
  const { alice, bob, saved } = await mediaFixture(t);
  const received: unknown[] = [];
  const complete = new Promise<void>(resolve => bob.on('webrtc:ice-candidate', payload => {
    received.push(payload);
    if (received.length === 3) resolve();
  }));
  const candidates = [candidate, { candidate: '' }, null];
  const acks = await Promise.all(candidates.map(value => alice.timeout(1000).emitWithAck(
    'webrtc:ice-candidate', { roomId: roomA, targetPeerId: bob.id, candidate: value },
  )));
  assert.ok(acks.every(result => result.ok));
  await complete;
  assert.deepEqual(received, candidates.map(value => ({
    roomId: roomA, fromPeerId: alice.id, fromUid: 'alice', candidate: value,
  })));
  assert.deepEqual(saved, []);
});

test('WebRTC rechaza el tipo, contenido y tamaño de SDP inválido', webRtcOptions, async t => {
  const { alice, bob } = await mediaFixture(t);
  for (const description of [answer, { type: 'offer', sdp: '  ' }, null,
    { type: 'offer', sdp: 7 }, { type: 'offer', sdp: 'ñ'.repeat(15_000) }]) {
    const result = await alice.timeout(1000).emitWithAck('webrtc:offer', {
      roomId: roomA, targetPeerId: bob.id, description,
    });
    assert.equal(!result.ok && result.error.code, 'INVALID_SDP');
  }
  const result = await alice.timeout(1000).emitWithAck('webrtc:answer', {
    roomId: roomA, targetPeerId: bob.id, description: offer,
  });
  assert.equal(!result.ok && result.error.code, 'INVALID_SDP');
});

test('WebRTC rechaza campos ICE inválidos', webRtcOptions, async t => {
  const { alice, bob } = await mediaFixture(t);
  for (const value of [undefined, [], { candidate: 5 }, { candidate: 'x', sdpMid: '0' },
    { candidate: candidate.candidate }, { ...candidate, sdpMid: false },
    { ...candidate, sdpMLineIndex: -1 }, { ...candidate, sdpMLineIndex: 1.5 },
    { ...candidate, usernameFragment: 5 }, { ...candidate, candidate: 'x'.repeat(4097) }]) {
    const result = await alice.timeout(1000).emitWithAck('webrtc:ice-candidate', {
      roomId: roomA, targetPeerId: bob.id, candidate: value,
    });
    assert.equal(!result.ok && result.error.code, 'INVALID_ICE');
  }
});

test('WebRTC rechaza destinos inexistentes, propios, de otra sala o solo en study', webRtcOptions, async t => {
  const { alice, bob, connect } = await mediaFixture(t);
  const carol = await connect('carol');
  const tab = await connect('bob');
  await joinStudy(carol, roomB);
  await joinMedia(carol, roomB);
  await joinStudy(tab);
  for (const targetPeerId of ['inexistente', alice.id, carol.id, tab.id]) {
    const result = await alice.timeout(1000).emitWithAck('webrtc:offer', {
      roomId: roomA, targetPeerId, description: offer,
    });
    assert.equal(!result.ok && result.error.code, 'INVALID_TARGET');
  }
  const result = await tab.timeout(1000).emitWithAck('webrtc:offer', {
    roomId: roomA, targetPeerId: bob.id, description: offer,
  });
  assert.equal(!result.ok && result.error.code, 'MEDIA_NOT_JOINED');
});

test('WebRTC admite ingresos simultáneos, varias pestañas e ingreso idempotente', webRtcOptions, async t => {
  const { connect } = await setup(t);
  const [alice, tab, bob] = await Promise.all(['alice', 'alice', 'bob'].map(connect));
  const sockets = [alice, tab, bob];
  await Promise.all(sockets.map(socket => joinStudy(socket)));
  const joined: string[] = [];
  alice.on('webrtc:participant-joined', participant => joined.push(participant.peerId));
  await Promise.all(sockets.map(socket => joinMedia(socket)));
  const repeated = await joinMedia(alice);
  assert.equal(repeated.peerId, alice.id);
  assert.deepEqual(new Set(repeated.participants.map(participant => participant.peerId)),
    new Set(sockets.map(socket => socket.id)));
  assert.equal(repeated.participants.filter(participant => participant.uid === 'alice').length, 2);
  const count = joined.length;
  await joinMedia(tab);
  await joinMedia(alice);
  assert.equal(joined.length, count);
});

function nextMediaState(socket: Client) {
  return new Promise<Parameters<ServerEvents['webrtc:media-state']>[0]>(
    resolve => socket.once('webrtc:media-state', resolve),
  );
}

test('US13-BE-02 a 06 y 15: controles independientes conservan estudio y llamada', webRtcOptions, async t => {
  const { alice, bob } = await mediaFixture(t);
  const departures: string[] = [];
  bob.on('webrtc:participant-left', participant => departures.push(participant.peerId));

  const states = [
    { micEnabled: true, cameraEnabled: false },
    { micEnabled: false, cameraEnabled: false },
    { micEnabled: false, cameraEnabled: true },
    { micEnabled: true, cameraEnabled: true },
    { micEnabled: true, cameraEnabled: false },
  ];

  for (const state of states) {
    const ownEvent = nextMediaState(alice);
    const peerEvent = nextMediaState(bob);
    const update = { roomId: roomA, ...state };
    const expected = { ...update, peerId: alice.id, uid: 'alice' };

    assert.deepEqual(await alice.timeout(1000).emitWithAck('webrtc:media-state', update),
      { ok: true, data: { roomId: roomA } });
    assert.deepEqual(await ownEvent, expected);
    assert.deepEqual(await peerEvent, expected);

    const list = await joinMedia(bob);
    assert.deepEqual(list.participants.find(peer => peer.peerId === alice.id),
      { ...state, peerId: alice.id, uid: 'alice' });
  }

  const chat = await alice.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' });
  assert.equal(chat.ok, true);
  assert.deepEqual(departures, []);
});

test('US13-BE-07 y 13: un peer nuevo recibe los estados independientes de dos pestañas', webRtcOptions, async t => {
  const { connect } = await setup(t);
  const [alice, tab] = await Promise.all([connect('alice'), connect('alice')]);
  for (const peer of [alice, tab]) {
    await joinStudy(peer);
    await joinMedia(peer);
  }

  const aliceState = { cameraEnabled: true, micEnabled: false };
  const tabState = { cameraEnabled: false, micEnabled: true };
  for (const [peer, observer, state] of [[alice, tab, aliceState], [tab, alice, tabState]] as const) {
    const updated = nextMediaState(observer);
    assert.deepEqual(await peer.timeout(1000).emitWithAck('webrtc:media-state', { roomId: roomA, ...state }),
      { ok: true, data: { roomId: roomA } });
    assert.deepEqual(await updated, { roomId: roomA, peerId: peer.id, uid: 'alice', ...state });
  }

  const bob = await connect('bob');
  await joinStudy(bob);
  const list = new Promise<Parameters<ServerEvents['webrtc:participants']>[0]>(
    resolve => bob.once('webrtc:participants', resolve),
  );
  const participants = [
    { peerId: alice.id, uid: 'alice', ...aliceState },
    { peerId: tab.id, uid: 'alice', ...tabState },
    { peerId: bob.id, uid: 'bob', cameraEnabled: false, micEnabled: false },
  ];
  assert.deepEqual(await joinMedia(bob), { roomId: roomA, peerId: bob.id, participants, presentation: null });
  assert.deepEqual(await list, { roomId: roomA, participants, presentation: null });
});

test('US13-BE-08: la cola difunde cambios consecutivos en orden y conserva el último', webRtcOptions, async t => {
  const { alice, bob } = await mediaFixture(t);
  const states = [
    { roomId: roomA, cameraEnabled: false, micEnabled: true },
    { roomId: roomA, cameraEnabled: true, micEnabled: true },
    { roomId: roomA, cameraEnabled: true, micEnabled: false },
  ];
  const updates: Parameters<ServerEvents['webrtc:media-state']>[0][] = [];
  bob.on('webrtc:media-state', update => updates.push(update));

  const acknowledgements = await Promise.all(states.map(state =>
    alice.timeout(1000).emitWithAck('webrtc:media-state', state),
  ));
  assert.deepEqual(acknowledgements, states.map(() => ({ ok: true, data: { roomId: roomA } })));

  // El ACK del listado en el mismo socket receptor llega después de las difusiones anteriores.
  const list = await joinMedia(bob);
  assert.deepEqual(updates, states.map(state => ({ ...state, peerId: alice.id, uid: 'alice' })));
  const { cameraEnabled, micEnabled } = states[2];
  assert.deepEqual(list.participants.find(peer => peer.peerId === alice.id),
    { peerId: alice.id, uid: 'alice', cameraEnabled, micEnabled });
});

test('US13-BE-09, 10 y 12: WebRTC difunde solo en media y usa la identidad del socket', webRtcOptions, async t => {
  const { alice, bob, connect } = await mediaFixture(t);
  const tab = await connect('bob');
  const carol = await connect('carol');
  await joinStudy(tab);
  await joinStudy(carol, roomB);
  const otherRoomBefore = await joinMedia(carol, roomB);

  const unexpected: Parameters<ServerEvents['webrtc:media-state']>[0][] = [];
  tab.on('webrtc:media-state', update => unexpected.push(update));
  carol.on('webrtc:media-state', update => unexpected.push(update));
  const update = { roomId: roomA, cameraEnabled: true, micEnabled: false };
  const updated = nextMediaState(bob);
  assert.deepEqual(await alice.timeout(1000).emitWithAck('webrtc:media-state', {
    ...update, peerId: bob.id, uid: 'bob',
  }), { ok: true, data: { roomId: roomA } });
  assert.deepEqual(await updated, { ...update, peerId: alice.id, uid: 'alice' });

  const denied = await tab.timeout(1000).emitWithAck('webrtc:media-state', {
    ...update, peerId: alice.id, uid: 'alice', micEnabled: true,
  });
  assert.equal(!denied.ok && denied.error.code, 'MEDIA_NOT_JOINED');
  assert.deepEqual((await joinMedia(bob)).participants, [
    { peerId: alice.id, uid: 'alice', cameraEnabled: true, micEnabled: false },
    { peerId: bob.id, uid: 'bob', cameraEnabled: false, micEnabled: false },
  ]);
  assert.deepEqual(await joinMedia(carol, roomB), otherRoomBefore);
  assert.deepEqual(unexpected, []);
});

test('US13-BE-11: rechaza estados inválidos sin difundir ni modificar el listado', webRtcOptions, async t => {
  const { alice, bob } = await mediaFixture(t);
  const before = await joinMedia(bob);
  const updates: Parameters<ServerEvents['webrtc:media-state']>[0][] = [];
  bob.on('webrtc:media-state', update => updates.push(update));

  for (const state of [
    { cameraEnabled: 'true', micEnabled: false },
    { cameraEnabled: false, micEnabled: 0 },
    { cameraEnabled: true },
    { micEnabled: true },
  ]) {
    const result = await alice.timeout(1000).emitWithAck('webrtc:media-state', { roomId: roomA, ...state });
    assert.equal(!result.ok && result.error.code, 'INVALID_MEDIA_STATE');
  }

  assert.deepEqual(await joinMedia(bob), before);
  assert.deepEqual(updates, []);
});

test('WebRTC leave es idempotente y conserva el chat', webRtcOptions, async t => {
  const { alice, bob } = await mediaFixture(t);
  const left = nextParticipantLeft(alice);
  let departures = 0;
  alice.on('webrtc:participant-left', () => departures++);
  for (let i = 0; i < 2; i++) {
    assert.equal((await bob.timeout(1000).emitWithAck('webrtc:leave', { roomId: roomA })).ok, true);
  }
  assert.equal((await left).peerId, bob.id);
  assert.equal((await joinMedia(alice)).participants.length, 1);
  assert.equal(departures, 1);
  assert.equal((await bob.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' })).ok, true);
});

test('WebRTC limpia al salir de study y exige volver a entrar', webRtcOptions, async t => {
  const { alice, bob } = await mediaFixture(t);
  const left = nextParticipantLeft(alice);
  assert.equal((await bob.timeout(1000).emitWithAck('room:leave', { roomId: roomA })).ok, true);
  assert.equal((await left).peerId, bob.id);
  const result = await bob.timeout(1000).emitWithAck('webrtc:join', { roomId: roomA });
  assert.equal(!result.ok && result.error.code, 'NOT_JOINED');
  assert.equal((await joinMedia(alice)).participants.length, 1);
});

test('US13-BE-14: WebRTC limpia al desconectar y asigna otro peerId al reconectar', webRtcOptions, async t => {
  const { alice, bob } = await mediaFixture(t);
  const oldId = bob.id;
  const state = { roomId: roomA, cameraEnabled: true, micEnabled: true };
  const before = nextMediaState(alice);
  assert.deepEqual(await bob.timeout(1000).emitWithAck('webrtc:media-state', state),
    { ok: true, data: { roomId: roomA } });
  assert.deepEqual(await before, { ...state, peerId: oldId, uid: 'bob' });
  const left = nextParticipantLeft(alice);
  bob.disconnect();
  assert.equal((await left).peerId, oldId);
  const result = await alice.timeout(1000).emitWithAck('webrtc:offer', {
    roomId: roomA, targetPeerId: oldId, description: offer,
  });
  assert.equal(!result.ok && result.error.code, 'INVALID_TARGET');
  await connection(bob);
  await joinStudy(bob);
  const rejoined = await joinMedia(bob);
  assert.notEqual(rejoined.peerId, oldId);
  assert.ok(!rejoined.participants.some(participant => participant.peerId === oldId));
  assert.deepEqual(rejoined.participants.find(peer => peer.peerId === rejoined.peerId),
    { peerId: rejoined.peerId, uid: 'bob', cameraEnabled: false, micEnabled: false });

  const updated = nextMediaState(alice);
  assert.deepEqual(await bob.timeout(1000).emitWithAck('webrtc:media-state', state),
    { ok: true, data: { roomId: roomA } });
  assert.deepEqual(await updated, { ...state, peerId: rejoined.peerId, uid: 'bob' });
  assert.deepEqual((await joinMedia(alice)).participants.find(peer => peer.peerId === rejoined.peerId),
    { peerId: rejoined.peerId, uid: 'bob', cameraEnabled: true, micEnabled: true });
});

test('WebRTC limpia al eliminar la sala observada', webRtcOptions, async t => {
  const { alice, bob, documents, publishRoom, listeners } = await mediaFixture(t, true);
  const ownDeparture = new Promise<void>(resolve => bob.on('webrtc:participant-left', participant => {
    if (participant.peerId === bob.id) resolve();
  }));
  documents.delete(`rooms/${roomA}`);
  publishRoom(roomA);
  await ownDeparture;
  const result = await alice.timeout(1000).emitWithAck('webrtc:join', { roomId: roomA });
  assert.equal(!result.ok && result.error.code, 'FORBIDDEN');
  assert.equal(listeners.size, 0);
});

test('WebRTC limpia al observar pérdida de membresía', webRtcOptions, async t => {
  const { alice, bob, documents, publishRoom } = await mediaFixture(t, true);
  const left = nextParticipantLeft(alice);
  documents.get(`rooms/${roomA}`)!.participantUids = [];
  publishRoom(roomA);
  assert.equal((await left).peerId, bob.id);
  assert.equal((await joinMedia(alice)).participants.length, 1);
});

test('WebRTC revalida autenticación del destinatario y limpia su sesión revocada', webRtcOptions, async t => {
  const { alice, bob, revoked } = await mediaFixture(t);
  const left = nextParticipantLeft(alice);
  revoked.add('bob');
  const result = await alice.timeout(1000).emitWithAck('webrtc:offer', {
    roomId: roomA, targetPeerId: bob.id, description: offer,
  });
  assert.equal(!result.ok && result.error.code, 'INVALID_TARGET');
  assert.equal((await left).peerId, bob.id);
  assert.ok(bob.connected);
  assert.equal((await joinMedia(alice)).participants.length, 1);
});

test('WebRTC limpia autenticación del remitente y emite errores seguros sin callback', webRtcOptions, async t => {
  const { alice, bob, revoked } = await mediaFixture(t);
  const left = nextParticipantLeft(alice);
  const error = new Promise<Parameters<ServerEvents['webrtc:error']>[0]>(
    resolve => bob.once('webrtc:error', resolve),
  );
  revoked.add('bob');
  bob.emit('webrtc:media-state', { roomId: roomA, cameraEnabled: true, micEnabled: false });
  assert.deepEqual(await error, { code: 'FORBIDDEN', message: 'Acceso a la sala denegado' });
  assert.equal((await left).peerId, bob.id);
  assert.ok(bob.connected);
});

test('WebRTC limpia tras un fallo del observador y descarta callbacks antiguos', webRtcOptions, async t => {
  const { alice, observerErrors, listeners } = await mediaFixture(t, true);
  const fail = observerErrors.get(`rooms/${roomA}`)!;
  const left = nextParticipantLeft(alice);
  fail(new Error('detalle privado'));
  await left;
  assert.equal(listeners.size, 0);
  await joinStudy(alice);
  await joinMedia(alice);
  fail(new Error('callback obsoleto'));
  assert.equal((await joinMedia(alice)).participants.length, 1);
});

for (const interruption of ['reingreso', 'expulsión', 'desconexión'] as const) {
  test(`WebRTC descarta una oferta pendiente durante ${interruption} del destino`, webRtcOptions, async t => {
    const { alice, bob, tokenChecks, documents, publishRoom } = await mediaFixture(t, true);
    const entered = gate();
    const resume = gate();
    t.after(() => resume.resolve());
    tokenChecks.set('alice', () => {
      entered.resolve();
      return resume.promise;
    });
    let relayed = false;
    bob.on('webrtc:offer', () => { relayed = true; });
    const pending = alice.timeout(3000).emitWithAck('webrtc:offer', {
      roomId: roomA, targetPeerId: bob.id, description: offer,
    });
    await entered.promise;
    const left = nextParticipantLeft(alice);
    if (interruption === 'reingreso') {
      assert.equal((await bob.timeout(1000).emitWithAck('webrtc:leave', { roomId: roomA })).ok, true);
      await joinMedia(bob);
    } else if (interruption === 'expulsión') {
      documents.get(`rooms/${roomA}`)!.participantUids = [];
      publishRoom(roomA);
    } else {
      bob.disconnect();
    }
    await left;
    resume.resolve();
    const result = await pending;
    assert.equal(!result.ok && result.error.code, 'INVALID_TARGET');
    if (interruption === 'reingreso') await joinMedia(bob);
    assert.equal(relayed, false);
  });
}

test('WebRTC limita la cola bajo carga y permite salir y seguir usando chat', webRtcOptions, async t => {
  const { alice, bob, tokenChecks } = await mediaFixture(t);
  const resume = gate();
  t.after(() => resume.resolve());
  tokenChecks.set('alice', () => resume.promise);
  const requests = Array.from({ length: 129 }, () => alice.timeout(3000).emitWithAck(
    'webrtc:ice-candidate', { roomId: roomA, targetPeerId: bob.id, candidate: null },
  ));
  const overLimit = await requests[128];
  assert.equal(!overLimit.ok && overLimit.error.code, 'MEDIA_LIMIT');
  resume.resolve();
  assert.ok((await Promise.all(requests.slice(0, 128))).every(result => result.ok));
  assert.equal((await alice.timeout(1000).emitWithAck('webrtc:leave', { roomId: roomA })).ok, true);
  assert.equal((await alice.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' })).ok, true);
});

test('WebRTC cierra sockets HTTP y observadores con sesiones activas', webRtcOptions, async t => {
  const { alice, bob, listeners, observerErrors, close, url } = await mediaFixture(t, true);
  const disconnected = [alice, bob].map(socket => new Promise<void>(
    resolve => socket.once('disconnect', () => resolve()),
  ));
  await Promise.all([close(), close(), ...disconnected]);
  assert.equal(listeners.size, 0);
  assert.equal(observerErrors.size, 0);
  await assert.rejects(fetch(`${url}/health`));
});

test('WebRTC no aplica estados encolados a una nueva sesión del mismo peer', webRtcOptions, async t => {
  const { alice, bob } = await mediaFixture(t);
  const leave = bob.timeout(1000).emitWithAck('webrtc:leave', { roomId: roomA });
  const rejoin = joinMedia(bob);
  const staleState = bob.timeout(1000).emitWithAck('webrtc:media-state', {
    roomId: roomA, cameraEnabled: true, micEnabled: true,
  });
  assert.equal((await leave).ok, true);
  await rejoin;
  const result = await staleState;
  assert.equal(!result.ok && result.error.code, 'MEDIA_NOT_JOINED');
  const snapshot = await joinMedia(alice);
  const participant = snapshot.participants.find(item => item.peerId === bob.id);
  assert.equal(participant?.cameraEnabled, false);
  assert.equal(participant?.micEnabled, false);
});

test('WebRTC cierra aunque una verificación de señalización siga pendiente', webRtcOptions, async t => {
  const { alice, bob, tokenChecks, close } = await mediaFixture(t);
  const entered = gate();
  const resume = gate();
  t.after(resume.resolve);
  tokenChecks.set('alice', () => {
    entered.resolve();
    return resume.promise;
  });
  alice.emit('webrtc:offer', { roomId: roomA, targetPeerId: bob.id, description: offer });
  await entered.promise;
  const disconnected = new Promise<void>(resolve => alice.once('disconnect', () => resolve()));
  await Promise.all([close(), disconnected]);
  resume.resolve();
  assert.equal(alice.connected, false);
});

for (const leaveEvent of ['webrtc:leave', 'room:leave'] as const) {
  test(`WebRTC cancela la cola al procesar ${leaveEvent} antes de resolver Firebase`, webRtcOptions, async t => {
    const { alice, bob, tokenChecks } = await mediaFixture(t);
    const entered = gate();
    const resume = gate();
    t.after(resume.resolve);
    tokenChecks.set('alice', async () => {
      tokenChecks.delete('alice');
      entered.resolve();
      await resume.promise;
      throw new Error('denegación tardía');
    });
    const signal = () => alice.timeout(1000).emitWithAck('webrtc:offer', {
      roomId: roomA, targetPeerId: bob.id, description: offer,
    });
    let relays = 0;
    let departures = 0;
    bob.on('webrtc:offer', () => relays++);
    bob.on('webrtc:participant-left', () => departures++);
    const blocked = signal();
    await entered.promise;
    const queued = Array.from({ length: 16 }, signal);
    const chat = () => alice.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' });
    assert.equal((await chat()).ok, true);
    const left = nextParticipantLeft(bob);
    assert.equal((await alice.timeout(1000).emitWithAck(leaveEvent, { roomId: roomA })).ok, true);
    assert.equal((await left).peerId, alice.id);
    for (const result of await Promise.all([blocked, ...queued])) {
      assert.equal(!result.ok && result.error.code, 'MEDIA_NOT_JOINED');
    }
    if (leaveEvent === 'room:leave') {
      const outside = await chat();
      assert.equal(!outside.ok && outside.error.code, 'NOT_JOINED');
      await joinStudy(alice);
    }
    await joinMedia(alice);
    resume.resolve();
    assert.equal((await chat()).ok, true);
    assert.equal((await joinMedia(bob)).participants.length, 2);
    assert.equal(departures, 1);
    assert.equal(relays, 0);
  });
}

test('WebRTC cancela un ingreso pendiente al salir de study y conserva el nuevo ingreso', webRtcOptions, async t => {
  const { connect, tokenChecks } = await setup(t);
  const alice = await connect('alice');
  await joinStudy(alice);
  const entered = gate();
  const resume = gate();
  t.after(resume.resolve);
  tokenChecks.set('alice', async () => {
    tokenChecks.delete('alice');
    entered.resolve();
    await resume.promise;
  });
  const oldJoin = alice.timeout(1000).emitWithAck('webrtc:join', { roomId: roomA });
  await entered.promise;
  assert.equal((await alice.timeout(1000).emitWithAck('room:leave', { roomId: roomA })).ok, true);
  const result = await oldJoin;
  assert.equal(!result.ok && result.error.code, 'NOT_JOINED');
  await joinStudy(alice);
  assert.equal((await joinMedia(alice)).participants.length, 1);
  resume.resolve();
  assert.equal((await joinMedia(alice)).participants.length, 1);
});

test('WebRTC descarta una denegación tardía de leave tras un reingreso', webRtcOptions, async t => {
  const { alice, bob, tokenChecks } = await mediaFixture(t);
  const entered = gate();
  const resume = gate();
  t.after(resume.resolve);
  tokenChecks.set('alice', async () => {
    tokenChecks.delete('alice');
    entered.resolve();
    await resume.promise;
    throw new Error('denegación tardía');
  });
  const left = nextParticipantLeft(bob);
  const pending = alice.timeout(1000).emitWithAck('webrtc:leave', { roomId: roomA });
  await entered.promise;
  assert.equal((await left).peerId, alice.id);
  assert.equal((await joinMedia(alice)).participants.length, 2);
  assert.equal((await pending).ok, true);
  resume.resolve();
  assert.equal((await joinMedia(bob)).participants.length, 2);
  assert.equal((await alice.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' })).ok, true);
});

test('WebRTC cancela una verificación del destinatario al sustituir su sesión', webRtcOptions, async t => {
  const { alice, bob, tokenChecks } = await mediaFixture(t);
  const entered = gate();
  const resume = gate();
  t.after(resume.resolve);
  tokenChecks.set('bob', async () => {
    tokenChecks.delete('bob');
    entered.resolve();
    await resume.promise;
    throw new Error('denegación tardía');
  });
  const pending = alice.timeout(1000).emitWithAck('webrtc:offer', {
    roomId: roomA, targetPeerId: bob.id, description: offer,
  });
  await entered.promise;
  assert.equal((await bob.timeout(1000).emitWithAck('webrtc:leave', { roomId: roomA })).ok, true);
  const result = await pending;
  assert.equal(!result.ok && result.error.code, 'INVALID_TARGET');
  await joinMedia(bob);
  resume.resolve();
  assert.equal((await joinMedia(alice)).participants.length, 2);
  assert.equal((await bob.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' })).ok, true);
});

test('WebRTC conserva los cupos de verificaciones subyacentes después de cancelar o vencer', { timeout: 8000 }, async t => {
  const resume = gate();
  t.after(resume.resolve);
  let identityChecks = 0;
  let membershipChecks = 0;
  const peer = () => ({
    data: {
      uid: 'alice',
      async revalidate() {
        identityChecks++;
        await resume.promise;
        return true;
      },
    },
  });
  const access = createMediaAccess({
    async canAccess() {
      membershipChecks++;
      return true;
    },
  });
  const socket = peer();
  const controller = new AbortController();
  const cancelled = access(socket, roomA, [controller.signal], () => true);
  controller.abort();
  assert.equal(await cancelled, 'unavailable');
  const timedOut = Array.from({ length: 3 }, () => access(socket, roomA, [], () => true));
  assert.deepEqual(await Promise.all(timedOut), Array(3).fill('unavailable'));
  assert.equal(await access(socket, roomA, [], () => true), 'unavailable');
  assert.equal(identityChecks, 4);
  const others = Array.from({ length: 60 }, () => access(peer(), roomA, [], () => true));
  assert.equal(await access(peer(), roomA, [], () => true), 'unavailable');
  assert.equal(identityChecks, 64);
  resume.resolve();
  assert.ok((await Promise.all(others)).every(result => result === 'allowed'));
  assert.equal(membershipChecks, 60);
  assert.equal(await access(socket, roomA, [], () => true), 'allowed');
  assert.equal(membershipChecks, 61);
});

test('WebRTC aplica una revocación solo a las membresías que seguían vigentes al verificar', webRtcOptions, async t => {
  const { alice, bob, documents, tokenChecks } = await mediaFixture(t);
  documents.get(`rooms/${roomB}`)!.participantUids = ['alice'];
  await joinStudy(alice, roomB);
  const entered = gate();
  const resume = gate();
  t.after(resume.resolve);
  tokenChecks.set('alice', async () => {
    tokenChecks.delete('alice');
    entered.resolve();
    await resume.promise;
    throw new Error('denegación tardía');
  });
  const left = nextParticipantLeft(bob);
  const pending = alice.timeout(1000).emitWithAck('webrtc:media-state', {
    roomId: roomA, cameraEnabled: true, micEnabled: true,
  });
  await entered.promise;
  assert.equal((await alice.timeout(1000).emitWithAck('room:leave', { roomId: roomB })).ok, true);
  await joinStudy(alice, roomB);
  resume.resolve();
  const result = await pending;
  assert.equal(!result.ok && result.error.code, 'FORBIDDEN');
  assert.equal((await left).peerId, alice.id);
  assert.equal((await alice.timeout(1000).emitWithAck('chat:send', {
    roomId: roomB, content: 'La nueva conexión a study sigue vigente',
  })).ok, true);
});

const issueTestIce = createIceConfig({
  stunUrls: ['stun:ice.example.test'],
  turn: { urls: ['turn:ice.example.test'], secret: 'solo-ficticio', ttlSeconds: 3600 },
}, () => 1_700_000_000_000);

test('ICE config autoriza desde study antes de media y usa el UID autenticado', webRtcOptions, async t => {
  const { connect } = await setup(t, false, false, issueTestIce);
  const alice = await connect('alice');
  await joinStudy(alice);
  const result = await alice.timeout(1000).emitWithAck('webrtc:ice-config', { roomId: roomA, uid: 'bob' });
  assert.deepEqual(result, { ok: true, data: issueTestIce(roomA, 'alice') });
  assert.ok(!JSON.stringify(result).includes('solo-ficticio'));
});

test('ICE config rechaza ID inválido y solicitudes sin study de miembros y ajenos', webRtcOptions, async t => {
  const { connect } = await setup(t, false, false, issueTestIce);
  for (const uid of ['alice', 'carol']) {
    const client = await connect(uid);
    const absent = await client.timeout(1000).emitWithAck('webrtc:ice-config', { roomId: roomA });
    assert.equal(!absent.ok && absent.error.code, 'NOT_JOINED');
    const invalid = await client.timeout(1000).emitWithAck('webrtc:ice-config', { roomId: '/users/alice' });
    assert.equal(!invalid.ok && invalid.error.code, 'INVALID_ROOM');
  }
});

for (const denial of ['membresía', 'token'] as const) {
  test(`ICE config deniega acceso tras perder ${denial}`, webRtcOptions, async t => {
    const { connect, documents, revoked } = await setup(t, false, false, issueTestIce);
    const bob = await connect('bob');
    await joinStudy(bob);
    if (denial === 'token') revoked.add('bob');
    else documents.get(`rooms/${roomA}`)!.participantUids = [];
    const result = await bob.timeout(1000).emitWithAck('webrtc:ice-config', { roomId: roomA });
    assert.equal(!result.ok && result.error.code, 'FORBIDDEN');
  });
}

test('ICE ausente emite error seguro y conserva chat y señalización anteriores', webRtcOptions, async t => {
  const { alice, bob } = await mediaFixture(t);
  const result = await alice.timeout(1000).emitWithAck('webrtc:ice-config', { roomId: roomA });
  assert.deepEqual(result, { ok: false, error: {
    code: 'ICE_NOT_CONFIGURED', message: 'El servicio no tiene servidores ICE configurados',
  } });
  const error = new Promise<Parameters<ServerEvents['webrtc:error']>[0]>(
    resolve => alice.once('webrtc:error', resolve),
  );
  alice.emit('webrtc:ice-config', { roomId: roomA });
  assert.equal((await error).code, 'ICE_NOT_CONFIGURED');
  assert.equal((await alice.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' })).ok, true);
  const received = new Promise(resolve => bob.once('webrtc:offer', resolve));
  assert.deepEqual(await alice.timeout(1000).emitWithAck('webrtc:offer', {
    roomId: roomA, targetPeerId: bob.id, description: offer,
  }), { ok: true, data: { roomId: roomA } });
  assert.deepEqual(await received, { roomId: roomA, fromPeerId: alice.id, fromUid: 'alice', description: offer });
});

test('ICE config limita ráfaga por socket', webRtcOptions, async t => {
  const { connect } = await setup(t, false, false, issueTestIce);
  const alice = await connect('alice');
  await joinStudy(alice);
  for (let i = 0; i < 4; i++) {
    assert.equal((await alice.timeout(1000).emitWithAck('webrtc:ice-config', { roomId: roomA })).ok, true);
  }
  const denied = await alice.timeout(1000).emitWithAck('webrtc:ice-config', { roomId: roomA });
  assert.equal(!denied.ok && denied.error.code, 'MEDIA_LIMIT');
});

for (const interruption of ['salida', 'desconexión'] as const) {
  test(`ICE config descarta una verificación pendiente tras ${interruption}`, webRtcOptions, async t => {
    let issued = 0;
    const { connect, tokenChecks } = await setup(t, false, false, (roomId, uid) => {
      issued++;
      return issueTestIce(roomId, uid);
    });
    const alice = await connect('alice');
    await joinStudy(alice);
    const entered = gate();
    const resume = gate();
    t.after(resume.resolve);
    tokenChecks.set('alice', async () => {
      tokenChecks.delete('alice');
      entered.resolve();
      await resume.promise;
    });
    const pending = alice.timeout(1500).emitWithAck('webrtc:ice-config', { roomId: roomA });
    await entered.promise;
    const second = await alice.timeout(1000).emitWithAck('webrtc:ice-config', { roomId: roomA });
    assert.equal(!second.ok && second.error.code, 'MEDIA_LIMIT');
    assert.equal((await alice.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' })).ok, true);
    if (interruption === 'salida') {
      assert.equal((await alice.timeout(1000).emitWithAck('room:leave', { roomId: roomA })).ok, true);
      const result = await pending;
      assert.equal(!result.ok && result.error.code, 'NOT_JOINED');
    } else {
      const rejected = assert.rejects(pending);
      alice.disconnect();
      await rejected;
      await connection(alice);
    }
    await joinStudy(alice);
    assert.equal((await alice.timeout(1000).emitWithAck('webrtc:ice-config', { roomId: roomA })).ok, true);
    resume.resolve();
    await joinStudy(alice);
    assert.equal(issued, 1);
  });
}

const cloudflareIceServers = [{
  urls: ['turn:turn.cloudflare.com:3478?transport=udp'],
  username: 'mock-cloudflare-user',
  credential: 'mock-cloudflare-credential',
}];

function mockCloudflare(request: typeof fetch) {
  return createCloudflareIceConfig({
    stunUrls: [],
    cloudflare: { keyId: 'mock-key', secret: 'mock-bearer-secret', ttlSeconds: 120 },
  }, { request, now: () => 1_700_000_000_000 });
}

test('Cloudflare exige room:join y autorización antes del POST', webRtcOptions, async t => {
  let calls = 0;
  const issuer = mockCloudflare(async () => {
    calls++;
    return Response.json({ iceServers: cloudflareIceServers });
  });
  const { connect, documents } = await setup(t, false, false, issuer);
  const bob = await connect('bob');
  const issue = () => bob.timeout(1000).emitWithAck('webrtc:ice-config', { roomId: roomA });
  const beforeJoin = await issue();
  assert.equal(!beforeJoin.ok && beforeJoin.error.code, 'NOT_JOINED');
  await joinStudy(bob);
  documents.get(`rooms/${roomA}`)!.participantUids = [];
  const denied = await issue();
  assert.equal(!denied.ok && denied.error.code, 'FORBIDDEN');
  assert.equal(calls, 0);
});

test('Cloudflare conserva el ack ICE y permite chat mientras el POST está pendiente', webRtcOptions, async t => {
  const entered = gate();
  const resume = gate();
  t.after(resume.resolve);
  const { connect } = await setup(t, false, false, mockCloudflare(async () => {
    entered.resolve();
    await resume.promise;
    return Response.json({ iceServers: cloudflareIceServers });
  }));
  const alice = await connect('alice');
  await joinStudy(alice);
  const issue = () => alice.timeout(1500).emitWithAck('webrtc:ice-config', { roomId: roomA });
  const pending = issue();
  await entered.promise;
  const concurrent = await issue();
  assert.equal(!concurrent.ok && concurrent.error.code, 'MEDIA_LIMIT');
  assert.equal((await alice.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' })).ok, true);
  resume.resolve();
  assert.deepEqual(await pending, { ok: true, data: {
    roomId: roomA, iceServers: cloudflareIceServers, expiresAt: 1_700_000_120,
  } });
});

test('Cloudflare comunica errores del proveedor sin exponer el secreto', webRtcOptions, async t => {
  const { connect } = await setup(t, false, false, mockCloudflare(async () =>
    new Response('mock-bearer-secret', { status: 401 }),
  ));
  const alice = await connect('alice');
  await joinStudy(alice);
  const result = await alice.timeout(1000).emitWithAck('webrtc:ice-config', { roomId: roomA });
  assert.equal(!result.ok && result.error.code, 'INTERNAL_ERROR');
  assert.ok(!JSON.stringify(result).includes('mock-bearer-secret'));
});

for (const interruption of ['membresía', 'revocación', 'desconexión', 'salida y reingreso'] as const) {
  test(`Cloudflare descarta credenciales pendientes tras ${interruption}`, webRtcOptions, async t => {
    const entered = gate();
    const resume = gate();
    t.after(resume.resolve);
    let providerSignal: AbortSignal | null | undefined;
    let calls = 0;
    const issuer = mockCloudflare(async (_url, options) => {
      if (++calls === 1) {
        providerSignal = options?.signal;
        entered.resolve();
        await resume.promise;
      }
      return Response.json({ iceServers: cloudflareIceServers });
    });
    const { connect, documents, revoked } = await setup(t, false, false, issuer);
    const bob = await connect('bob');
    await joinStudy(bob);
    const issue = () => bob.timeout(1500).emitWithAck('webrtc:ice-config', { roomId: roomA });
    const pending = issue();
    await entered.promise;
    if (interruption === 'desconexión') {
      const rejected = assert.rejects(pending);
      const aborted = new Promise<void>(resolve => providerSignal?.addEventListener('abort', () => resolve(), { once: true }));
      bob.disconnect();
      await Promise.all([rejected, aborted]);
    } else if (interruption === 'salida y reingreso') {
      assert.equal((await bob.timeout(1000).emitWithAck('room:leave', { roomId: roomA })).ok, true);
      await joinStudy(bob);
      assert.equal(providerSignal?.aborted, true);
      const result = await pending;
      assert.equal(!result.ok && result.error.code, 'NOT_JOINED');
      assert.equal((await issue()).ok, true);
    } else {
      if (interruption === 'revocación') revoked.add('bob');
      else documents.get(`rooms/${roomA}`)!.participantUids = [];
      resume.resolve();
      const result = await pending;
      assert.equal(!result.ok && result.error.code, 'FORBIDDEN');
    }
    resume.resolve();
  });
}

type ScreenState = Parameters<ServerEvents['webrtc:screen-share:state']>[0];

function nextScreenState(socket: Client) {
  return new Promise<ScreenState>(resolve => socket.once('webrtc:screen-share:state', resolve));
}

function nextMediaList(socket: Client) {
  return new Promise<Parameters<ServerEvents['webrtc:participants']>[0]>(
    resolve => socket.once('webrtc:participants', resolve),
  );
}

function startScreen(socket: Client, roomId = roomA) {
  return socket.timeout(2000).emitWithAck('webrtc:screen-share:start', { roomId });
}

function stopScreen(socket: Client, shareId: string, roomId = roomA) {
  return socket.timeout(2000).emitWithAck('webrtc:screen-share:stop', { roomId, shareId });
}

async function startPresentation(socket: Client, roomId = roomA) {
  const result = await startScreen(socket, roomId);
  assert.equal(result.ok, true);
  assert.equal(result.data.roomId, roomId);
  assert.ok(result.data.presentation);
  return result.data.presentation;
}

test('US14-BE-01 a 06, 10, 21 y 24: ciclo de presentación y admisión tardía', webRtcOptions, async t => {
  const { alice, bob, connect } = await mediaFixture(t);
  assert.equal((await joinMedia(alice)).presentation, null);

  const aliceActive = nextScreenState(alice);
  const bobActive = nextScreenState(bob);
  const start = await alice.timeout(1000).emitWithAck('webrtc:screen-share:start', {
    roomId: roomA, peerId: bob.id, uid: 'bob', shareId: randomUUID(),
  });
  assert.equal(start.ok, true);
  const presentation = start.data.presentation;
  assert.ok(presentation);
  assert.match(presentation.shareId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.deepEqual(presentation, { shareId: presentation.shareId, peerId: alice.id, uid: 'alice' });
  assert.deepEqual(start.data, { roomId: roomA, presentation });
  assert.deepEqual(await aliceActive, start.data);
  assert.deepEqual(await bobActive, start.data);

  const busy = await startScreen(bob);
  assert.equal(!busy.ok && busy.error.code, 'SCREEN_SHARE_BUSY');
  const forbidden = await bob.timeout(1000).emitWithAck('webrtc:screen-share:stop', {
    roomId: roomA, shareId: presentation.shareId, peerId: alice.id, uid: 'alice',
  });
  assert.equal(!forbidden.ok && forbidden.error.code, 'FORBIDDEN');
  assert.deepEqual((await joinMedia(bob)).presentation, presentation);

  const late = await connect('bob');
  await joinStudy(late);
  const list = nextMediaList(late);
  const joined = await joinMedia(late);
  assert.equal(joined.peerId, late.id);
  assert.notEqual(late.id, bob.id);
  assert.equal(joined.participants.length, 3);
  assert.deepEqual(joined.presentation, presentation);
  assert.deepEqual(await list, { roomId: roomA, participants: joined.participants, presentation });

  const cleared = { roomId: roomA, presentation: null };
  const stopEvents = [alice, bob, late].map(nextScreenState);
  assert.deepEqual(await stopScreen(alice, presentation.shareId), { ok: true, data: cleared });
  assert.deepEqual(await Promise.all(stopEvents), [cleared, cleared, cleared]);

  const activeAgain = nextScreenState(alice);
  const next = await startPresentation(bob);
  assert.equal(next.peerId, bob.id);
  assert.notEqual(next.shareId, presentation.shareId);
  assert.deepEqual(await activeAgain, { roomId: roomA, presentation: next });
});

test('US14-BE-07 a 09 y 20: adquisición concurrente, duplicados y stop anterior', webRtcOptions, async t => {
  const { alice, bob } = await mediaFixture(t);
  const sockets = [alice, bob];
  const states = sockets.map(socket => {
    const received: ScreenState[] = [];
    socket.on('webrtc:screen-share:state', event => received.push(event));
    return received;
  });

  const results = await Promise.all(sockets.map(socket => startScreen(socket)));
  const winners = sockets.filter((_, index) => results[index].ok);
  assert.equal(winners.length, 1);
  const winner = winners[0];
  const loser = results[sockets.findIndex(socket => socket !== winner)];
  assert.equal(!loser.ok && loser.error.code, 'SCREEN_SHARE_BUSY');

  const repeated = await startPresentation(winner);
  const original = results.find(result => result.ok);
  assert.deepEqual(repeated, original?.data.presentation);
  assert.equal(repeated.peerId, winner.id);
  const stopped = { ok: true, data: { roomId: roomA, presentation: null } };
  assert.deepEqual(await stopScreen(winner, repeated.shareId), stopped);
  assert.deepEqual(await stopScreen(winner, repeated.shareId), stopped);

  const next = await startPresentation(winner);
  assert.notEqual(next.shareId, repeated.shareId);
  assert.deepEqual(await stopScreen(winner, repeated.shareId),
    { ok: true, data: { roomId: roomA, presentation: next } });
  // El ACK de cada receptor queda detrás de las difusiones previas en su conexión.
  for (const [index, socket] of sockets.entries()) {
    assert.deepEqual((await joinMedia(socket)).presentation, next);
    assert.deepEqual(states[index], [repeated, null, next].map(presentation => ({ roomId: roomA, presentation })));
  }
});

test('US14-BE-11 a 13 y 26: validación, errores sin callback y aislamiento', webRtcOptions, async t => {
  const { alice, bob, connect } = await mediaFixture(t);
  const studyOnly = await connect('bob');
  const other = await connect('carol');
  await joinStudy(studyOnly);
  await joinStudy(other, roomB);
  await joinMedia(other, roomB);

  const unexpected: ScreenState[] = [];
  for (const socket of [studyOnly, other]) {
    socket.on('webrtc:screen-share:state', state => unexpected.push(state));
  }
  const denied = await startScreen(studyOnly);
  assert.equal(!denied.ok && denied.error.code, 'MEDIA_NOT_JOINED');
  const badStart = await startScreen(alice, '../rooms');
  assert.equal(!badStart.ok && badStart.error.code, 'INVALID_ROOM');
  const badStop = await stopScreen(alice, randomUUID(), '../rooms');
  assert.equal(!badStop.ok && badStop.error.code, 'INVALID_ROOM');

  const event = nextScreenState(bob);
  const active = await startPresentation(alice);
  assert.deepEqual(await event, { roomId: roomA, presentation: active });

  for (const shareId of [undefined, 3, 'invalid', active.shareId + '\n']) {
    const result = await alice.timeout(1000).emitWithAck('webrtc:screen-share:stop', { roomId: roomA, shareId });
    assert.equal(!result.ok && result.error.code, 'INVALID_SCREEN_SHARE');
  }
  const error = new Promise<Parameters<ServerEvents['webrtc:error']>[0]>(
    resolve => alice.once('webrtc:error', resolve),
  );
  alice.emit('webrtc:screen-share:stop', { roomId: roomA, shareId: 'invalid' });
  assert.equal((await error).code, 'INVALID_SCREEN_SHARE');
  assert.deepEqual((await joinMedia(bob)).presentation, active);

  const otherActive = await startPresentation(other, roomB);
  assert.equal(otherActive.peerId, other.id);
  assert.deepEqual(await stopScreen(alice, active.shareId), { ok: true, data: { roomId: roomA, presentation: null } });
  assert.deepEqual((await joinMedia(other, roomB)).presentation, otherActive);
  await joinStudy(studyOnly);
  assert.deepEqual(unexpected, [{ roomId: roomB, presentation: otherActive }]);
});

for (const [id, exit] of [
  ['14', 'disconnect'], ['15', 'webrtc:leave'], ['16', 'room:leave'],
] as const) {
  test(`US14-BE-${id}: libera al presentador mediante ${exit}`, webRtcOptions, async t => {
    const { alice, bob } = await mediaFixture(t);
    const started = nextScreenState(bob);
    const active = await startPresentation(alice);
    assert.deepEqual(await started, { roomId: roomA, presentation: active });
    const cleared = nextScreenState(bob);
    const list = nextMediaList(bob);
    if (exit === 'disconnect') alice.disconnect();
    else assert.deepEqual(await alice.timeout(1000).emitWithAck(exit, { roomId: roomA }),
      { ok: true, data: { roomId: roomA } });

    assert.deepEqual(await cleared, { roomId: roomA, presentation: null });
    const snapshot = await list;
    assert.equal(snapshot.presentation, null);
    assert.deepEqual(snapshot.participants.map(peer => peer.peerId), [bob.id]);
    if (exit === 'webrtc:leave') {
      assert.equal((await alice.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' })).ok, true);
    }
    assert.notEqual((await startPresentation(bob)).shareId, active.shareId);
  });
}

for (const cause of ['membresía', 'token', 'perfil', 'borrado', 'observador'] as const) {
  test(`US14-BE-17: libera la presentación tras pérdida de ${cause}`, webRtcOptions, async t => {
    const { alice, bob, documents, revoked, publishRoom, observerErrors, listeners } = await mediaFixture(t, true);
    const path = `rooms/${roomA}`;
    const original = documents.get(path)!;
    await startPresentation(bob);
    const left = new Promise<void>(resolve => {
      const ownDeparture: ServerEvents['webrtc:participant-left'] = ({ peerId }) => {
        if (peerId !== bob.id) return;
        bob.off('webrtc:participant-left', ownDeparture);
        resolve();
      };
      bob.on('webrtc:participant-left', ownDeparture);
    });
    const states: ScreenState[] = [];
    alice.on('webrtc:screen-share:state', state => states.push(state));
    const removesEveryone = cause === 'borrado' || cause === 'observador';
    const list = removesEveryone ? undefined : nextMediaList(alice);

    if (cause === 'membresía') {
      documents.set(path, { ...original, participantUids: [] });
      publishRoom(roomA);
    } else if (cause === 'token' || cause === 'perfil') {
      if (cause === 'token') revoked.add('bob');
      else documents.delete('users/bob');
      const denied = await startScreen(bob);
      assert.equal(!denied.ok && denied.error.code, 'FORBIDDEN');
    } else if (cause === 'borrado') {
      documents.delete(path);
      publishRoom(roomA);
    } else {
      observerErrors.get(path)!(new Error('detalle simulado'));
    }

    await left;
    if (list) {
      assert.equal((await list).presentation, null);
      assert.deepEqual(states, [{ roomId: roomA, presentation: null }]);
    } else {
      assert.equal(listeners.has(path), false);
      documents.set(path, original);
      await joinStudy(alice);
    }
    assert.equal((await joinMedia(alice)).presentation, null);
    assert.equal((await startPresentation(alice)).peerId, alice.id);
  });
}

test('US14-BE-18: la salida de otro participante conserva la presentación', webRtcOptions, async t => {
  const { alice, bob } = await mediaFixture(t);
  const presentation = await startPresentation(alice);
  const unexpected: ScreenState[] = [];
  alice.on('webrtc:screen-share:state', state => unexpected.push(state));
  const list = nextMediaList(alice);
  assert.equal((await bob.timeout(1000).emitWithAck('webrtc:leave', { roomId: roomA })).ok, true);
  assert.deepEqual((await list).presentation, presentation);
  assert.deepEqual((await joinMedia(alice)).presentation, presentation);
  assert.deepEqual(unexpected, []);
});

for (const exit of ['reingreso', 'desconexión'] as const) {
  test(`US14-BE-19: descarta un inicio pendiente tras ${exit}`, webRtcOptions, async t => {
    const { alice, bob, tokenChecks } = await mediaFixture(t);
    const entered = gate();
    const resume = gate();
    const completed = gate();
    t.after(resume.resolve);
    tokenChecks.set('alice', async () => {
      tokenChecks.delete('alice');
      entered.resolve();
      await resume.promise;
      completed.resolve();
    });

    const oldId = alice.id;
    const states: ScreenState[] = [];
    bob.on('webrtc:screen-share:state', state => states.push(state));

    const pending = exit === 'reingreso' ? startScreen(alice) : undefined;
    if (!pending) alice.emit('webrtc:screen-share:start', { roomId: roomA });
    await entered.promise;
    const left = nextParticipantLeft(bob);
    if (exit === 'reingreso') {
      assert.equal((await alice.timeout(1000).emitWithAck('webrtc:leave', { roomId: roomA })).ok, true);
      const stale = await pending;
      assert.equal(stale && !stale.ok && stale.error.code, 'MEDIA_NOT_JOINED');
    } else {
      alice.disconnect();
    }
    assert.equal((await left).peerId, oldId);
    if (exit === 'desconexión') {
      await connection(alice);
      await joinStudy(alice);
    }
    const rejoined = await joinMedia(alice);
    if (exit === 'reingreso') assert.equal(rejoined.peerId, oldId);
    else assert.notEqual(rejoined.peerId, oldId);
    assert.equal(rejoined.presentation, null);

    const current = await startPresentation(alice);
    resume.resolve();
    await completed.promise;
    assert.deepEqual((await joinMedia(bob)).presentation, current);
    assert.deepEqual(states, [{ roomId: roomA, presentation: current }]);
  });
}

test('US14-BE-22 y 23: cuatro clientes alternan presentación y medios con señalización y chat', webRtcOptions, async t => {
  const { alice, bob, connect } = await mediaFixture(t);
  const peers = [alice, bob, await connect('alice'), await connect('bob')];
  for (const peer of peers.slice(2)) {
    await joinStudy(peer);
    await joinMedia(peer);
  }

  const mediaStates = peers.map((peer, index) => ({
    peerId: peer.id,
    uid: index % 2 === 0 ? 'alice' : 'bob',
    cameraEnabled: index % 2 === 0,
    micEnabled: index >= 2,
  }));
  const histories = peers.map(peer => {
    const states: ScreenState[] = [];
    peer.on('webrtc:screen-share:state', state => states.push(state));
    return states;
  });
  const expected: ScreenState[] = [];
  for (const [index, presenter] of peers.entries()) {
    const sender = peers[(index + 1) % peers.length];
    const presentation = await startPresentation(presenter);
    expected.push({ roomId: roomA, presentation });
    const observed = nextMediaState(sender);
    const { cameraEnabled, micEnabled } = mediaStates[index];
    assert.deepEqual(await presenter.timeout(1000).emitWithAck('webrtc:media-state', {
      roomId: roomA, cameraEnabled, micEnabled,
    }), { ok: true, data: { roomId: roomA } });
    assert.deepEqual(await observed, { roomId: roomA, ...mediaStates[index] });
    assert.deepEqual((await joinMedia(sender)).presentation, presentation);

    const relayed = new Promise<Parameters<ServerEvents['webrtc:offer']>[0]>(
      resolve => presenter.once('webrtc:offer', resolve),
    );
    assert.deepEqual(await sender.timeout(1000).emitWithAck('webrtc:offer', {
      roomId: roomA, targetPeerId: presenter.id, description: offer,
    }), { ok: true, data: { roomId: roomA } });
    assert.deepEqual(await relayed, {
      roomId: roomA, fromPeerId: sender.id, fromUid: mediaStates[(index + 1) % peers.length].uid,
      description: offer,
    });

    const message = new Promise<Message>(resolve => sender.once('chat:message', resolve));
    const chat = await presenter.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' });
    assert.equal(chat.ok, true);
    assert.deepEqual(await message, chat.data);
    const cleared = { roomId: roomA, presentation: null };
    assert.deepEqual(await stopScreen(presenter, presentation.shareId), { ok: true, data: cleared });
    expected.push(cleared);
  }

  for (const [index, peer] of peers.entries()) {
    const snapshot = await joinMedia(peer);
    assert.equal(snapshot.presentation, null);
    assert.deepEqual(snapshot.participants, mediaStates);
    assert.deepEqual(histories[index], expected);
  }
});

test('US14-BE-25: cierre con una presentación activa libera conexiones y observadores', webRtcOptions, async t => {
  const { alice, bob, close, listeners, observerErrors, url } = await mediaFixture(t, true);
  const started = nextScreenState(bob);
  const active = await startPresentation(alice);
  assert.deepEqual(await started, { roomId: roomA, presentation: active });
  const disconnected = [alice, bob].map(peer => new Promise<void>(
    resolve => peer.once('disconnect', () => resolve()),
  ));
  await Promise.all([close(), close(), ...disconnected]);
  assert.equal(listeners.size, 0);
  assert.equal(observerErrors.size, 0);
  await assert.rejects(fetch(`${url}/health`));
});

test('US14-BE-15 y 19: salir libera la presentación con la cola multimedia saturada', webRtcOptions, async t => {
  const { alice, bob, tokenChecks } = await mediaFixture(t);
  const started = nextScreenState(bob);
  const active = await startPresentation(alice);
  assert.deepEqual(await started, { roomId: roomA, presentation: active });

  const resume = gate();
  t.after(resume.resolve);
  tokenChecks.set('alice', () => {
    tokenChecks.delete('alice');
    return resume.promise;
  });
  const queued = Array.from({ length: 129 }, () => startScreen(alice));
  const saturated = await queued[128];
  assert.equal(!saturated.ok && saturated.error.code, 'MEDIA_LIMIT');

  const cleared = nextScreenState(bob);
  assert.equal((await alice.timeout(1000).emitWithAck('webrtc:leave', { roomId: roomA })).ok, true);
  assert.deepEqual(await cleared, { roomId: roomA, presentation: null });
  const cancelled = await Promise.all(queued.slice(0, 128));
  assert.ok(cancelled.every(result => !result.ok && result.error.code === 'MEDIA_NOT_JOINED'));
  assert.equal((await alice.timeout(1000).emitWithAck('chat:send', { roomId: roomA, content: 'Hola' })).ok, true);
  resume.resolve();
});
