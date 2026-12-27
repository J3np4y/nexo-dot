# Nexo Dot

Asistente personal de escritorio con IA.

## Cómo se prueba

- `corepack pnpm test`: tests de JavaScript.
- `corepack pnpm lint`: Biome.
- `corepack pnpm typecheck`: tipos.
- `cargo test --lib` en `apps/desktop/src-tauri`: parte nativa.
- `corepack pnpm e2e`: pruebas en navegador (Playwright).
- `corepack pnpm test:real` usa un agente real y gasta cuota.

CI: `.github/workflows/windows.yml`.

Reglas comunes de Nexo: [`nexo-core/reglas`](../nexo-core/reglas/AGENTS.md).
