# Panel de IA en Dot: Cuotas y Modelos (fase 1)

Rama `feat/panel-cuotas`. Demo aprobada: `revision-2026-12-24/demo-cuotas.html` y `demo-modelos.html`. Pruebas: `pnpm test`, `pnpm typecheck`, `pnpm lint`.

## Specs

- S1. Un panel en Dot con pestañas «Cuotas» y «Modelos», como la demo, con colores y componentes de Dot y textos cortos en español.
- S2. Cuotas: OpenRouter medido con la clave que Dot ya usa; hora de renovación calculada de las gratis; contador de peticiones de Dot por proveedor y día (solo el número, nunca textos). Cada dato dice si es medido, estimado o si no se puede saber. Nada inventado.
- S3. Modelos: cuáles usa Dot, cuáles están apartados, y «Fijar» y «Vetar», solo entre los gratuitos.
- S4. Claude, ChatGPT y Copilot: «Sin conectar». No se conectan ni se tocan sus ajustes.
- S5. Sin tocar líneas originales de gentle-dot ni `shell.rs`. Claves nunca en pantalla, registros ni pruebas.

## Tasks

- [x] T1. Datos en el daemon (cuotas, contador, fijar y vetar) · S2-S5 · directa
- [x] T2. Pantalla · S1-S4 · directa

## Log

- L1 (24/12). Coordinación: «A Óscar le gustan las demos: adelante con un solo panel en Nexo Dot, pestañas Cuotas y Modelos, igual que en ellas. [...] Primera fase, esta noche».
- L2. El panel se engancha desde archivos propios: el botón se añade al menú «More» desde `ui/src/panel-ia/` (como `menu-esc.ts`) y la ruta `/apps/v1/panel-ia` va en `apps-service.ts`. «Vetar» y «Fijar» afectan a la elección automática; lo que Óscar elija a mano no cambia.
- L3. Pruebas escritas después del código (sin RED previo). Capturas con datos inventados en Edge. El e2e del repo no arranca desde la carpeta temporal (`Reparse record path`): sin comprobar. Un caso de `profiles-gateway.test.ts` falló una vez y pasó 3 de 3 solo.
- L4. Revisión independiente: un bloqueo (una petición cortada podía cerrar el daemon) y menores (veto del modelo en uso, conversación nueva en un vetado, título «Gratis»), corregidos. Quedan: con `NEXO_DOT_AGENT_HOME` fuera de la carpeta de datos, las peticiones de otras apps no ven fijar ni vetar; una petición con herramientas cuenta una vez.
