# TS-03 · Configuración de Cloudflare Realtime TURN

Coturn usa un servidor administrado por el equipo y AulaPro genera credenciales temporales HMAC-SHA1. Cloudflare gestiona el relay y emite las credenciales temporales mediante su API. Si omites `TURN_PROVIDER`, el backend conserva los modos existentes de ICE vacío, STUN y Coturn según las variables presentes.

| Variable | Cloudflare | Coturn |
| --- | --- | --- |
| `TURN_PROVIDER` | `cloudflare` | `coturn` o vacío |
| `CLOUDFLARE_TURN_KEY_ID` | ID de la clave TURN | Vacío |
| `CLOUDFLARE_TURN_KEY_SECRET` | Secreto de la clave TURN | Vacío |
| `TURN_URLS`, `TURN_SHARED_SECRET` | Vacíos | Ambos presentes para emitir credenciales Coturn |
| `STUN_URLS` | Opcional, se agrega al STUN devuelto por Cloudflare | Opcional |
| `TURN_TTL_SECONDS` | Entero de 60 a 86400, por defecto 3600 | Mismo intervalo |

## Desarrollo local

1. Crea una clave TURN de pruebas en el panel de Cloudflare, en Realtime → TURN Server. Guarda su ID y secreto en un archivo privado de entorno o en un gestor de secretos. El secreto queda disponible al crear la clave. El backend lo usa como Bearer al emitir credenciales. [Documentación oficial de Cloudflare](https://developers.cloudflare.com/realtime/turn/generate-credentials/)
2. Prepara `.env.local` a partir de `.env.example`, con `TURN_PROVIDER=cloudflare`, la clave TURN, el proyecto Firebase, el origen del frontend y ADC autorizado. Conserva el archivo privado `.env` para el modo Coturn.
3. Ejecuta desde `bakend-realtime` con Node.js 22.

   ```sh
   npm ci
   npm run dev:cloudflare
   curl --fail --silent http://localhost:3001/health
   ```

4. Abre el frontend de pruebas con un usuario autenticado. Espera el ack de `room:join`, pide `webrtc:ice-config` y prueba relay con dos clientes según [los casos de prueba](TS-03-cloudflare-casos-prueba.md). Limita las capturas a estados y tipos de candidato. Evita registrar tokens, el secreto y credenciales ICE.

Para Coturn, ejecuta `npm run dev` con `.env`. Para ejecutar el backend compilado con variables inyectadas, ejecuta `npm run build && npm start`. El modo compilado y producción toman su configuración del proceso. En desarrollo, cada comando obtiene todo el bloque ICE de su propio archivo.

Para Docker, usa `docker compose --env-file /ruta/privada/realtime.env up --build --wait`. Con ADC externo, agrega los dos archivos Compose y las variables de montaje de la [guía ICE y Docker](TS-03-configuracion-ice-docker.md). Los secretos se inyectan al ejecutar el contenedor.

## Render

QA dio GO funcional a la integración local tras aprobar las seis modalidades de retransmisión TURN por DataChannel en un solo navegador. La decisión habilita la revisión por pares y la preparación del despliegue. Queda pendiente verificar Cloudflare desde el servicio Render de producción y validar videollamadas reales entre dispositivos y redes diferentes. El equipo debe aceptar la deuda de seguridad registrada en el [informe QA](TS-03-cloudflare-informe-QA.md).

El contenedor arranca con las variables que inyecta Render. En el Web Service Docker de Realtime, configura `TURN_PROVIDER=cloudflare`, `CLOUDFLARE_TURN_KEY_ID`, `CLOUDFLARE_TURN_KEY_SECRET` y, si se cambia el valor predeterminado, `TURN_TTL_SECONDS`. Elimina los valores de `TURN_URLS` y `TURN_SHARED_SECRET`. Conserva `FIREBASE_PROJECT_ID`, ADC autorizado, `CORS_ORIGINS` con el origen HTTPS exacto, el puerto que asigna Render y el health check `/health`. Guarda la clave en las variables privadas del servicio.

## Fallos, renovación y rollback

El backend permite 16 operaciones HTTP activas por instancia, con un plazo de cinco segundos que incluye la lectura del cuerpo. Ante saturación, errores del proveedor, timeout o respuesta inválida, el ack usa `INTERNAL_ERROR`. Las solicitudes se resuelven de forma independiente al chat, sin reintento automático ni fallback de proveedor. Si la aplicación reintenta, espera y respeta `MEDIA_LIMIT`.

`expiresAt` se calcula en segundos Unix desde el inicio del POST más el TTL solicitado. Renueva antes de ese momento y tras una reconexión. Usa `setConfiguration` y coordina `restartIce()` si la conexión necesita renegociación. Salir de la sala o perder acceso cancela la entrega pendiente y bloquea nuevas emisiones. Las credenciales ya entregadas pueden seguir autorizando relay hasta expirar. Esta integración no solicita revocación anticipada a Cloudflare.

Para volver a Coturn, configura `TURN_PROVIDER=coturn`, retira las variables Cloudflare y restaura `TURN_URLS` y `TURN_SHARED_SECRET` de un Coturn accesible por los navegadores. Reinicia el servicio y valida el ack ICE y una llamada forzada a relay. Si el entorno anterior solo tenía STUN o ICE vacío, restaura explícitamente esa configuración.
