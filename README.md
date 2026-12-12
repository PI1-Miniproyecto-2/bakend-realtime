# Salón de Estudio Colaborativo · Servicio de tiempo real

AulaPro usa un servidor HTTP de Node.js con Socket.IO para salas, presencia y chat. Firebase Admin verifica la identidad y Firestore almacena los perfiles, las salas de US-06 y los mensajes. La API REST administra las salas. Realtime consulta esas salas y escribe únicamente en `realtime_messages`. TS-03 añade señalización WebRTC y configuración STUN/TURN para el navegador.

## Documentación interactiva · Sprint 5

| Consulta | Local | Render tras desplegar esta rama |
| --- | --- | --- |
| Swagger UI · diagnóstico HTTP | [Abrir Swagger](http://localhost:3001/api-docs/) · [OpenAPI JSON](http://localhost:3001/openapi.json) | [Abrir Swagger](https://bakend-realtime.onrender.com/api-docs/) · [OpenAPI JSON](https://bakend-realtime.onrender.com/openapi.json) |
| AsyncAPI · eventos Socket.IO, mensajes y ACK | [Abrir eventos](http://localhost:3001/realtime-docs/) · [AsyncAPI JSON](http://localhost:3001/asyncapi.json) | [Abrir eventos](https://bakend-realtime.onrender.com/realtime-docs/) · [AsyncAPI JSON](https://bakend-realtime.onrender.com/asyncapi.json) |

Con las variables de ejecución exportadas según la sección siguiente, ejecuta `npm ci && npm run build && npm start`. Abre los enlaces locales en tu navegador y ajusta el puerto si cambiaste `PORT` o `HOST_PORT`. Las páginas son públicas. Swagger permite consultar `GET /health` desde el propio origen. En AsyncAPI elige la dirección y el evento, luego despliega sus esquemas. La [API REST de gestión](https://backend-api-yzvv.onrender.com/api-docs/) se publica por separado.

Ejemplo de cliente con `socket.io-client` desde un origen permitido. Sustituye el marcador ficticio en memoria por un ID token vigente de Firebase.

```ts
import { io } from 'socket.io-client';

const socket = io('http://localhost:3001', { auth: { token: 'ID_TOKEN_FICTICIO' } });
socket.on('connect', () => {
  socket.emit('room:join', { roomId: 'SalaDemo123456789012' }, (ack: { ok: boolean }) => {
    if (ack.ok) console.info('Ingreso confirmado');
  });
});
socket.on('connect_error', error => console.warn(error.message));
```

Al renovar el token, actualiza `socket.auth`, reconecta y recupera las membresías. No reintentes automáticamente `webrtc:screen-share:start` por sala. Un inicio antiguo puede reabrir una presentación finalizada.

Para actualizar contratos, contrasta los handlers y servicios con [contracts.ts](src/sockets/contracts.ts). Modifica [modelos y ejemplos](src/docs/models.ts), [operaciones](src/docs/asyncapi.ts) o [OpenAPI y vistas](src/docs/http.ts). Ejecuta `npm run typecheck && npm test`. La compilación genera las vistas a través del código de `dist`, sin copiar Markdown. Consulta el [informe S5-C08](docs/S5-C08-documentacion-api.md), [salas y chat](docs/TS-02-contrato-realtime.md) y [WebRTC](docs/TS-03-contrato-webrtc.md).

## Ejecución local

Requiere Node.js 20 o superior. Ejecuta `npm ci` y usa `.env.example` como plantilla para el archivo privado de la modalidad elegida. Configura el mismo proyecto Firebase que usan la API y el frontend. Firebase Admin utiliza Application Default Credentials (ADC). Si usas `GOOGLE_APPLICATION_CREDENTIALS`, indica la ruta de un archivo autorizado fuera del repositorio.

| Variable | Uso |
| --- | --- |
| `PORT` | Puerto HTTP y Socket.IO. Predeterminado `3001`. |
| `NODE_ENV` | `production` exige orígenes explícitos. |
| `CORS_ORIGINS` | Orígenes HTTP(S) exactos, separados por comas. En desarrollo se usa `http://localhost:5173` por defecto. |
| `FIREBASE_PROJECT_ID` | ID obligatorio del proyecto. |
| `GOOGLE_APPLICATION_CREDENTIALS` | Ruta opcional a un archivo externo compatible con ADC. |
| `STUN_URLS` | URLs opcionales `stun:` o `stuns:`, separadas por comas. |
| `TURN_PROVIDER` | `coturn` (predeterminado) o `cloudflare`. |
| `CLOUDFLARE_TURN_KEY_ID` | ID de la clave, obligatorio para Cloudflare. |
| `CLOUDFLARE_TURN_KEY_SECRET` | Secreto privado, obligatorio para Cloudflare. |
| `TURN_URLS` | URLs opcionales `turn:` o `turns:`, separadas por comas. |
| `TURN_SHARED_SECRET` | Secreto del backend compartido con Coturn, obligatorio junto con `TURN_URLS` para Coturn. |
| `TURN_TTL_SECONDS` | Vigencia de credenciales TURN, de 60 a 86400 segundos. Valor predeterminado 3600. |
| `HOST_PORT` | Puerto publicado por Compose en `127.0.0.1`. Predeterminado `3001`. |

| Comando | Configuración |
| --- | --- |
| `npm run dev` | Lee `.env` para Coturn y reinicia al editar el código. |
| `npm run dev:cloudflare` | Lee `.env.local`. Requiere `TURN_PROVIDER=cloudflare` y la clave TURN. Si el archivo falta o la configuración es inválida, termina con código 1. |
| `npm run build && npm start` | Compila y arranca con variables del proceso, como las que inyecta Render. |

En ambas modalidades locales, STUN y TURN se leen íntegramente del archivo seleccionado. Para las demás variables tiene prioridad el entorno del proceso. Git y Docker excluyen los archivos privados de entorno. `.env.example` es la plantilla pública del repositorio.

- `npm run typecheck` verifica el servicio y las pruebas. `npm test` usa sockets locales y dobles de Firebase.
- `GET /health` devuelve HTTP 200 y `{"status":"ok"}`. Comprueba la respuesta HTTP del proceso. SIGTERM y SIGINT cierran Socket.IO y el servidor HTTP, esperan las operaciones en curso y liberan Firebase.

## Docker y Compose

```sh
docker compose --env-file .env.example config --quiet
docker compose --env-file .env.example build
```

La imagen usa Node.js 22 y el usuario `node`. Compose publica Realtime en `127.0.0.1` y usa el healthcheck HTTP del Dockerfile. Para usar Firebase desde Docker, proporciona ADC en tiempo de ejecución. El archivo complementario `docker-compose.adc.yml` permite montar un ADC externo en solo lectura con el UID local. La configuración de despliegue puede usar la identidad ADC de la plataforma.

En el navegador, solicita `webrtc:ice-config` después del ack de `room:join` y antes de crear los `RTCPeerConnection`. Chat y salas pueden operar con la configuración ICE vacía. El evento responde con `ICE_NOT_CONFIGURED` en ese caso. Consulta el [contrato WebRTC](docs/TS-03-contrato-webrtc.md) y la [guía de configuración ICE y Docker](docs/TS-03-configuracion-ice-docker.md).

Con `TURN_PROVIDER=cloudflare`, deja vacíos `TURN_URLS` y `TURN_SHARED_SECRET`. Consulta la [configuración de Cloudflare TURN](docs/TS-03-cloudflare-configuracion.md).

QA dio GO funcional a la integración local de Cloudflare TURN el 11 de diciembre de 2026 y GO para revisión por pares y preparación del despliegue. Se aprobaron 100/100 pruebas automatizadas, 8/8 de integración real, 14/14 simulaciones de QA y 6/6 pruebas de retransmisión por DataChannel en un solo navegador. Queda pendiente verificar Cloudflare en el servicio Render de producción, validar videollamadas reales entre dispositivos y redes diferentes y obtener la aceptación del equipo sobre la deuda de seguridad. Consulta el [informe QA de TS-03](docs/TS-03-cloudflare-informe-QA.md).

## Preparación para Render

Configura un Web Service con runtime Docker y health check `/health`. El proceso escucha en `0.0.0.0` y usa el `PORT` que Render proporciona. Configura `FIREBASE_PROJECT_ID` y `CORS_ORIGINS` con el origen HTTPS exacto del frontend en Vercel. El cliente Socket.IO apunta a la URL HTTPS del servicio para usar WSS. [Servicios web](https://render.com/docs/web-services) · [WebSockets](https://render.com/docs/websocket)

Según la estrategia ADC de TS-01, el administrador debe provisionar la identidad de ejecución. Si autoriza un archivo ADC, configúralo como Secret File de Render y apunta `GOOGLE_APPLICATION_CREDENTIALS` a `/etc/secrets/<archivo>`. La identidad necesita verificar el estado de las cuentas de Auth, leer salas y perfiles, consultar reservas de usuario y crear mensajes. La identidad concreta y sus permisos efectivos quedan pendientes de validación. [Archivos secretos en Render](https://render.com/docs/configure-environment-variables#secret-files)

## Autenticación y eventos

Conecta con `auth: { token: firebaseIdToken }`. Al conectar, entrar en una sala o enviar chat, el servicio verifica el token del proyecto con revocación, admite los proveedores de la API REST, rechaza otros tenants y comprueba el perfil completo de `users/{uid}` y la reserva de usuario. Un origen ausente también exige autenticación.

- `room:join` recibe `{roomId}` y exige acceso vigente a la sala.
- `room:leave` recibe `{roomId}` y es idempotente.
- `room:users` entrega `{roomId, users}` a las conexiones de la sala cuando cambia la presencia.
- `chat:send` recibe `{roomId, content}` y exige pertenencia por socket y acceso vigente.
- `chat:message` entrega el mensaje persistido a la sala, incluido el emisor.
- `chat:history` recibe `{roomId, limit?, before?}` y devuelve el historial paginado mediante acknowledgement únicamente al solicitante.
- `room:error` entrega `{code, message}` cuando falla una operación sin callback.

El [contrato realtime](docs/TS-02-contrato-realtime.md) detalla el formato, los acknowledgements y los errores. Los mensajes se guardan en `realtime_messages/{id}` con UID verificado y `Timestamp` generado por el servidor. El cliente recibe la fecha en UTC ISO 8601. Un fallo de escritura impide la emisión.

## Limitaciones

La presencia se mantiene en memoria en una sola instancia. Si se detecta pérdida de acceso en una entrada o envío, se retira ese socket de la sala. Un socket pasivo puede seguir recibiendo eventos hasta salir, desconectarse o provocar una revalidación. La revocación inmediata para todos los sockets exige una estrategia adicional. El cliente debe renovar el token y reconectar cuando expire, y volver a unirse tras reconectar. El protocolo carece de replay y deduplicación para reintentos.

Consulta los [casos de prueba](docs/TS-02-casos-prueba.md) y el [informe QA](docs/TS-02-informe-QA.md) para conocer la cobertura local y la evidencia pendiente de producción.

## US-08 · Historial y reconexión

El servicio permite consultar los últimos 50 mensajes
de una sala mediante `chat:history`.

La paginación utiliza un cursor basado en el ID
del mensaje más antiguo de la página.

El cliente debe autenticarse nuevamente y ejecutar
`room:join` después de una desconexión. Posteriormente
puede recuperar los mensajes mediante `chat:history`.

### Índice de Firestore

La consulta del historial utiliza la colección
`realtime_messages` y requiere un índice compuesto
con los siguientes campos:

| Campo | Orden |
| --- | --- |
| roomId | Ascendente |
| createdAt | Descendente |
| __name__ | Descendente |

El alcance de consulta es Collection.

La identidad de ejecución de Firebase Admin debe
tener permisos de lectura y consulta de mensajes,
además de los permisos de escritura existentes.

### Verificación local

```sh
npm run typecheck
npm test
npm run build
```

Resultado: 17 pruebas aprobadas y ninguna fallida.

Pendiente: verificar el índice, los permisos efectivos
de Firebase y la integración en producción.
