# US-13 · Casos de prueba de micrófono y cámara

## Integración automatizada del backend

Todos los casos usan HTTP y Socket.IO reales en loopback con Firebase simulado. El tipo de cada caso de esta tabla es **integración automatizada del backend**. Las precondiciones comunes son servidor iniciado, usuarios autenticados con perfil válido y acceso a las salas indicadas.

| Identificador | Criterio de aceptación | Precondiciones específicas | Dado | Cuando | Entonces | Resultado esperado |
| --- | --- | --- | --- | --- | --- | --- |
| US13-BE-01 | Iniciar con ambos controles apagados | Propietario en estudio | Un socket sin sesión multimedia | Ingresa a la llamada | Recibe el estado inicial en ACK y listado | Ambos booleanos son `false`. |
| US13-BE-02 | Activar micrófono | Dos peers en media | Micrófono apagado y cámara apagada | El emisor activa micrófono | Ambos reciben el estado y el listado lo conserva | ACK exitoso y par micrófono/cámara `true/false`. |
| US13-BE-03 | Desactivar micrófono | Dos peers en media | Micrófono encendido y cámara apagada | El emisor apaga micrófono | Ambos reciben el estado y el listado lo conserva | ACK exitoso y par `false/false`. |
| US13-BE-04 | Activar cámara | Dos peers en media | Ambos controles apagados | El emisor activa cámara | Ambos reciben el estado y el listado lo conserva | ACK exitoso y par `false/true`. |
| US13-BE-05 | Desactivar cámara | Dos peers en media | Ambos controles encendidos | El emisor apaga cámara | Ambos reciben el estado y el listado lo conserva | ACK exitoso y par `true/false`. |
| US13-BE-06 | Cambiar cada control de forma independiente | Dos peers en media | Un estado publicado por el emisor | Alterna un control a la vez | Cada evento y listado refleja el par completo | El otro control conserva su valor al cambiar cada uno. |
| US13-BE-07 | Recuperar estados al ingresar tarde | Dos peers activos con estados distintos | Un tercer socket nuevo | Se conecta, entra a estudio e ingresa a media | Obtiene los dos estados previos en ACK y listado | Los tres peers aparecen con estados correctos. |
| US13-BE-08 | Conservar orden y estado final | Dos peers en media | Una secuencia de tres estados | El emisor los envía sin esperar ACK entre ellos | El receptor observa la secuencia exacta | Tres ACK exitosos y último estado en el listado. |
| US13-BE-09 | Aislar difusiones por sala | Emisor y receptor en A, un socket solo en estudio A y otro en media B | Suscriptores en ambas salas | Se cambia un estado de A | El evento llega al peer de media A | Cero difusiones fuera de media A y listado B intacto. |
| US13-BE-10 | Exigir sesión multimedia | Usuario autorizado que solo ingresó a estudio | Un socket sin sesión media | Envía un estado válido | El servidor rechaza la operación | `MEDIA_NOT_JOINED` y listado de la llamada intacto. |
| US13-BE-11 | Validar ambos booleanos | Dos peers en media | Cada campo se invalida u omite por separado | Se envían cuatro variantes | Cada solicitud falla | `INVALID_MEDIA_STATE`, sin difusiones ni cambios. |
| US13-BE-12 | Derivar identidad del socket | Dos peers en media | Un payload con UID y peerId de otro participante | El emisor publica el estado | El evento se atribuye al emisor autenticado | ACK exitoso, solo cambia su propio registro. |
| US13-BE-13 | Separar pestañas del mismo UID | Dos pestañas autenticadas con el mismo UID | Cada pestaña tiene su propio peerId | Publican estados diferentes | Los eventos y el listado distinguen ambas | Cada registro conserva su propio par. |
| US13-BE-14 | Reiniciar y publicar tras reconectar | Peer con ambos estados encendidos | Una desconexión observada por otro peer | El cliente reconecta, ingresa y publica | El peer antiguo desaparece y el nuevo inicia apagado | Nuevo peerId y ACK, difusión y listado coherentes tras publicar. |
| US13-BE-15 | Conservar llamada y estudio | Dos peers en estudio y media | Un peer activo | Alterna los controles y envía chat | La llamada conserva su registro y el chat acepta el envío | Ninguna salida multimedia y mismo peerId en el listado. |

US13-BE-01 reutiliza `WebRTC admite al propietario y publica el listado inicial`. US13-BE-09, 10 y 12 amplían la prueba de difusión exclusiva en media e identidad derivada del socket. US13-BE-14 amplía la prueba existente de limpieza y nuevo peerId. Los demás casos se agrupan por flujo en las pruebas etiquetadas en `tests/realtime.test.ts`.

## Validación manual pendiente

| Identificador | Criterio de aceptación | Tipo | Precondiciones | Dado | Cuando | Entonces | Resultado esperado |
| --- | --- | --- | --- | --- | --- | --- | --- |
| US13-MAN-01 | Silenciar y reactivar el micrófono | Navegador, audio real | Dos navegadores autorizados y un micrófono | Llamada activa con audio | Se silencia y se reactiva el micrófono | Se prueban audio e indicador en el otro cliente | El audio se interrumpe y vuelve sin perder la llamada. |
| US13-MAN-02 | Apagar y reactivar cámara | Navegador, video real | Dos navegadores autorizados y una cámara | Llamada activa con video | Se apaga y se reactiva la cámara | Se comprueban imagen e indicador remotos | La imagen deja de transmitirse y vuelve sin perder la llamada. |
| US13-MAN-03 | Manejar permisos y dispositivos ausentes | Navegador | Permiso configurable o dispositivo desconectable | Un usuario intenta usar un dispositivo indisponible | Deniega permiso o pierde la pista | El control refleja el fallo y el peer recibe el estado efectivo | El dispositivo figura apagado. |
| US13-MAN-04 | Accionar e identificar los controles | Accesibilidad en navegador | Teclado y lector de pantalla | Una llamada con los controles visibles | Se navega y activa cada control | Se comprueban foco, nombre y estado anunciado | Los controles se operan y su estado es identificable. |
| US13-MAN-05 | Sincronizar en producción | Producción, dos dispositivos y redes | Versión desplegada, Firebase e ICE operativos | Dos peers conectados y un tercero disponible | Se alternan estados, entra el tercero y un peer reconecta | Se cotejan pistas, indicadores y estados después del ingreso | Estado correcto para todos los peers y llamada operativa. |
