# US-13 · Informe de QA

Rama `feature/US-13-controles-microfono-camara`. Validación local con Node.js 22.23.5.

## Alcance y resultados

| Validación | Resultado |
| --- | --- |
| `npm run typecheck` | Aprobada. |
| `npm run build` | Aprobada. |
| `npm test` | 104 aprobadas, 0 fallidas, 0 canceladas y 0 omitidas. |
| Casos automatizados de US-13 | 15 de 15 aprobados, cubiertos por siete pruebas de integración que forman parte de las 104. |
| Casos manuales de US-13 | 0 ejecutados y 5 pendientes. |
| `git diff --check` | Aprobada. |
| `git status -sb` y `git diff --stat` | Revisados. Los cambios de la historia se limitan a pruebas y documentación. |

Los casos y su correspondencia con las pruebas están en [US-13-casos-prueba.md](US-13-casos-prueba.md). La suite verifica el contrato y la conservación del estado por sala y peer, incluida la difusión, el ingreso tardío, los cambios consecutivos y la reconexión. También ejecuta la regresión existente de autenticación, estudio, chat, historial, señalización e ICE.

## Defectos y limitaciones

No se observaron defectos productivos de US-13 ni fallos preexistentes en la suite ejecutada. El primer intento de `npm test` se detuvo por `EPERM` al abrir el socket IPC de `tsx` dentro del sandbox. El reintento con permisos para sockets locales ejecutó la suite completa sin cambios en la aplicación ni en el script de pruebas.

Las pruebas de integración usan sockets locales y dependencias Firebase simuladas. Quedan pendientes controles de audio y video reales, manejo de permisos y dispositivos en navegador, accesibilidad y sincronización en producción con distintos dispositivos y redes. El resultado automatizado acredita el comportamiento del contrato backend.
