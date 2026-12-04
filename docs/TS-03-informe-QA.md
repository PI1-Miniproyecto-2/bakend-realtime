# TS-03 · Informe QA

Fecha de validación local: 4 de diciembre de 2026. Base de comparación: `1b8b7b7`.

**GO para revisión del segundo commit. NO-GO para producción** hasta validar la integración de frontend, Firebase y TURN en un entorno autorizado, completar el Compose integral y evaluar las alertas de dependencias.

| Comprobación | Resultado observado |
| --- | --- |
| `npm run typecheck` y `npm run build` | Aprobadas. |
| `npm test` | 67 aprobadas, 0 fallidas, 0 omitidas. Se conservaron 21 pruebas anteriores a WebRTC y 31 de la fase 1. Se agregaron 7 de entorno y emisión ICE y 8 de integración Socket.IO. |
| `git diff --check` | Sin incidencias de espacios. |
| `git rev-list --count main..HEAD` | 1. |
| `docker compose config --quiet` | Aprobada para el servicio base y para el complemento ADC con variables ficticias. |
| `docker compose build` | Imagen de producción construida con Node.js 22, `npm ci`, compilación TypeScript y poda de dependencias de desarrollo. |
| Inicio y healthcheck | Proyecto aislado `ts03-fase2-qa`. Puerto interno 43872 y puerto local 43871. Estado `healthy`, `GET /health` respondió `{"status":"ok"}` y el proceso se ejecutó como `node`, UID 1000. |
| SIGTERM | `docker compose stop` terminó el proceso con código 0. Se retiraron el contenedor y la red de QA. |
| ADC en Docker | Un archivo temporal ficticio con acceso privado fue legible por el UID no root. El montaje rechazó la apertura en escritura. |
| Firebase real, Coturn y audio/video entre redes | Pendiente. Las pruebas de sockets y del vector HMAC no comprueban una asignación TURN ni tráfico multimedia. |
| Compose integral de API, Realtime y frontend | Pendiente de cambios coordinados en el build y la configuración pública Vite del repositorio frontend. |

El smoke de Docker utilizó un identificador Firebase ficticio y no montó credenciales reales. `/health` comprueba el proceso HTTP. El montaje ADC se validó por separado y no se usó para autenticarse.

## Dependencias

TS-02 registró ocho alertas moderadas en la cadena transitiva de `uuid` bajo Firebase Admin. Durante este build, npm reportó **14 alertas al instalar (8 moderadas y 6 altas)** y **12 después de la poda (8 moderadas y 4 altas)**. Los conteos corresponden a esta ejecución. El build no identificó individualmente las alertas nuevas y no se alteraron versiones ni el archivo de bloqueo. Queda pendiente revisar aplicabilidad, versiones compatibles y mitigaciones antes del GO de producción. [Informe de QA anterior](TS-02-informe-QA.md) · [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq)

## Siguientes verificaciones

Ejecutar los escenarios de asignación TURN real, expiración, reconexión y comunicación entre redes. Verificar luego el arranque de los tres servicios y la configuración pública del navegador. [Casos de prueba](TS-03-casos-prueba.md) · [Guía ICE y Docker](TS-03-configuracion-ice-docker.md)
