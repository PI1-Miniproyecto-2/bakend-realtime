# TS-03 · Configuración ICE y Docker

STUN ayuda al navegador a descubrir una dirección pública candidata. TURN retransmite tráfico cuando la conexión directa falla. STUN por sí solo puede fallar con NAT o cortafuegos restrictivos. Una llamada Mesh mantiene una conexión por cada otro participante y aumenta el consumo de subida en cada navegador. TURN agrega consumo de ancho de banda del servidor de retransmisión.

Esta guía describe la configuración heredada y Coturn. Para el proveedor administrado consulta la [configuración de Cloudflare TURN](TS-03-cloudflare-configuracion.md).

## Variables y arranque

| Variable | Configuración |
| --- | --- |
| `PORT` | Puerto HTTP y Socket.IO del proceso, predeterminado 3001. |
| `HOST_PORT` | Puerto publicado en `127.0.0.1` por Compose, predeterminado 3001. |
| `CORS_ORIGINS` | Orígenes exactos del frontend, separados por comas. |
| `FIREBASE_PROJECT_ID` | Proyecto Firebase compartido con la API y el cliente. |
| `STUN_URLS` | Lista opcional de URIs `stun:` o `stuns:`. |
| `TURN_URLS` | Lista opcional de URIs `turn:` o `turns:`. Se admite `?transport=udp` o `?transport=tcp`. |
| `TURN_SHARED_SECRET` | Secreto privado de backend y Coturn. Se exige junto con `TURN_URLS`. |
| `TURN_TTL_SECONDS` | Entero de 60 a 86400. Valor predeterminado 3600. |
| `GOOGLE_APPLICATION_CREDENTIALS` | Ruta en ejecución a un archivo ADC externo si corresponde. |

