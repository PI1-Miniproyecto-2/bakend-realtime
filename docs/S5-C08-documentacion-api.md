# S5-C08 · Contratos de AulaPro Realtime

El objetivo del Sprint 5 es que quien integra un cliente pueda distinguir el diagnóstico del proceso, la participación en una sala y la negociación multimedia. El [README](../README.md) reúne las URL locales y previstas en Render, la configuración y el ejemplo de conexión.

## Arquitectura y alcance

El servidor HTTP nativo sirve una lista cerrada de recursos GET desde [http.ts](../src/docs/http.ts). Se conserva el 404 para rutas desconocidas. Socket.IO mantiene el control de su transporte y su middleware de autenticación. No se modificaron Firebase, CORS, ICE, handlers, cierre ni los otros repositorios.

| GET | Función |
| --- | --- |
| `/health` | Única operación HTTP de diagnóstico. Pública, devuelve 200 y `{"status":"ok"}`. No comprueba servicios externos. |
| `/api-docs/` y `/openapi.json` | Swagger UI 5.36.0 y OpenAPI 3.0.3. La opción de origen actual permite probar la ruta en otro puerto. |
| `/api-docs/swagger-ui.css` y `/api-docs/swagger-ui-bundle.js` | Recursos de swagger-ui-dist instalados en producción. Validador remoto desactivado. |
| `/realtime-docs/` y `/asyncapi.json` | Índice HTML y contrato AsyncAPI 3.0.0 con operaciones desde la perspectiva del servidor. |

La interfaz de eventos y el JSON se generan al cargar [asyncapi.ts](../src/docs/asyncapi.ts) desde el mismo catálogo y los [modelos](../src/docs/models.ts). El generador propio permite leer sin JavaScript los ejemplos, errores y ACK específicos de Socket.IO. Los esquemas están en el mensaje de cada dirección. Un canal representa un nombre de evento y las salas internas agrupan sockets. El handshake queda fuera de OpenAPI. Se evita declarar bindings de transporte ficticios.

| Extensión | Significado |
| --- | --- |
| `x-socketio-event` | Nombre literal de emisión o escucha |
| `x-ack` | Esquema y ejemplos de callback privado opcional con éxito o error |
| `x-errors` | Códigos posibles de la operación |
| `x-error-messages` | Mensajes base de [contracts.ts](../src/sockets/contracts.ts). El observador puede variar el texto. |

## Inventario auditado

Se cotejaron contratos, handlers, modelos, servicios, autenticación, configuración, pruebas y Markdown de [TS-02](TS-02-contrato-realtime.md) y [TS-03](TS-03-contrato-webrtc.md). Hay 23 nombres, 13 operaciones recibidas y 14 enviadas. En las señales cambia el destino solicitado por el origen autenticado. En media-state la salida añade UID y peerId.

| Historia | Servidor recibe | Servidor envía |
| --- | --- | --- |
| TS-02 | `room:join`, `room:leave`, `chat:send` | `room:users`, `room:error`, `chat:message` |
| US-08 | `chat:history` | Solo ACK |
| US-10 y US-11 | Cambios externos observados en Firestore | `room:updated`, `room:deleted` |
| TS-03 | `webrtc:ice-config`, `webrtc:join`, `webrtc:leave` | `webrtc:participants`, `webrtc:participant-joined`, `webrtc:participant-left`, `webrtc:error` |
| TS-03 | `webrtc:offer`, `webrtc:answer`, `webrtc:ice-candidate` | `webrtc:offer`, `webrtc:answer`, `webrtc:ice-candidate` |
| US-13 | `webrtc:media-state` | `webrtc:media-state` |
| US-14 | `webrtc:screen-share:start`, `webrtc:screen-share:stop` | `webrtc:screen-share:state` |

El token Firebase se transmite en auth.token. Un fallo de conexión produce connect_error con UNAUTHENTICATED. Se comprueban proveedor, perfil y reserva de usuario. Tras room:join, study permite chat e ICE. Tras webrtc:join, media permite señalización. El observador puede emitir room:error de forma espontánea por expulsión o fallo. Al perder study se retira media. Tras desconexión hay que autenticar de nuevo, recuperar las salas, paginar el historial y renegociar.

## Validación local

Con Node 22.23.5 se ejecutaron `npm run typecheck`, `npm run build` y `npm test`. Resultado de la suite completa **140 aprobadas, 0 fallidas y 0 omitidas** (121 anteriores y 19 de documentación, frente a 136 antes de la revisión). El script pretest recompila antes de cargar dist. Los validadores se instalan solo en desarrollo.

