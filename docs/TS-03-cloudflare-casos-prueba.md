# TS-03 · Casos de prueba de Cloudflare TURN

Ejecuta `npm run typecheck`, `npm run build` y `npm test` con Node.js 22. Las pruebas HTTP sustituyen `fetch` y las pruebas Socket.IO implementan Firebase simulado.

| Caso automatizado | Resultado esperado |
| --- | --- |
| Archivos locales y Render | Coturn usa `.env`, Cloudflare usa `.env.local` y el arranque normal usa solo variables del proceso. El modo Cloudflare termina con un error seguro si el archivo falta o es inválido. |
| Configuración heredada y Coturn explícito | ICE vacío, STUN y credenciales HMAC-SHA1 conservan su comportamiento. |
| Selección Cloudflare y configuración inválida | Se aceptan las dos variables Cloudflare con TTL válido y sin variables Coturn. Se rechazan proveedor desconocido, credenciales incompletas y mezcla de proveedores. |
| Generación y expiración | POST con endpoint fijo, Bearer, TTL y redirecciones deshabilitadas. La expiración se calcula desde el inicio del POST. |
| Validación del resultado | Se conservan los puertos alternativos STUN, TURN y TURNS y los campos del contrato. Se rechazan JSON inválido, formato antiguo, URL inválida y credenciales ausentes, vacías o con el secreto reflejado. |
| Fallos | Los HTTP 400, 401, 403, 429, 500 y 503, el fallo de red y el timeout reciben errores seguros. No se reintentan. |
| Autorización Socket.IO | Sin `room:join` o sin autorización vigente no se invoca el proveedor. Una respuesta exitosa conserva el ack del frontend. |
| Contexto obsoleto | Se descarta el resultado ante pérdida de membresía, revocación, desconexión o salida y reingreso. |
| Concurrencia | El límite por socket sigue activo. El chat sigue operativo. Timeout y cancelación mantienen ocupado el cupo de una lectura HTTP que sigue pendiente. |

## Resultados de QA

Tras actualizar las dependencias, QA confirmó 100/100 pruebas automatizadas aprobadas, con 0 fallidas, 0 canceladas y 0 omitidas. TypeScript y build finalizaron correctamente.

| Caso | Resultado observado |
| --- | --- |
| API real de Cloudflare TURN | HTTP 201 al emitir credenciales ICE. |
| Integración real Firebase–Realtime–Cloudflare | 8/8 aprobadas. |
| Simulaciones de la herramienta privada de QA | 14/14 aprobadas. |
| Retransmisión funcional TURN | 6/6 aprobadas el 11 de diciembre de 2026. Cada modalidad confirmó el par `relay/relay`, el `relayProtocol` solicitado, los ACK y la limpieza de recursos. |
| Recolección aislada de candidatos ICE | 5/6 GO en la última ejecución. UDP 443 agotó el plazo sin candidatos `relay` y aprobó su prueba funcional posterior. UDP 3478 obtuvo un candidato `relay` con gathering incompleto al vencer el plazo. Una ejecución anterior aprobó 6/6 asignaciones TURN. |

Las pruebas funcionales usaron DataChannel entre dos instancias de `RTCPeerConnection` en el mismo navegador. El audio, el video y la comunicación entre dispositivos o redes diferentes quedan pendientes de validación. Consulta los tiempos por modalidad y los totales de mensajes y ACK en el [informe QA](TS-03-cloudflare-informe-QA.md).

## Verificaciones pendientes para el despliegue

1. Verificar Cloudflare TURN desde el servicio Render de producción con Firebase autorizado. Confirmar el ack ICE de un cliente autenticado y una expiración acorde con el TTL, y registrar la latencia del ack y la disponibilidad del chat sin capturar credenciales.
2. Probar videollamadas reales entre dispositivos y redes diferentes con `iceTransportPolicy: 'relay'`. Confirmar el par seleccionado con `getStats()` y audio y video bidireccionales. Repetir en una red que bloquee UDP para comprobar la alternativa TCP o TLS y registrar el transporte observado.
3. Verificar la renovación antes de la expiración, aplicar la nueva configuración y comprobar la llamada tras un reinicio ICE y una reconexión. Validar en staging el [procedimiento de reversión](TS-03-cloudflare-configuracion.md).
