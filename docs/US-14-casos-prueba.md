# US-14 · Casos de prueba de compartir pantalla

## Integración automatizada del backend

Los casos usan clientes Socket.IO reales en loopback, con Firebase simulado. Los identificadores aparecen en los nombres de las pruebas de [tests/realtime.test.ts](../tests/realtime.test.ts). Salvo que el caso indique otra condición, los participantes tienen acceso vigente y ya ingresaron a estudio y multimedia.

| ID | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| US14-BE-01 | Sala nueva sin presentación | Un peer ingresa | Recibe `presentation: null` en ACK y listado. |
| US14-BE-02 | Peer autorizado y sala libre | Solicita el inicio | El ACK contiene un UUID v4 y la identidad de su sesión. |
| US14-BE-03 | Emisor y otro peer en media | El inicio se acepta | Ambos reciben el mismo estado activo. |
| US14-BE-04 | Dos peers y una presentación activa | Se conecta un tercer socket e ingresa por primera vez | El ACK y el listado contienen la presentación vigente. |
| US14-BE-05 | El presentador posee el identificador activo | Solicita el fin | El ACK y la difusión contienen `null`. |
| US14-BE-06 | Otro peer presenta | Un segundo peer solicita inicio | Recibe `SCREEN_SHARE_BUSY`. |
| US14-BE-07 | Dos peers y sala libre | Ambos solicitan el inicio en paralelo | Solo uno gana y la difusión contiene una única adquisición. |
| US14-BE-08 | Una sesión ya presenta | Repite el inicio | Conserva el identificador y no se repite la difusión. |
| US14-BE-09 | El dueño ya detuvo su presentación | Repite el stop | Recibe `null` sin otra difusión. |
| US14-BE-10 | Una presentación ajena activa | Otro peer intenta detenerla | Recibe `FORBIDDEN` y la presentación sigue vigente. |
| US14-BE-11 | Payload con sala inválida o identificador de presentación ausente o mal formado | Se solicita inicio o fin según el campo inválido | Recibe `INVALID_ROOM` o `INVALID_SCREEN_SHARE` y el estado previo se conserva. |
| US14-BE-12 | Socket autorizado solo en estudio | Solicita inicio | Recibe `MEDIA_NOT_JOINED`. |
| US14-BE-13 | Peers en dos salas y un socket solo en estudio | Se realizan cambios de presentación | Cada sala conserva estado independiente y recibe solo sus propias difusiones en media. |
| US14-BE-14 | Un presentador conectado | Se desconecta | El peer restante recibe `null` y el listado ya excluye al presentador. |
| US14-BE-15 | Un presentador conectado, con y sin saturación de cola | Emite `webrtc:leave` | Libera la presentación y puede seguir usando el chat. |
| US14-BE-16 | Un presentador conectado | Emite `room:leave` | Libera la presentación antes del listado actualizado. |
| US14-BE-17 | Presentación activa y observador de sala | Se retira membresía, se detecta revocación de token o perfil, se borra la sala o falla el observador | El dueño sale y la sala puede volver a presentar sin arrastrar el estado previo. |
| US14-BE-18 | Un presentador y otro peer | Sale el otro peer | El listado conserva la presentación sin otro evento de estado. |
| US14-BE-19 | Una verificación de inicio pendiente | El socket sale y reingresa, o se desconecta y reconecta | El resultado antiguo no modifica la nueva sesión ni produce una difusión. La cola saturada permite salir. |
| US14-BE-20 | El dueño terminó una presentación y comenzó otra | Envía el stop de la anterior | El ACK conserva la presentación nueva sin difusión adicional. |
| US14-BE-21 | Un payload con identidad o identificador suministrado por el cliente | Solicita inicio o intenta detener una presentación ajena | La identidad sigue siendo la de la sesión autenticada y la parada ajena falla. |
| US14-BE-22 | Cuatro conexiones activas | Alternan presentaciones y estados de cámara y micrófono | Cada peer mantiene ambos indicadores y recibe la secuencia de estados de pantalla. |
| US14-BE-23 | Los cuatro clientes alternan la presentación | Intercambian una oferta SDP y envían chat en cada turno | Llegan los ACK, la señal al destinatario y el mensaje persistido simulado. |
| US14-BE-24 | Se libera una presentación | Otro peer solicita el inicio | Adquiere la sala con un nuevo identificador. |
| US14-BE-25 | Servidor con presentación, sockets y observador activos | Se ejecuta el cierre | El servidor completa el cierre con la presentación activa, desconecta los sockets y libera los observadores. |
| US14-BE-26 | Una solicitud inválida sin callback | El servidor procesa el evento | El solicitante recibe el código en `webrtc:error`. |

## Validación manual pendiente

| ID | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| US14-MAN-01 | Navegadores compatibles e incompatibles, con permisos configurables | Se invoca la captura desde el control, se cancela o se deniega | El fallo se comunica y no queda captura ni presentación activa. |
| US14-MAN-02 | Dos clientes con cámara apagada o encendida y micrófono activo | Se inicia la pantalla autorizada y se detiene desde la interfaz o el navegador | El receptor ve la pantalla, se restaura la cámara según su estado previo y el audio continúa. |
| US14-MAN-03 | Varios peers y fallo de reemplazo en un sender o pérdida de un ACK | Se intenta iniciar o parar | Se reconcilia la autorización, se compensan cambios parciales y se detienen las pistas sin dejar una presentación huérfana. |
| US14-MAN-04 | Presentación activa en dispositivos y redes diferentes | Entra un peer tarde, se pierde la conexión o se expulsa al presentador | El tardío recibe pantalla, la captura se detiene al salir y el listado recupera el estado libre. Verificar el trayecto TURN y producción por separado. |
| US14-MAN-05 | Controles de presentación con teclado y lector de pantalla | Se navega, inicia, cancela y finaliza | Foco, nombre, estado y errores resultan accesibles. |
| US14-MAN-06 | Cuatro clientes con medios reales disponibles | Alternan presentaciones y cámara durante diez minutos | Se observa la continuidad audiovisual, restauración de pistas y limpieza. |
