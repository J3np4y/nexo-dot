# Ventana grande, textos en español y sin "Abrir diario"

Rama `feat/ventana-grande`; un solo PR, sin fusionar (publica la app). Tests: `pnpm test` (Vitest).

## Specs
- S1. Traducir los textos visibles en inglés ("Hi! What can I do for you?", `Delete "…"?`, resto). Solo la cadena. No se tocan las instrucciones del modelo.
- S2. Quitar "Abrir diario" (interfaz, estilos, pruebas y código nativo propio). No se toca el diario de Core, el de Deck ni sus datos.
- S3. "al maximizar la ventana de Dot, se convirtiera en un chat parecido a este que tiene Claude, donde las conversaciones aparezcan en la parte izquierda y pueda navegar entre ellas y el chat en el centro". Columna plegable con "Nueva conversación" y la lista, la activa marcada, visible al ampliar; chat centrado; el panel pequeño no cambia; se conserva el aviso de detener la respuesta.
- S4. Sin conflictos al actualizar: lo nuevo en archivos propios; en archivos de `upstream/main`, máximo unas 10 líneas de enganche (textos y líneas propias retiradas no cuentan). No tocar `gentle-pi`, `packages/daemon`, `model-health.ts`, `auth.ts`, `apps-service.ts`.

## Tasks
- T1 (S2) inline
- T2 (S3) inline
- T3 (S1) inline
- T4 (S4) comprobación: copia de desarrollo, simulación de actualización, PR

## Log
- L1. Encargo de la sesión «Coordinación Nexo» con la condición de Óscar: "No quiero que se creen conflictos con Dot el dia que toque actualizarlo".
- L2 (23/12). Hecho T1-T4. UI y daemon en Vitest en verde (dos pruebas del daemon fallaron una vez y pasaron al repetir), `cargo test` 630 ok, prueba en copia de desarrollo con agente simulado y datos temporales. Las pruebas de navegador (Playwright) no arrancan en este equipo: "Windows stop listener initialization failed: Reparse record path".
- L3. Enganches en archivos del original: `ChatSurface.tsx` (import y `<ConversationSidebar>`), `main.tsx` (import de la hoja). Riesgo evaluado: medium, sin revisión nativa.

## T5: traducir al compilar

Decisión de Óscar (vía «Coordinación Nexo», 23/12): "Si a lo que propones de Dot". Español sin cambiar las frases del original.

- S5. Diccionario por archivo (`packages/ui/src/i18n/es.ts`) y complemento propio de Vite sobre el árbol del código (`traducir.ts`). Las pruebas corren en inglés; `test/traducir.test.ts` falla si una entrada ya no existe, avisa de lo no traducido y comprueba el español servido.
- L4. Hecho. 282 pruebas de interfaz y suite completa en verde; el español compilado coincide frase a frase con el anterior. Enganches: `ChatSurface.tsx` 2, `main.tsx` 1, `vite.config.ts` 3.
