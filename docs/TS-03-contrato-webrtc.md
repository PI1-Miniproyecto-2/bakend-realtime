# TS-03 · Contrato WebRTC

AulaPro usa una malla WebRTC. Socket.IO autentica con Firebase, comprueba el perfil y la membresía vigente y reenvía la señalización. El navegador gestiona un `RTCPeerConnection` por cada otro participante. La presencia y el chat se mantienen en `study:<roomId>` y la videollamada usa `media:<roomId>`. El backend mantiene en memoria el listado y los estados multimedia. SDP, candidatos ICE y pistas multimedia quedan fuera de Firestore.

## Identidad y formatos

`roomId` es una cadena de exactamente 20 letras ASCII o dígitos. `uid` procede del token Firebase verificado y `peerId` es el ID asignado por Socket.IO a la conexión. Dos pestañas con el mismo UID tienen distintos `peerId`. Los indicadores iniciales son `false`.

Los nombres de los eventos están acordados. Los formatos complementarios de esta sección y las tablas (participantes, notificaciones, datos del ack y campos de origen) son los formatos implementados y quedan pendientes de comunicar a frontend.

```ts
type Room = { roomId: string }
type Participant = {
  peerId: string
  uid: string
  cameraEnabled: boolean
  micEnabled: boolean
}
type Presentation = { shareId: string; peerId: string; uid: string }
type PresentationState = Room & { presentation: Presentation | null }
type Participants = PresentationState & { participants: Participant[] }
type Joined = Participants & { peerId: string }
type ParticipantEvent = Room & Participant
type Target = Room & { targetPeerId: string }
type Source = Room & { fromPeerId: string; fromUid: string }
type Description<T extends 'offer' | 'answer'> = { type: T; sdp: string }
type Ice = null | {
  candidate: string
  sdpMid?: string | null
  sdpMLineIndex?: number | null
  usernameFragment?: string | null
}
type IceConfig = Room & {
  iceServers: Array<{ urls: string[]; username?: string; credential?: string }>
  expiresAt: number | null
}
type ErrorBody = { code: string; message: string }
type Ack<T> = { ok: true; data: T } | { ok: false; error: ErrorBody }
```

## Cliente → servidor

| Evento | Payload | `data` en el ack exitoso |
| --- | --- | --- |
| `webrtc:ice-config` | `Room` | `IceConfig`, disponible desde study antes de entrar a media. |
| `webrtc:join` | `Room` | `Joined`, incluido el propio participante en el listado. |
| `webrtc:leave` | `Room` | `Room` |
| `webrtc:offer` | `Target & { description: Description<'offer'> }` | `Room` |
| `webrtc:answer` | `Target & { description: Description<'answer'> }` | `Room` |
| `webrtc:ice-candidate` | `Target & { candidate: Ice }` | `Room` |
| `webrtc:media-state` | `Room & { cameraEnabled: boolean; micEnabled: boolean }` | `Room` |
| `webrtc:screen-share:start` | `Room` | `PresentationState` |
| `webrtc:screen-share:stop` | `Room & { shareId: string }` | `PresentationState` |

Un ack exitoso de SDP o ICE indica que el servidor validó la operación y emitió la señal hacia el socket destinatario. No garantiza su recepción, procesamiento ni el establecimiento exitoso de una conexión WebRTC.

### Obtener servidores ICE

Envía `webrtc:ice-config` con `{"roomId":"Abcdefghij0123456789"}` después del ack de `room:join`. El servidor verifica token, perfil y acceso a la sala, y comprueba que la conexión siga en la misma membresía de study. La configuración se devuelve únicamente mediante ack al solicitante. Si se omite el callback, los errores se emiten por `webrtc:error`.

```json
{"ok":true,"data":{"roomId":"Abcdefghij0123456789","iceServers":[{"urls":["stun:ice.example.test:3478"]}],"expiresAt":null}}
```

Cuando hay TURN, su elemento contiene `urls`, `username` y `credential`. `expiresAt` contiene la expiración Unix en segundos. Cuando hay STUN y TURN se devuelven en elementos separados. `username` y `credential` solo aparecen en el elemento TURN.

Con Cloudflare, `expiresAt` se calcula desde el inicio del POST más el TTL solicitado. El servidor vuelve a comprobar el token, el perfil y la membresía tras obtener las credenciales, y confirma que sigue vigente la misma entrada a study antes de responder. La salida o desconexión cancela la entrega pendiente. Una credencial ya entregada puede seguir vigente hasta su expiración. [Configuración de Cloudflare TURN](TS-03-cloudflare-configuracion.md)

