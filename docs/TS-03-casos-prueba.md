# TS-03 · Casos de prueba

## Automatizados

| Caso | Given | When | Then |
| --- | --- | --- | --- |
| ICE ausente | Realtime arranca con variables ICE vacías. | Un miembro de study solicita configuración y envía chat y SDP. | La consulta devuelve `ICE_NOT_CONFIGURED`, incluido el fallback por `webrtc:error`. Chat y señalización mantienen su contrato. |
| STUN | Hay URI STUN/STUNS con DNS, IPv4 e IPv6. | Se genera la configuración. | El elemento contiene solo `urls`; `expiresAt` es `null`. |
| TURN REST | Hay STUN, TURN, secreto ficticio y reloj fijo. | Se emite una configuración. | STUN y TURN aparecen en elementos separados. El usuario temporal, la expiración y el HMAC coinciden con el vector esperado. El secreto queda fuera del resultado. |
| Renovación | El TTL de una credencial es de 60 segundos. | Avanza el reloj y se solicita otra configuración. | Se emite una expiración posterior con otra credencial. Cuentas distintas reciben nombres temporales distintos. |
| Validación del arranque | La configuración contiene URI inválidas, usuario en URI, TURN incompleto o TTL fuera de rango. | Se analiza el entorno. | Se rechaza con mensajes que identifican la variable sin incluir su contenido. |
| Acceso desde study | Un usuario autenticado tiene membresía vigente y todavía no entró a media. | Emite `webrtc:ice-config` con un UID adicional manipulado. | Recibe un ack con credenciales derivadas de su identidad autenticada. |
| Sala inválida o sin ingreso | Un miembro o un usuario ajeno sigue fuera de study. | Consulta la sala o envía un ID inválido. | Recibe `NOT_JOINED` o `INVALID_ROOM`, respectivamente. |
| Revocación | Un socket en study pierde membresía o se revoca su token. | Emite `webrtc:ice-config`. | Recibe `FORBIDDEN` y no se emiten credenciales. |
| Abuso | Un socket agota la ráfaga o ya tiene una solicitud ICE activa. | Emite una consulta adicional. | Recibe `MEDIA_LIMIT`. |
| Concurrencia | Firebase está deliberadamente bloqueado en una consulta ICE. | El socket envía chat, sale de study o se desconecta y vuelve a ingresar. | Chat responde mientras la consulta espera, la instancia anterior no recibe configuración y el nuevo ingreso puede pedirla. |
| Regresión | Están disponibles las pruebas de TS-02 y TS-03 fase 1. | Se ejecuta la suite completa. | Pasan las 52 pruebas previas de autenticación, chat, salas, señalización, participantes, concurrencia y cierre. |

Las pruebas automatizadas usan dobles de Firebase, valores ficticios y un reloj controlado para TURN. La prueba de expiración verifica la generación del timestamp, no la política aplicada por un relay real.

## Docker y validación externa

| Caso | Given | When | Then |
| --- | --- | --- | --- |
| Smoke Docker | La imagen de producción se construyó y se usa un proyecto Firebase ficticio. | Compose inicia con un puerto interno distinto del predeterminado. | El healthcheck se pone en `healthy`, `GET /health` responde 200 y el proceso tiene UID distinto de cero. |
| Cierre | El contenedor de QA está saludable. | Compose envía SIGTERM. | El proceso termina con código 0. |
| ADC local | El ADC de prueba es un archivo ficticio con permiso 0600. | Se aplica el Compose complementario con UID/GID local. | El proceso no root puede acceder al montaje y el sistema impide abrirlo para escritura. |
| TURN real | Coturn comparte el secreto de Realtime y tiene conectividad UDP/TCP y TLS según la URI. | Un navegador autorizado solicita la configuración y recopila candidatos con política de prueba `relay`. | Aparece un candidato `relay` y una asignación en Coturn. Se rechaza una nueva asignación con credenciales vencidas. |
| Audio y video entre redes | Dos navegadores en redes distintas tienen credenciales vigentes y la integración de frontend. | Se unen a una llamada, usan TURN cuando corresponde, alternan cámara y micrófono y reconectan. | Se verifica audio y video bidireccional, selección de relay y recuperación sin conexiones huérfanas. |
| Compose integral | Frontend admite configuración pública Vite en build y los backends tienen ADC autorizado para un entorno de prueba. | Se levantan los tres servicios y se abre el frontend desde el navegador. | Las URLs son accesibles desde el host, CORS permite la UI y funcionan autenticación, chat y señalización. |

Consulta el [informe de QA](TS-03-informe-QA.md) para distinguir las verificaciones ejecutadas de las pendientes.
