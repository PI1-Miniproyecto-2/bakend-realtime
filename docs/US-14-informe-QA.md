# US-14 · Informe de QA

Rama `feature/US-14-compartir-pantalla`. Validación local con Node.js 22.

## Resultados

| Validación | Resultado |
| --- | --- |
| `npm run typecheck` | Aprobada. |
| `npm run build` | Aprobada. |
| `npm test` | 121 aprobadas, 0 fallidas, 0 canceladas, 0 omitidas. |
| Regresión | Las 104 pruebas de referencia se ejecutaron y aprobaron. |
| US-14 | 17 pruebas nuevas de integración cubren los 26 casos BE. |
| `git diff --check` | Aprobada. |
| `git diff --stat` y `git status -sb` | Revisados en la rama de US-14. |
| Validaciones manuales | Seis pendientes, cero ejecutadas. |

La correspondencia detallada está en [US-14-casos-prueba.md](US-14-casos-prueba.md). La suite de cuatro clientes alterna roles de presentación y estados de cámara y micrófono. Comprueba metadatos, oferta SDP y chat sobre Socket.IO local con dependencias Firebase simuladas.

## Hallazgos durante la ejecución

Se corrigió la sincronización de las pruebas nuevas de salida. El ACK del emisor puede llegar antes que el evento en otra conexión, por lo que cada listener que espera la liberación ahora consume primero la activación en ese mismo receptor. Las pruebas de expulsión masiva identifican la salida del presentador, porque también llegan salidas de otros peers. En el cierre se comprueban desconexión, liberación del observador y fin del servidor HTTP. La entrega del último paquete al navegador durante el cierre depende del transporte.

Las únicas expectativas modificadas de la suite de referencia son las cuatro comparaciones estrictas de ACK y listado inicial o tardío que ahora incluyen `presentation: null`. No se observaron defectos preexistentes en la regresión ejecutada.

## Alcance y límites

El estado de presentación se conserva en memoria en el proceso realtime. La exclusividad compite dentro de esa instancia y requiere coordinación compartida si se escala horizontalmente. La revocación de token o perfil se aplica cuando se detecta en una revalidación. El servidor confirma permisos y metadatos de presentación. Solo un cliente multimedia puede comprobar la transmisión efectiva.

Quedan pendientes la captura y restauración de pistas en navegador, permisos y compatibilidad, fallos parciales y expiración de ACK, ingreso tardío y expulsión con medios reales, accesibilidad, trayecto TURN en redes distintas, producción y la sesión audiovisual de diez minutos con cuatro clientes.