La solicitud tiene una ráfaga de cuatro por socket, recupera un cupo cada diez segundos y admite una solicitud activa por socket. Ante exceso devuelve `MEDIA_LIMIT`. La verificación comparte los cupos subyacentes del servicio multimedia y tiene un plazo de cinco segundos. La solicitud se procesa fuera de las colas de chat y señalización. Cloudflare tiene un plazo HTTP adicional de cinco segundos y admite hasta 16 operaciones HTTP activas por instancia. El cupo se conserva hasta que termine la operación, aunque se haya cancelado la entrega.

## Servidor → cliente

| Evento | Payload | Destinatarios |
| --- | --- | --- |
| `webrtc:participants` | `Participants` | Conexiones en media, después de un ingreso nuevo o una salida. |
| `webrtc:participant-joined` | `ParticipantEvent` | Conexiones que ya estaban en media. |
| `webrtc:participant-left` | `ParticipantEvent` | Conexiones restantes y la conexión saliente mientras pueda recibir eventos. Incluye sus últimos estados. |
| `webrtc:offer` | `Source & { description: Description<'offer'> }` | Únicamente `targetPeerId`. |
| `webrtc:answer` | `Source & { description: Description<'answer'> }` | Únicamente `targetPeerId`. |
| `webrtc:ice-candidate` | `Source & { candidate: Ice }` | Únicamente `targetPeerId`. |
| `webrtc:media-state` | `ParticipantEvent` | Conexiones en media, incluida la emisora. |
| `webrtc:screen-share:state` | `PresentationState` | Conexiones en media de la sala, incluida la emisora mientras pertenezca al canal. |
| `webrtc:error` | `ErrorBody` | Conexión solicitante cuando se omitió el callback. |

Ejemplo de salida SDP y ack del emisor:

```json
{"roomId":"Abcdefghij0123456789","fromPeerId":"peer-a","fromUid":"uidA","description":{"type":"offer","sdp":"v=0\r\n"}}
```

```json
{"ok":true,"data":{"roomId":"Abcdefghij0123456789"}}
```

Ejemplo de ICE enviado al servidor y error con callback:

```json
{"roomId":"Abcdefghij0123456789","targetPeerId":"peer-b","candidate":{"candidate":"candidate:1 1 UDP 2122260223 192.0.2.1 5000 typ host","sdpMid":"0","sdpMLineIndex":0,"usernameFragment":null}}
```

```json
{"ok":false,"error":{"code":"INVALID_TARGET","message":"El participante destinatario no está disponible"}}
```

## Validación y errores

| Código | Condición |
| --- | --- |
| `INVALID_ROOM` | ID de sala inválido. |
| `FORBIDDEN` | Identidad, perfil o acceso vigente de la conexión solicitante denegado. |
| `NOT_JOINED` | El ingreso multimedia y la consulta ICE requieren una membresía vigente en study. |
| `MEDIA_NOT_JOINED` | No hay una sesión multimedia vigente para el remitente de la señal o del estado. |
| `INVALID_TARGET` | ID inválido, propio, inexistente, de otra sala, desconectado, sin autorización o con sesión sustituida. |
| `INVALID_SDP` | Tipo distinto del evento, SDP vacío o cadena JSON codificada superior a 28 KiB. |
| `ICE_NOT_CONFIGURED` | El servidor no tiene URLs STUN ni TURN configuradas. |
| `INVALID_ICE` | Forma o campos de ICE inválidos. |
| `INVALID_MEDIA_STATE` | Cámara o micrófono con un valor distinto de un booleano. |
| `INVALID_SCREEN_SHARE` | Falta el `shareId` en el stop o su formato no corresponde a un UUID v4. |
| `SCREEN_SHARE_BUSY` | Otra sesión ya presenta en la sala. |
| `MEDIA_LIMIT` | Se agotó la capacidad de ráfaga, frecuencia o cola de esa conexión. |
| `INTERNAL_ERROR` | Fallo inesperado, verificación del remitente sin cupo o vencida, o error, saturación o timeout del proveedor TURN. |

Un candidato ICE ordinario empieza con `candidate:`, ocupa hasta 4096 bytes y requiere `sdpMid` no vacío o `sdpMLineIndex` entre 0 y 65535. Los campos de texto opcionales admiten hasta 256 unidades UTF-16. `null` y un objeto con `candidate: ""` representan el fin de candidatos. Los campos opcionales que se omiten conservan esa forma en el reenvío.

