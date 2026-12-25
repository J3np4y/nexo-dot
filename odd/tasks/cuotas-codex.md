# Cuotas de Codex y Copilot, y turno de modelos

Rama `feat/cuotas-codex`. Necesita Nexo Models con la orden `cuota` de suscripciones (nexo-core,
`feat/models-cuota-suscripciones`). Pruebas: `pnpm test`.

## Specs

- S1. El panel «Cuotas y modelos» enseña la cuota de Codex y Copilot, cada dato marcado como medido,
  estimado o no se puede saber. Nunca un número inventado.
- S2. (sustituida por S5 y S6)
- S3. (sustituida por S6)
- S4. Un modelo elegido a mano gana siempre; fijar y vetar siguen funcionando.
- S5. «pon en la lista de modelos una opcion «automatico» para que Models lo gestione y si quiero cambiar el
  modelo lo hago yo.» «Automático» es la primera entrada y la de fábrica; lo elegido a mano dura hasta volver
  a elegirla.
- S6. En «Automático», gratuitos primero; Codex, Gemini y Copilot de respaldo cuando no responden o se
  acaban, dicho en una frase corta. Groq no. El ritmo semanal solo se enseña.
- S7. «Todas las estadisticas deberian quedar reflejadas para su analisis en Models.» Por respuesta: fecha,
  app, proveedor, modelo, bien o mal y motivo, duración, tokens, herramientas y falladas, respaldo,
  automático o a mano. Solo números, tamaño limitado, resumen por modelo en el panel; si falla al escribir,
  la respuesta no se entera.
- S8. Anillo de cuota junto al nombre del modelo. «El circulo de contexto cambialo por una barra de proceso
  muy pequeña como tiene aqui claude. Y si paso el raton me diga el contexto que llevo + «/» + contexto total
  permitido por sesion.»
- S9. (Óscar, 25/12) «Cuotas y modelos» pasará a ser una ventana de Nexo Models: el panel de Dot queda como está,
  sin resumen de estadísticas. El anillo lee de Models; el contexto usado y total los da el motor, que además
  los envía con las estadísticas. Fijar y vetar se guardan en Models para todas las apps, trayendo una vez lo
  de `panel-ia.json` sin borrar el archivo.

## Tasks

- [x] T1. Panel · S1 · directa
- [x] T2. Turno de modelos (sustituido por T3) · S4 · directa
- [x] T3. «Automático» y respaldos · S4-S6 · directa
- [x] T4. Estadísticas desde el motor y resumen en el panel · S7 · directa
- [x] T5. Anillo, barra y entrada en la lista · S5, S8 · directa
- [x] T6. Datos comunes con Models · S9 · directa

## Log

- L1 (25/12). Encargo de la sesión coordinadora, aprobado por Óscar.
- L2 (25/12). Sin tocar líneas del gentle-dot original. La cuota la pide el daemon (el motor va aislado y
  no ve la sesión de Codex) y la deja en `cuotas-suscripciones.json`. El aviso del chat es un aviso de la
  ventana (nivel `warning`, el único que enseña la app), no un mensaje de la conversación: eso sí pediría
  líneas en `bridge.ts`.
- L3 (25/12). Supuestos: «a mano» cuenta desde este cambio (`aMano` en `panel-ia.json`), porque el modelo
  guardado de antes no dice quién lo puso; una vez elegido a mano, el guardado gana en las conversaciones
  nuevas y hoy no hay forma de volver al automático (por decidir con Óscar). Sin cifras de hace menos de
  30 minutos, Dot se comporta como antes.
- L4 (25/12). Óscar (por coordinación): «pon en la lista de modelos una opcion «automatico» para que Models lo
  gestione y si quiero cambiar el modelo lo hago yo. Yo empezaria haciendo la prueba de ir delegando las
  tareas a los gratis para probar hasta donde llegamos y los codex/gemini/copilot de respaldo. Todas las
  estadisticas deberian quedar reflejadas para su analisis en Models. El circulo de contexto cambialo por una
  barra de proceso muy pequeña como tiene aqui claude. Y si paso el raton me diga el contexto que llevo + «/»
  + contexto total permitido por sesion.» Sustituye el «Codex por defecto» de S2.
- L5 (25/12). Sin líneas originales: «Automático», anillo y barra se añaden desde `panel-ia/chat.ts`; el motor
  los alimenta con `engine-notes.ts`. Comprobado con el motor real contra un modelo de mentira (0 peticiones
  reales): cambia al gratuito antes del primer mensaje, escribe `chat-estado.json` y avisa a Models. Sin probar
  en la app instalada. Si la conversación ya tiene una lectura privada de una app (`inspect_app`), «Automático»
  no la saca de la cuenta propia hacia un gratuito. Gemini no está conectado en Dot: hay que conectarlo en Cuentas (si la clave es de un
  proyecto con facturación, cobraría). Límite: Dot no sabe cuándo un gratuito responde mal, solo cuando falla.
- L6 (25/12). `panel-ia.json` sigue siendo la copia local que lee el motor; Dot la iguala a Models al arrancar, cada 5
  minutos y al abrir el panel. Un cambio hecho con Models sin responder se pierde en la siguiente igualación.
