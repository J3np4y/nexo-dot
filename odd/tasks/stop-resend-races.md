# Dot · Stop y reenvío al iniciar una respuesta

## Specs

> Si se pulsa Stop durante el envío inicial o durante un reintento, cerrar una sola respuesta como detenida. Si llega un mensaje nuevo durante el envío de un reintento, cerrar el anterior y mostrar y responder el nuevo una sola vez. Mantener el comportamiento de la cola y del cambio de conversación.

Encargo en `D:/NexoWorld/codex-dot-stop.md`. Rama `fix/stop-resend-races` desde `main` en `7c57eb2`.

## Tasks

- [x] Reproducir los tres fallos con el motor de pruebas antes del arreglo.
- [x] Registrar los envíos pendientes y aplazar Stop hasta que el motor pueda atenderlo.
- [x] Asociar el eco oculto con el mensaje reintentado y esperar a que termine el intento antes del siguiente envío.
- [x] Ejecutar las pruebas dirigidas, TypeScript y la suite completa.

## Log

- L1 · Antes del arreglo fallaron los tres casos nuevos y pasó la prueba previa. Registro local en `red.log`.
- L2 · Los casos de regresión cubren Stop durante el reintento, envío nuevo durante el reintento, Stop en el primer mensaje y cambio de conversación durante el envío. Si el motor alcanza a responder antes de recibir Stop, Dot descarta esa respuesta del chat en vivo.
- L3 · El primer pase dirigido agotó el tiempo de una prueba de conexión. El segundo pasó las 74 pruebas. TypeScript y Biome en los archivos modificados pasaron.
- L4 · La suite completa dentro del entorno aislado falló, entre otras causas, por permisos de Windows. Fuera del aislamiento, con dos trabajadores, pasó con 1.195 pruebas aprobadas y 60 omitidas.

## Next

Revisar el PR de `fix/stop-resend-races` antes de fusionar. La fusión reinstala Dot. El enlace y el estado de publicación se registran en el punto 6 de la sección 7 de `NEXOWORLD-COORDINACION.md`.