Las señales dirigidas exigen que ambos sockets pertenezcan a study y media en la misma sala. El servidor revalida identidad y acceso de ambos y comprueba tras esas operaciones que siguen en las mismas sesiones. Los campos de identidad que envía el cliente se descartan. El límite global de transporte es 32 KiB. Cada socket dispone de una ráfaga de 256 operaciones, repuesta a 128 operaciones por segundo, y de 128 operaciones multimedia pendientes. La cola multimedia conserva el orden por socket para SDP, ICE, ingresos y estados. Las operaciones de chat y sala tienen una cola independiente. `webrtc:leave` retira el participante inmediatamente y queda fuera de la cola y del límite de frecuencia multimedia. Su ack puede esperar la revalidación de acceso residual a study hasta cinco segundos. El cupo de verificaciones multimedia subyacentes es de cuatro por conexión y 64 por instancia. Si se agota, las señales dejan de procesarse hasta que exista capacidad. Los errores exponen códigos y mensajes en español.

## Ciclo de vida e integración

1. Conectar con `auth: { token: firebaseIdToken }`, esperar el ack de `room:join`, solicitar `webrtc:ice-config`, registrar los receptores WebRTC y esperar el ack de `webrtc:join` antes de enviar señales o estados. Crear las conexiones por `peerId` y tratar los listados como fotografías completas. Repetir un ingreso devuelve la fotografía actual y conserva el estado de esa sesión.
2. Usar el patrón de negociación perfecta para ofertas simultáneas. Ambos peers pueden iniciar negociación. Asignar el rol cortés de manera determinista por par, por ejemplo al de mayor `peerId` en orden lexicográfico. El peer cortés admite la oferta en colisión con rollback cuando corresponda y el otro ignora la oferta y sus candidatos asociados. Serializar el manejo de SDP e ICE dentro de cada conexión del navegador.
3. Encolar candidatos remotos por peer y generación ICE hasta aplicar la descripción remota correspondiente. Después, aplicar los candidatos y el marcador de fin en orden. Descartar los candidatos de ofertas ignoradas o generaciones sustituidas. Compartir un `uid` no permite reutilizar conexiones ni candidatos entre pestañas.
4. Ante `webrtc:participant-left`, cerrar la conexión de ese peer y descartar sus candidatos pendientes. Si el `peerId` saliente es el propio, cerrar todas las conexiones de esa sala y detener las pistas locales que ya no se usen. Hacer la misma limpieza local ante `room:deleted`, pérdida de acceso o desconexión. `webrtc:leave` permite seguir usando el chat si el acceso sigue vigente. Cualquier salida de study retira también la sesión de media. Esto incluye expulsiones observadas, eliminación de sala y fallos del observador.
5. Tras una reconexión obtener un token vigente, repetir `room:join`, solicitar configuración ICE, repetir `webrtc:join` y reconstruir las conexiones con los nuevos IDs y anunciar otra vez los estados locales. Si se sale y reingresa en el mismo socket, esperar los acknowledgements y descartar la señalización guardada de la sesión anterior. El servidor invalida las operaciones pendientes asociadas a la instancia anterior del participante, incluidos ingresos aún sin confirmar. Una denegación tardía carece de efecto sobre una sesión que sustituyó a la verificada.

## Límites de esta fase

El servicio utiliza el adaptador en memoria de una sola instancia. La malla exige una conexión y capacidad de subida por cada otro participante. La revocación de token o perfil se detecta al revalidar operaciones, incluidas señales dirigidas a un peer. Los cambios de sala y membresía se observan en Firestore. Los resultados de una lectura de permisos reflejan el instante de esa lectura. Una salida, desconexión o timeout libera la espera de la verificación multimedia. Una llamada al SDK ya iniciada puede seguir activa y conserva su cupo hasta que termine. El servidor ignora su resultado si la sesión cambió y evita iniciar la siguiente lectura si la comprobación ya fue cancelada. Si Firebase sigue sin responder, puede agotarse temporalmente la capacidad multimedia. Chat y sala mantienen sus propias comprobaciones de acceso.

Las pruebas cubren señalización y configuración ICE con sockets locales y Firebase simulado. La asignación real en TURN y la transmisión de audio y video entre redes quedan pendientes. Consulta la [guía ICE y Docker](TS-03-configuracion-ice-docker.md).

## US-13 · Controles de micrófono y cámara

Después de recibir el ACK de `room:join` y de `webrtc:join`, el cliente puede emitir `webrtc:media-state` con `{roomId, cameraEnabled, micEnabled}`. Ambos estados son booleanos obligatorios y cada envío representa el estado completo. El servidor toma `uid` y `peerId` del socket autenticado e ignora los campos extra de identidad.

