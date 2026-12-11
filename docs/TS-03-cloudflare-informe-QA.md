# TS-03 · Informe QA de Cloudflare TURN

Rama `feature/TS-03-cloudflare-turn`. Cierre de QA del 11 de diciembre de 2026.

| Verificación | Resultado confirmado |
| --- | --- |
| Suite automatizada tras actualizar dependencias | 100/100 aprobadas, 0 fallidas, 0 canceladas y 0 omitidas. |
| TypeScript y build | Ambos exitosos. |
| API real de Cloudflare TURN | HTTP 201 en la emisión de credenciales ICE. |
| Integración real Firebase–Realtime–Cloudflare | 8/8 aprobadas. |
| Simulaciones de la herramienta privada de QA | 14/14 aprobadas. |
| Retransmisión funcional real TURN | 6/6 aprobadas el 11 de diciembre de 2026. |

## Retransmisión funcional TURN

| Transporte | Puerto | Conexión ICE | Retorno | Resultado |
| --- | --- | --- | --- | --- |
| UDP | 3478 | 556 ms | 28 ms | GO |
| TCP | 3478 | 264 ms | 26 ms | GO |
| TLS | 5349 | 262 ms | 29 ms | GO |
| UDP | 443 | 223 ms | 25 ms | GO |
| TCP | 80 | 252 ms | 25 ms | GO |
| TLS | 443 | 259 ms | 28 ms | GO |

Cada modalidad confirmó el envío, la recepción y el ACK de 100 mensajes A → B y 1 mensaje B → A, el par seleccionado `relay/relay`, el `relayProtocol` correspondiente al transporte solicitado y la limpieza de recursos WebRTC. En total se registraron **606 mensajes enviados, 606 recibidos y 606 ACK**.

Las pruebas usaron DataChannel entre dos instancias de `RTCPeerConnection` en el mismo navegador. Audio, video y comunicación entre dispositivos o redes diferentes quedaron fuera del alcance de estas pruebas.

## Incidencias de recolección ICE

- La última ejecución de recolección aislada obtuvo 5/6 casos GO. UDP 443 agotó el plazo sin candidatos `relay` y aprobó su prueba funcional posterior.
- UDP 3478 obtuvo un candidato `relay` y la fase de gathering quedó incompleta al vencer el plazo.
- Una ejecución anterior obtuvo 6/6 asignaciones TURN aprobadas.

## Auditoría de seguridad

| Alcance | Momento | Total | Moderadas | Altas |
| --- | --- | --- | --- | --- |
| Producción | Antes de la actualización | 12 | 8 | 4 |
| Producción | Tras la actualización compatible y `npm ci` | 8 | 8 | 0 |
| Árbol completo con dependencias de desarrollo | Tras la actualización | 11 | 8 | 3 |

La suite posterior a la actualización aprobó las 100 pruebas.

### Deuda técnica pendiente de aceptación por el equipo

- Tratar las vulnerabilidades moderadas de producción relacionadas con `uuid` y Firebase Admin.
- Revisar las tres alertas altas restantes del árbol completo de dependencias.
- Evaluar una actualización mayor de Firebase Admin.

## Decisión

**GO funcional para la integración local con Cloudflare TURN. GO para revisión por pares y preparación del despliegue.**

Queda pendiente verificar el nuevo proveedor Cloudflare desde el servicio Render de producción y validar videollamadas reales entre dispositivos y redes diferentes. El equipo debe aceptar la deuda técnica de seguridad. Consulta los [casos de prueba](TS-03-cloudflare-casos-prueba.md).