| Casos en [docs.test.ts](../tests/docs.test.ts) | Evidencia |
| --- | --- |
| DOC-01 a DOC-05 | Salud y 404 con query, Swagger, JSON, validación con @apidevtools/swagger-parser 10.1.1 e inventario HTTP. |
| DOC-06 a DOC-08 | Índice, JSON y validación con @asyncapi/parser 3.6.6 sin errores. |
| DOC-09 | QA-01. El AST de TypeScript compara las interfaces con registros, emisiones y operaciones por dirección. Confirma 23 canales y 27 operaciones, 13 recibidas y 14 enviadas. |
| DOC-10 | Ajv 8.20.0 valida ejemplos, campos requeridos, restricciones y ACK. |
| DOC-11 a DOC-12 | Catálogo de códigos, enlaces, idioma, foco y recursos del servidor compilado. |
| DOC-13 a DOC-14 | Rechazo de Socket.IO anónimo y búsqueda de patrones de credenciales en vistas y contratos. La búsqueda tiene cobertura limitada. |
| DOC-15 | QA-02 y QA-03. El segundo DOC-10 pasa a DOC-15 y valida ACK de éxito y error de las 13 entradas con dos clientes reales. |
| DOC-16 | DOC-01 de revisión. Chat vacío, espacios, 1, 2000 y 2001 unidades, normalización y pares sustitutos. |
| DOC-17 | SDP con escapes y caracteres multibyte, ICE de 4096 y 4097 bytes, sdpMid con 256 y 257 unidades, 129 emojis y sustitutos aislados. |
| DOC-18 | Matriz independiente de códigos por operación frente a x-errors y al enum del ACK. |
| DOC-19 | Hash del inicializador Swagger, CSP, nosniff, consulta sin reflejo y 404 para recursos ajenos y métodos no permitidos. |

Chrome sin interfaz renderizó la operación /health y los 27 artículos. Se incluyeron idioma español, navegación semántica, salto al contenido, foco visible y controles nativos. Parte de la interfaz propia de Swagger conserva etiquetas en inglés. Quedan por evaluar lector de pantalla, teclado, reflujo, zoom y contraste de todos los estados. No se certifica conformidad WCAG.

### Límites de validación

El esquema estándar contaba caracteres sin reproducir las medidas del servidor. `maxLength` cuenta puntos de código y solo aporta una cota necesaria. Los casos DOC-15 a DOC-17 registran estas extensiones en Ajv y contrastan los resultados con el servidor compilado. Un generador que ignore las extensiones puede aceptar entradas que el servidor rechaza.

| Campo | Regla adicional |
| --- | --- |
| content | `x-maxTrimmedUtf16` limita a 2000 unidades UTF-16 después de trim(). Se exige al menos un carácter distinto de espacio en blanco. Limitar la longitud bruta excluiría mensajes válidos. |
| candidate.candidate | `x-maxUtf8Bytes` limita a 4096 bytes UTF-8. Se conservan las condiciones de fin de candidatos y de identificación de la línea multimedia. |
| sdpMid y usernameFragment | `x-maxUtf16` limita a 256 unidades UTF-16. Para targetPeerId el límite es 128. |
| description.sdp | `x-maxJsonBytes` limita a 28672 bytes UTF-8 de JSON.stringify de la cadena. Las comillas consumen dos bytes como mínimo. La cota estándar es 28670 puntos de código. |

El [inventario](../tests/docs-inventory.ts) recorre los archivos de tsconfig.build.json mediante la API inestable de TypeScript 7. Detecta eventos faltantes, sobrantes o invertidos y falla ante argumentos dinámicos en llamadas reconocidas. Identifica socket.on y llamadas .emit. Alias, envoltorios, accesos por índice u otros emisores requieren revisar el detector al cambiar la arquitectura o el compilador.

### ACK y seguridad HTTP

Los clientes Socket.IO se conectaron al servidor compilado con verificación de identidad, perfil, acceso, almacenamiento e ICE simulados. Se usó STUN ficticio. Cada operación tuvo éxito y al menos un rechazo.

| Operación | Rechazo comprobado |
| --- | --- |
| room:join | FORBIDDEN |
| room:leave y webrtc:leave | INVALID_ROOM |
| chat:send | INVALID_MESSAGE |
| chat:history | INVALID_HISTORY_LIMIT |
| webrtc:ice-config y webrtc:join | NOT_JOINED |
| webrtc:offer y webrtc:answer | INVALID_SDP |
| webrtc:ice-candidate | INVALID_ICE |
| webrtc:media-state | INVALID_MEDIA_STATE |
| webrtc:screen-share:start | SCREEN_SHARE_BUSY |
| webrtc:screen-share:stop | INVALID_SCREEN_SHARE |