Las listas se separan por comas. Cada URI acepta DNS, IPv4 o IPv6 entre corchetes y puerto opcional. Las URL con usuario, contraseña, ruta o fragmento se rechazan. Las configuraciones inválidas impiden arrancar. Con las listas vacías, chat y salas siguen disponibles y la consulta ICE devuelve `ICE_NOT_CONFIGURED`. [RFC 7064](https://www.rfc-editor.org/rfc/rfc7064.html) · [RFC 7065](https://www.rfc-editor.org/rfc/rfc7065.html)

En desarrollo, usa Node.js 22, `npm ci` y `npm run dev` con un entorno local privado basado en `.env.example`. En producción, inyecta el secreto desde el gestor de secretos de la plataforma. Las credenciales temporales y el secreto deben quedar fuera de registros, capturas, bundle Vite y Firestore. Evita imprimir la configuración resuelta de Compose cuando contenga secretos.

## Coturn administrado por el equipo

1. En un servidor autorizado y accesible desde los navegadores, instala Coturn y fija un `realm` del entorno. Habilita `use-auth-secret` y configura `static-auth-secret` con el mismo secreto que `TURN_SHARED_SECRET` en Realtime. Conserva la configuración privada de Coturn fuera de los repositorios.
2. Define los listeners y el rango de puertos de retransmisión y permite esos puertos en el cortafuegos. Si Coturn está detrás de NAT, configura el mapeo público/privado y redirige los puertos requeridos. Para `turns:`, configura un certificado válido para el DNS anunciado. Mantén sincronizados los relojes de Realtime y Coturn.
3. Publica las URI reales en `TURN_URLS` e inyecta el secreto únicamente en Realtime y Coturn. Configura las políticas de cuota y destinos de relay en Coturn según el entorno autorizado. Prueba primero una asignación de relay y después una llamada entre redes. [Configuración oficial de Coturn](https://github.com/coturn/coturn/blob/master/examples/etc/turnserver.conf)

Realtime genera `username = expiresAt + ":" + SHA256(uid en UTF-8 como hexadecimal)` y `credential = Base64(HMAC-SHA1(secreto, username))`. La vigencia comienza al emitir. La autorización de sala controla la emisión de credenciales. Coturn puede aceptar una credencial ya emitida hasta su expiración aunque el usuario pierda acceso a la sala. Esta configuración requiere un servidor Coturn operativo.

## Integración de Angie

1. Tras el ack de `room:join`, emite `webrtc:ice-config` con `{ roomId }` y callback. Usa `data.iceServers` como `new RTCPeerConnection({ iceServers })`. Haz una consulta por preparación o renovación y reutiliza la respuesta para los peers de esa sala.
2. Si `expiresAt` es numérico, compáralo con `Date.now() / 1000`. Pide una configuración nueva antes de que expire, al reconectar y antes de un reinicio ICE con credenciales vencidas. Para una conexión existente que necesite renegociación, aplica la configuración con `setConfiguration` y coordina `restartIce()` con la negociación descrita en el contrato.
3. Mantén chat disponible ante `ICE_NOT_CONFIGURED`, `FORBIDDEN` o fallos de red. Respeta `MEDIA_LIMIT` con espera antes de reintentar. Borra la configuración local al cambiar de cuenta o sala y evita registrar las credenciales. [Contrato TS-03](TS-03-contrato-webrtc.md)

## Docker Realtime

```sh
docker compose --env-file .env.example -p ts03-qa config --quiet
docker compose --env-file .env.example -p ts03-qa build
```

El archivo base permite ADC de la plataforma. En Linux con Docker convencional, si el ADC externo autorizado pertenece al usuario local, el complemento ejecuta Realtime con su UID/GID numéricos para que el archivo privado siga siendo legible con permisos restringidos. Usa un UID distinto de cero y una ruta absoluta a un archivo externo. En Docker rootless o con user namespaces, verifica el mapeo antes de iniciar. Evita abrir permisos globales del archivo.

```sh
export REALTIME_ADC_UID="$(id -u)" REALTIME_ADC_GID="$(id -g)"
export REALTIME_ADC_FILE=/ruta/privada/externa/adc.json
docker compose --env-file /ruta/privada/externa/realtime.env \
  -p aulapro-realtime -f docker-compose.yml -f docker-compose.adc.yml up --build --wait
```

El volumen se monta en `/run/secrets/firebase-adc.json` en solo lectura. `GET /health` verifica el proceso HTTP y Compose ejecuta el healthcheck de la imagen. La disponibilidad de Firebase y TURN requiere verificaciones independientes.

## Compose integral de AulaPro

La revisión de Docker de los repositorios vecinos encontró que la API sí tiene una imagen de producción, un healthcheck y un puerto interno 3000. El Compose público del frontend apunta a `../Backend1`, mientras que el contexto disponible es `../backend-api`. El Dockerfile de Vite compila con `COPY . .` y sin argumentos de construcción declarados. Su `.dockerignore` excluye `.env` y `.env.local` pero no todas las variantes privadas. Con esos archivos no hay un mecanismo público y seguro para configurar el bundle desde un Compose integral. Por eso el Compose entregado cubre Realtime.

Para completar la rúbrica de tres servicios, se requieren estos cambios coordinados en el frontend:

1. Ajustar la ruta de su API a `../backend-api` o definir los tres contextos desde el Compose integral en Realtime. Ampliar su `.dockerignore` a `.env*` y a credenciales, y permitir explícitamente durante el build las variables públicas `VITE_*` de Firebase y de las URLs de API y Realtime que consume el código.
2. Publicar el frontend en un puerto local acordado, por ejemplo 8080. El bundle debe apuntar a URLs que resuelva el navegador, por ejemplo `http://localhost:3000` y `http://localhost:3001`. Los nombres DNS internos de Compose quedan para tráfico entre contenedores. Si se usan rutas de cliente en Vite, verificar también el fallback de Nginx a `index.html`.
3. Configurar `CORS_ORIGIN` en la API y `CORS_ORIGINS` en Realtime con el origen exacto del frontend y usar el mismo proyecto Firebase. Montar ADC durante la ejecución de los backends. Mantener el secreto TURN únicamente en Realtime. Coordinar el arranque con los healthchecks de API y Realtime y comprobar la UI, autenticación, chat y llamadas desde el navegador.