El ACK exitoso es `{ok: true, data: {roomId}}`. En caso de error devuelve `{ok: false, error: {code, message}}`. Si el cliente omite el callback, recibe el mismo cuerpo de error en `webrtc:error`.

| Código | Cuándo se devuelve |
| --- | --- |
| `INVALID_ROOM` | El identificador de sala no tiene el formato admitido. |
| `INVALID_MEDIA_STATE` | Falta uno de los estados o su valor no es booleano. |
| `MEDIA_NOT_JOINED` | La sesión multimedia no existe o dejó de ser la misma durante la operación. |
| `FORBIDDEN` | Falló la revalidación de identidad o de acceso a la sala. |
| `MEDIA_LIMIT` | Se alcanzó el límite de operaciones multimedia por socket. |
| `INTERNAL_ERROR` | Fallo inesperado o comprobación de acceso indisponible. |

Cada nueva sesión comienza con `cameraEnabled: false` y `micEnabled: false`. Tras aceptar un cambio, el servidor difunde `{roomId, peerId, uid, cameraEnabled, micEnabled}` en `webrtc:media-state` a todas las conexiones multimedia de esa sala, incluido el emisor. La cola multimedia conserva el orden de los cambios recibidos de un mismo socket. Los sockets conectados solo a estudio y los peers de otras salas quedan fuera de la difusión. Dos pestañas del mismo UID mantienen estados separados por `peerId`.

Al ingresar tarde, usar `participants` del ACK de `webrtc:join` o de `webrtc:participants` para inicializar el listado con los estados actuales. Registrar los receptores antes del ingreso, sustituir el listado completo por sala en cada fotografía y aplicar cada cambio posterior al peer correspondiente. Eliminar al peer cuando llegue `webrtc:participant-left`. Repetir `webrtc:join` en la misma sesión devuelve el estado actual.

Tras reconectar con un token válido, repetir `room:join`, obtener la configuración ICE según el flujo anterior y repetir `webrtc:join`. Reconstruir las conexiones por `peerId`, descartar los registros de la sesión anterior y volver a publicar el estado local. El peer nuevo empieza con ambos estados apagados hasta recibir esa publicación.

El frontend controla las pistas locales y sus permisos. Debe publicar ambos valores a partir de pistas vigentes y habilitadas. Una pista ausente o terminada cuenta como apagada. El ACK confirma que el servidor guardó los metadatos. La captura y el envío del audio o video dependen del navegador.

Ejemplo de publicación después de aplicar un control a la pista local.

```ts
const isEnabled = (track?: MediaStreamTrack) =>
  track?.readyState === 'live' && track.enabled;

const result = await socket.timeout(3000).emitWithAck('webrtc:media-state', {
  roomId,
  cameraEnabled: isEnabled(cameraTrack),
  micEnabled: isEnabled(micTrack),
});
if (!result.ok) showMediaStateError(result.error);
```

Ejemplo de recepción con un listado por sala.

```ts
socket.on('webrtc:participants', ({ roomId, participants }) => {
  replaceRoomParticipants(roomId, participants);
});
socket.on('webrtc:media-state', ({ roomId, peerId, cameraEnabled, micEnabled }) => {
  updateParticipant(roomId, peerId, { cameraEnabled, micEnabled });
});
socket.on('webrtc:participant-left', ({ roomId, peerId }) => {
  removeParticipant(roomId, peerId);
});
```

Si vence el ACK, manejar el error de transporte y usar el listado de un nuevo `webrtc:join` en la sesión vigente para reconciliar el estado antes de decidir si se vuelve a publicar.

## US-14 · Compartir pantalla

Una sala multimedia admite una presentación. Su estado es `null` mientras esté libre o `{shareId, peerId, uid}` cuando esté ocupada. El servidor genera el UUID v4 y obtiene ambos identificadores de la sesión autenticada. El estado es independiente de los booleanos de cámara y micrófono.

