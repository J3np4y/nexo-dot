# Dot · Preservar el borrador durante la subida de adjuntos

## Specs

> Al terminar el envío del primer mensaje debe mantenerse lo escrito durante la subida, sin perder adjuntos nuevos o dictado ni duplicar envíos. Prueba éxito, error y reintento. Sin ampliar a Stop ni rediseño.

## Tasks

- [x] Reproducir la pérdida del borrador con una subida diferida.
- [x] Enviar solo el mensaje capturado al pulsar Enviar y conservar el borrador que llega durante la subida.
- [x] Conservar texto y archivos al fallar, y permitir reintentar sin envíos duplicados.

## Log

- L1 · Sesión 3 del plan #158 tras Hydra. Rama fix/dot-attachment-draft desde origin/main 883063b. Commit y push en rama propia, sin PR, fusión ni instalación.

- L2 · Antes de modificar el código fallaron las dos pruebas con subida diferida. En éxito se vaciaba el borrador y en error el texto nuevo quedaba unido al anterior.
- L3 · El envío captura el texto, el dictado y los archivos iniciales. La caja queda lista para el siguiente mensaje durante la subida. Si falla la subida o se rechaza el envío, el texto inicial vuelve delante del borrador nuevo, separado por un salto de línea.
- L4 · Pasaron las 40 pruebas de adjuntos y voz, TypeScript y Biome en los archivos versionados. El comando global de Biome señala dos JSON generados en apps/engram-guard/target.
- L5 · Interfaz compilada verificada con Chromium, un daemon aislado y un agente simulado. Pasaron subida diferida, archivo nuevo, error y reintento sin duplicados. La carcasa instalada quedó pendiente de validación.
- L6 · Suite completa con dos trabajadores: 1189 pruebas aprobadas, 60 omitidas. La ejecución inicial con paralelismo predeterminado agotó el tiempo de varias pruebas del daemon.
