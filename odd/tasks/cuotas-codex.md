# Cuotas de Codex y Copilot, y turno de modelos

Rama `feat/cuotas-codex`. Necesita Nexo Models con la orden `cuota` de suscripciones (nexo-core,
`feat/models-cuota-suscripciones`). Pruebas: `pnpm test`.

## Specs

- S1. El panel «Cuotas y modelos» enseña la cuota de Codex y Copilot, cada dato marcado como medido,
  estimado o no se puede saber. Nunca un número inventado.
- S2. Una conversación nueva usa Codex mientras la parte de cuota semanal usada no pase de la parte de
  semana transcurrida. Si la pasa, va a los gratuitos y lo dice en el chat en una frase corta.
- S3. Si Codex falla o se agota, sigue Copilot y después los gratuitos.
- S4. Un modelo elegido a mano gana siempre; fijar y vetar siguen funcionando.

## Tasks

- [x] T1. Panel · S1 · directa
- [x] T2. Turno de modelos · S2-S4 · directa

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
