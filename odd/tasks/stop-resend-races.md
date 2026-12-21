# Dot · Stop y reenvío al iniciar una respuesta

## Specs

> Si se pulsa Stop durante el envío inicial o durante un reintento, cerrar una sola respuesta como detenida. Si llega un mensaje nuevo durante el envío de un reintento, cerrar el anterior y mostrar y responder el nuevo una sola vez. Mantener el comportamiento de la cola y del cambio de conversación.

La revisión del PR #21 añade tres comprobaciones. Un mensaje que espera un cambio se envía al chat nuevo. Si el motor resuelve un comando sin iniciar una respuesta, Stop permite enviar el siguiente mensaje. La respuesta descartada sigue fuera del historial al reabrir el chat o reiniciar el motor de Dot.

Encargo en `D:/NexoWorld/codex-dot-stop.md`. Rama `fix/stop-resend-races` desde `main` en `7c57eb2`.

## Tasks

- [x] Reproducir los tres fallos con el motor de pruebas antes del arreglo.
- [x] Registrar los envíos pendientes y aplazar Stop hasta que el motor pueda atenderlo.
- [x] Asociar el eco oculto con el mensaje reintentado y esperar a que termine el intento antes del siguiente envío.
- [x] Ejecutar las pruebas dirigidas, TypeScript y la suite completa.
- [x] Reproducir y corregir los tres hallazgos de la revisión del PR #21 en la misma rama.
- [x] Comprobar la persistencia del historial, la respuesta parcial anterior y una respuesta legítima a la misma pregunta.

## Log

- L1 · Antes del arreglo fallaron los tres casos nuevos y pasó la prueba previa. Registro local en `red.log`.
- L2 · Los casos de regresión cubren Stop durante el reintento, envío nuevo durante el reintento, Stop en el primer mensaje y cambio de conversación durante el envío. Si el motor alcanza a responder antes de recibir Stop, Dot descarta esa respuesta del chat en vivo.
- L3 · El primer pase dirigido agotó el tiempo de una prueba de conexión. El segundo pasó las 74 pruebas. TypeScript y Biome en los archivos modificados pasaron.
- L4 · La suite completa dentro del entorno aislado falló, entre otras causas, por permisos de Windows. Fuera del aislamiento, con dos trabajadores, pasó con 1.195 pruebas aprobadas y 60 omitidas.
- L5 · En `c45a663`, con las tres pruebas nuevas, se reprodujeron el envío al chat anterior, el rechazo del envío siguiente y la respuesta descartada en el historial. Fallaron las tres pruebas y pasaron las cinco anteriores (`dot-stop-review-red.log`, local).
- L6 · Los cambios de conversación se procesan en orden. Si el motor resuelve un comando directamente, se limpia la cancelación sin esperar el final de una respuesta. Dot guarda los identificadores de las entradas descartadas para excluirlas del historial al volver a abrir el chat.
- L7 · Fuera del aislamiento pasaron 100 pruebas dirigidas y se omitió una. Pasaron TypeScript, Biome en los archivos modificados y `git diff --check`.
- L8 · La suite completa de Windows, fuera del aislamiento con dos trabajadores, terminó con 1.199 pruebas aprobadas y 60 omitidas (`dot-stop-review-full.log`, local).

## Next

Revisar las correcciones en el [PR #21](https://github.com/J3np4y/nexo-dot/pull/21). La fusión reinstala Dot. El estado de publicación se registra en el punto 6 de la sección 7 de `NEXOWORLD-COORDINACION.md`.