FORBIDDEN indica autorización denegada. UNAUTHENTICATED pertenece al handshake. Un timeout o una desconexión pueden impedir recibir el ACK. DOC-18 verifica el catálogo por operación sin provocar cada combinación posible de fallos internos, cuotas, revocaciones y persistencia.

Se escaparon los textos interpolados. La CSP de las vistas restringe los scripts al mismo origen y al hash del inicializador. Permite estilos en línea por compatibilidad con Swagger y conexiones a los servidores documentados. Chrome sin interfaz confirmó el bloque GET /health y 27 artículos tras aplicar la política.

## Compilación y contenedor

El Dockerfile existente copia src y compila TypeScript. La lista de inclusión de .dockerignore admite los nuevos módulos. El paso npm prune --omit=dev conserva Swagger. La imagen final recibe dist y las dependencias de ejecución. No hace falta incluir docs, .env ni credenciales. Se validó la configuración con `docker compose config --quiet`.

Se construyó `docker build -t aulapro-realtime-docs:s5 .` y se probó con Compose usando una sobreescritura temporal para seleccionar esa imagen, un proyecto Firebase ficticio y puertos aislados. Tras esperar el arranque, tanto `npm start` como Compose respondieron 200 en las siete rutas. Se verificó la ausencia de .env, TypeScript y el parser AsyncAPI en el contenedor. Para reproducir con la configuración de desarrollo descrita en el README, ejecuta `docker compose up --build` y consulta las rutas en otra terminal.

```bash
curl -fsS http://localhost:3001/api-docs/
curl -fsS http://localhost:3001/realtime-docs/
curl -fsS http://localhost:3001/openapi.json
curl -fsS http://localhost:3001/asyncapi.json
```

Tras la revisión se reconstruyó `aulapro-realtime-docs:s5-c08-qa` (56317e25b985). En un contenedor sin red externa, con sistema de archivos de solo lectura y proyecto Firebase ficticio, dist/server.js respondió 200 en las siete rutas de la tabla inicial. Swagger estaba instalado. No se encontraron los parsers, Ajv ni socket.io-client en la raíz de node_modules ni archivos .env, PEM, KEY o JSON de cuenta de servicio por los patrones inspeccionados. No se consultaron servicios reales de Firebase ni TURN.

## Auditoría de dependencias

| Árbol | main local a4ed7e5 | S5-C08 tras correcciones |
| --- | --- | --- |
| Completo | 8 moderadas y 2 altas | 8 moderadas y 2 altas |
| Producción | 8 moderadas y 0 altas | 8 moderadas y 0 altas |

La columna main procede de la revisión previa del árbol y las versiones comunes. Se repitieron `npm audit` y `npm audit --omit=dev` en S5-C08. Ambas auditorías terminaron con alertas. Ninguna nueva identificada. Los totales incluyen dependencias superiores.

- [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) afecta a ws 8.21.3 bajo engine.io-client 6.6.8 y socket.io-client 4.8.4 en desarrollo. El servidor usa ws 8.23.2. Evaluar engine.io-client 6.6.9 con ws 8.23.2 en una rama independiente.
- [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq) afecta a uuid 9.0.1 bajo Firebase Admin 13.10.0 en producción mediante google-gax, gaxios y teeny-request. Los consumidores inspeccionados usan v4. Persiste riesgo transitivo. Evaluar por separado la migración a Firebase Admin 14.6.0, Node 22, Firestore 9 y Storage 8. Se mantuvieron las versiones existentes sin overrides.

## Riesgos y evidencias pendientes

- Se aclaró en TS-03 que un start repetido solo recupera la presentación mientras sigue activa en la misma sesión. Un paquete antiguo tras el fin puede reabrirla. Consulta webrtc:join para reconciliar. Evita reintentos automáticos por roomId. La corrección del contrato y el defecto de cierre global siguen pendientes en ramas independientes.
- Sesiones y presentación exclusiva en memoria por instancia. TURN emite credenciales temporales. El navegador controla captura, permisos y pistas. Las pruebas locales no acreditan conectividad entre redes, transmisión efectiva ni permisos reales de Firebase.
- Tras un despliegue autorizado en Render, registrar estado HTTP y capturas de ambas interfaces, comprobar HTTPS, JSON y recursos locales, y repetir la conexión autenticada y la transmisión entre dos navegadores sin registrar tokens ni credenciales. No se desplegó esta rama.