- **Inicio**. Enviar `webrtc:screen-share:start` con `{roomId}`. Tras validar la sala y revalidar identidad, perfil y membresía, el servidor confirma que la instancia multimedia sigue vigente y adquiere la presentación en una operación síncrona. Los campos extra de identidad se ignoran. Un inicio repetido desde la sesión propietaria devuelve la presentación existente. Otro peer recibe `SCREEN_SHARE_BUSY`.
- **Fin**. Enviar `webrtc:screen-share:stop` con `{roomId, shareId}`. Se exige el mismo acceso que al iniciar. Con la sala libre se devuelve `null`. Si otra sesión presenta, el servidor devuelve `FORBIDDEN`. Un identificador válido distinto del activo, enviado por la sesión propietaria, devuelve el estado vigente. Esto permite ignorar la parada tardía de una presentación anterior.
- **Respuestas**. Ambos eventos usan `{ok: true, data: {roomId, presentation}}` o `{ok: false, error: {code, message}}`. Sin callback los fallos llegan por `webrtc:error`. Los códigos aplicables son `INVALID_ROOM`, `INVALID_SCREEN_SHARE` para stop, `MEDIA_NOT_JOINED`, `FORBIDDEN`, `MEDIA_LIMIT`, `INTERNAL_ERROR` y `SCREEN_SHARE_BUSY` para inicio.
- **Difusión y recuperación**. Cada mutación efectiva emite `webrtc:screen-share:state` con `{roomId, presentation}` a media de esa sala. Repetir el inicio mientras continúa activa la misma presentación propia no genera otra difusión. Un inicio antiguo recibido tras finalizar puede abrir una nueva presentación. La corrección de este defecto está pendiente. El ACK de `webrtc:join` y `webrtc:participants` siempre incluyen `presentation`, incluso con `null`. Un ingreso repetido consulta el estado vigente. Los clientes antiguos conservan los campos anteriores. Si un cliente actualizado recibe un listado sin `presentation` de un servidor previo a US-14, debe tratar la función como no disponible.
- **Salida**. La presentación se libera antes de emitir el listado actualizado al retirar la sesión propietaria por salida de media o estudio, desconexión, pérdida de membresía, revocación detectada de token o perfil, borrado, fallo del observador o cierre. Los peers restantes reciben el estado libre. La salida de otro participante conserva la presentación. Una operación en cola de una sesión retirada carece de efectos sobre el reingreso, incluso si conserva el `peerId`.

### Integración del navegador

1. Preparar un sender o transceptor de video en cada conexión, incluso con la cámara apagada. Suscribir los eventos y completar el ingreso a media. Desde el clic del usuario, en contexto seguro, invocar `navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })`. Gestionar API ausente, cancelación o denegación. Capturar localmente para preparar la pista y esperar autorización antes de transmitirla. [MDN sobre getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
2. Escuchar `ended` desde que se obtiene la pista de pantalla. Pedir `webrtc:screen-share:start` y verificar que el ACK identifica al peer local de la misma sala y sesión. Si se deniega o si la pista ya terminó, detener las pistas de captura y liberar con `stop` cualquier presentación propia concedida. Ante un timeout de ACK, consultar el estado con el ACK de un `webrtc:join` repetido. Evitar reintentos automáticos de inicio basados solo en roomId. El timeout por sí solo no autoriza a enviar la pista. Si la intención se canceló y el listado confirma una presentación propia, enviar el `stop` con el identificador confirmado.
3. Con autorización confirmada, guardar por sender su pista anterior y aplicar `replaceTrack(screenTrack)`. Si falla algún reemplazo, volver a colocar las pistas de los senders afectados, detener todas las pistas de captura y liberar la presentación. Si también falla la restauración de un sender, cerrar o reconstruir esa conexión para retirar la pista de pantalla. Usar la señalización vigente si hace falta negociar un sender compatible. El ACK solo confirma el estado de presentación en Socket.IO. El servidor no puede verificar si se transmite la pantalla. [MDN sobre replaceTrack](https://developer.mozilla.org/en-US/docs/Web/API/RTCRtpSender/replaceTrack)
4. Ante un fin manual o `ended`, ejecutar la misma limpieza idempotente. Restaurar la cámara con su estado previo, o quitar la pista del sender si no se usaba cámara. Detener todas las pistas de captura y enviar `stop` con el `shareId` correspondiente. El cierre manual debe llamar a la limpieza directamente porque `track.stop()` no dispara `ended`. Mantener el sender de micrófono y sus metadatos. Si expira el ACK de fin, reconciliar con un listado y reintentar únicamente sobre el mismo `shareId`. [MDN sobre el evento ended](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/ended_event)
5. Para un peer tardío, mostrar al presentador del listado y usar la pista de pantalla al preparar el sender de la nueva conexión si sigue vigente la presentación propia. La recepción de metadatos puede adelantarse al video. Ante salida, desconexión o expulsión, detener la captura y cerrar las conexiones de la sala. Si se reconecta, reconstruir la sesión y solicitar autorización nueva antes de enviar pantalla.
