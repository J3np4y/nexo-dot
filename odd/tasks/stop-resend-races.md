# Dot · Stop y reenvío al iniciar una respuesta

## Specs

> Si se pulsa Stop durante el envío inicial o durante un reintento, cerrar una sola respuesta como detenida. Si llega un mensaje nuevo durante el envío de un reintento, cerrar el anterior y mostrar y responder el nuevo una sola vez. Mantener el comportamiento de la cola y del cambio de conversación.

La revisión del PR #21 añade tres comprobaciones. Un mensaje que espera un cambio se envía al chat nuevo. Si el motor resuelve un comando sin iniciar una respuesta, Stop permite enviar el siguiente mensaje. La respuesta descartada sigue fuera del historial al reabrir el chat o reiniciar el motor de Dot.

La segunda revisión añade cuatro requisitos. Un reintento con plantilla muestra una sola pregunta, con Stop o sin él. Una ventana que reconecta recibe el historial filtrado aunque el intento siga pendiente. El cambio de conversación puede avanzar al vencer el plazo de Stop sin esperar la confirmación de cancelación. Las respuestas a los mensajes de la cola se conservan en vivo y en el historial.

La tercera revisión aplica ese mismo plazo mientras el motor aún está aceptando el envío. El mensaje descartado y su respuesta quedan fuera del chat nuevo, tanto en vivo como al consultar su historial.

Si el cambio se cancela o el chat de destino desaparece, Dot avisa de que el mensaje quedó sin enviar. Si falla el primer arranque después de Stop y el motor se recupera, Dot completa el cambio y envía el mensaje pendiente una sola vez. Un cambio pedido después de ese envío puede avanzar en cuanto Dot entrega el mensaje al motor en el chat confirmado.

Encargo en `D:/NexoWorld/codex-dot-stop.md`. Rama `fix/stop-resend-races` desde `main` en `7c57eb2`.

## Tasks

- [x] Reproducir los tres fallos con el motor de pruebas antes del arreglo.
- [x] Registrar los envíos pendientes y aplazar Stop hasta que el motor pueda atenderlo.
- [x] Asociar el eco oculto con el mensaje reintentado y esperar a que termine el intento antes del siguiente envío.
- [x] Ejecutar las pruebas dirigidas, TypeScript y la suite completa.
- [x] Reproducir y corregir los tres hallazgos de la revisión del PR #21 en la misma rama.
- [x] Comprobar la persistencia del historial, la respuesta parcial anterior y una respuesta legítima a la misma pregunta.
- [x] Reproducir y corregir los cuatro hallazgos de la segunda revisión en la misma rama.
- [x] Reproducir y corregir la espera sin límite antes de que el motor acepte el envío.
- [x] Corregir el envío al chat anterior cuando falla o se cancela el cambio de conversación.
- [x] Conservar el envío pendiente durante la recuperación del motor y comprobar el orden de los cambios de chat.

## Log

- L1 · Antes del arreglo fallaron los tres casos nuevos y pasó la prueba previa. Registro local en `red.log`.
- L2 · Los casos de regresión cubren Stop durante el reintento, envío nuevo durante el reintento, Stop en el primer mensaje y cambio de conversación durante el envío. Si el motor alcanza a responder antes de recibir Stop, Dot descarta esa respuesta del chat en vivo.
- L3 · El primer pase dirigido agotó el tiempo de una prueba de conexión. El segundo pasó las 74 pruebas. TypeScript y Biome en los archivos modificados pasaron.
- L4 · La suite completa dentro del entorno aislado falló, entre otras causas, por permisos de Windows. Fuera del aislamiento, con dos trabajadores, pasó con 1.195 pruebas aprobadas y 60 omitidas.
- L5 · En `c45a663`, con las tres pruebas nuevas, se reprodujeron el envío al chat anterior, el rechazo del envío siguiente y la respuesta descartada en el historial. Fallaron las tres pruebas y pasaron las cinco anteriores (`dot-stop-review-red.log`, local).
- L6 · Los cambios de conversación se procesan en orden. Si el motor resuelve un comando directamente, se limpia la cancelación sin esperar el final de una respuesta. Dot guarda los identificadores de las entradas descartadas para excluirlas del historial al volver a abrir el chat.
- L7 · Fuera del aislamiento pasaron 100 pruebas dirigidas y se omitió una. Pasaron TypeScript, Biome en los archivos modificados y `git diff --check`.
- L8 · La suite completa de Windows, fuera del aislamiento con dos trabajadores, terminó con 1.199 pruebas aprobadas y 60 omitidas (`dot-stop-review-full.log`, local).
- L9 · Sobre `dca0a93` fallaron las cinco pruebas nuevas y pasaron las ocho anteriores de `bridge-stop.test.ts`. Las dos variantes de la plantilla cubren el reintento normal y el detenido (`dot-stop-second-review-red.log`, local).
- L10 · Dot identifica el primer mensaje del reintento por su posición y conserva la respuesta parcial del intento anterior al pulsar Stop. Aplica al leer el historial las exclusiones de entradas ya escritas. El plazo de Stop permite avanzar con el cambio de chat aunque falte la confirmación de la orden de cancelar. El descarte termina al entrar el siguiente mensaje de la cola, incluso si su texto y respuesta coinciden con los del mensaje detenido.
- L11 · Pasaron 91 pruebas dirigidas en Windows fuera del aislamiento (`dot-stop-second-review-focused.log`, local). Pasaron TypeScript, Biome en los archivos de código y pruebas modificados y `git diff --check`.
- L12 · La suite completa de Windows, fuera del aislamiento con dos trabajadores, pasó con 1.204 pruebas aprobadas y 60 omitidas (`dot-stop-second-review-full.log`, local). Biome verificó el formato de 255 archivos al aplicar las exclusiones de Git. La pasada sin esas exclusiones señaló dos JSON generados en `apps/engram-guard/target`.
- L13 · Sobre `e9aeafb`, con `stopTimeoutMs` en 40 ms, el cambio siguió bloqueado a los 500 ms mientras se retenía la aceptación (`dot-stop-third-review-red.log`, local). Con el arreglo el plazo empieza antes de la aceptación. Si vence mientras sigue pendiente, Dot descarta el envío y reemplaza el proceso del motor antes de cambiar de conversación. La prueba libera el envío retrasado y comprueba que en vivo y en el historial solo aparecen el mensaje y la respuesta legítimos del chat nuevo.
- L14 · Fuera del aislamiento pasaron 51 pruebas dirigidas y se omitió una (`dot-stop-third-review-focused.log`, local). Pasaron TypeScript, Biome en los tres archivos modificados, el formato de 255 archivos con las exclusiones de Git y `git diff --check`.
- L15 · La suite completa de Windows, fuera del aislamiento con dos trabajadores, pasó con 1.205 pruebas aprobadas y 60 omitidas (`dot-stop-third-review-full.log`, local).
- L16 · Sobre `4de7da1` fallaron los tres casos nuevos de borrado, cancelación y primer arranque fallido. Pasaron 20 pruebas, incluidas las seis combinaciones de crear o abrir un chat y enviar de inmediato, durante el arranque o mientras se espera la confirmación.
- L17 · Dot comprueba que el motor abrió el chat solicitado antes de enviar. Si la recuperación tarda demasiado, termina la espera y avisa. Las pruebas comprueban los historiales de ambos chats, el uso del mismo identificador sin duplicados y dos cambios de conversación solicitados mientras hay un envío pendiente. Pasaron 93 pruebas dirigidas y se omitió una.
- L18 · Pasaron TypeScript, Biome en los cuatro archivos de código y pruebas modificados y `git diff --check`. La suite completa de Windows, fuera del aislamiento con dos trabajadores, pasó con 1.217 pruebas aprobadas y 60 omitidas.

## Next

Revisar las correcciones en el [PR #21](https://github.com/J3np4y/nexo-dot/pull/21). El PR sigue abierto. La fusión reinstala Dot. El estado de publicación se registra en el punto 6 de la sección 7 de `NEXOWORLD-COORDINACION.md`.
