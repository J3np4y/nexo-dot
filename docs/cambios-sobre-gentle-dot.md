# Cambios sobre gentle-dot (archivos del original)

Nexo Dot es una copia de [gentle-dot](https://github.com/Gentleman-Programming/gentle-dot)
(remoto `upstream`). Aquí está todo archivo **del original** que hemos cambiado o borrado, para
resolver los conflictos al actualizar. Los archivos propios (nuevos) no salen: no chocan.

Comparado con `upstream/main` en `3068908`.

## Marcas en el código

Los cambios nuevos en archivos del original van entre estas dos líneas:

    // NEXO: <motivo> — ver docs/cambios-sobre-gentle-dot.md
    // NEXO: fin

Se buscan con `git grep -n "NEXO:"`. **Los cambios anteriores al 24/12/2026 no tienen marca**: para
verlos, `git diff upstream/main -- <archivo>`.

### Bloques marcados hoy

| Archivo | Dónde | Qué hace | Si hay conflicto |
|---|---|---|---|
| `apps/desktop/src-tauri/src/lib.rs` | lista de módulos | declara `ventana` | conservar la línea |
| `apps/desktop/src-tauri/src/shell.rs` | `hide_panel`, tras `panel_spot` | guarda el sitio | volver a poner el bloque donde se anote `panel_spot` |
| `apps/desktop/src-tauri/src/shell.rs` | `set_panel_fullscreen`, al restaurar | evita que el panel crezca | ponerlo tras el `set_frame` que restaura; si el original ya lo arregla, quitarlo |
| `apps/desktop/src-tauri/src/shell.rs` | `setup`, tras `app.manage(Shell ...)` | recupera el sitio guardado | ponerlo después de crear `Shell` y antes de abrir el panel |
| `apps/desktop/src-tauri/src/shell.rs` | `RunEvent::Exit` | guarda el sitio al salir | ponerlo al principio de la salida |
| `apps/desktop/scripts/make-icon.mjs` | al final | copia el icono aprobado sobre lo que dibuja el script (menos los de estado de la bandeja) | dejar el bloque al final |
| `packages/ui/src/components/ChatSurface.tsx` | cabecera `assistant-name` | logo nuevo en vez de `DotGlyph` (y se quita su import) | volver a poner el `<img>` |
| `packages/daemon/src/bridge.ts` | imports | importa `orden-en-chat.ts` | conservar la línea |
| `packages/daemon/src/bridge.ts` | `startPrompt`, tras la respuesta del motor | enseña en el chat la orden hecha sin IA | ponerlo donde se lea `handled`; si el original ya enseña esos mensajes, quitarlo |

La lógica está en `apps/desktop/src-tauri/src/ventana.rs` (propio). El sitio se guarda en
`ventana-panel.json`, en la carpeta de datos. El tamaño del panel es fijo (420×640).

La lógica de las órdenes en el chat está en `orden-en-chat.ts` (propio): `ordenes.ts` escribe
la orden y la respuesta en la conversación, y ese archivo las lee para las ventanas abiertas.

## Cómo actualizar

1. `git fetch upstream` y, en una rama aparte, `git merge upstream/main`.
2. Resolver según el grupo del archivo (abajo).
3. `pnpm install`, `pnpm test`, `cargo test --lib` en `apps/desktop/src-tauri`, y probar la app.

## Qué cambiamos, por grupos

| Grupo | Qué y por qué | Si hay conflicto |
|---|---|---|
| Nombre (`gentle-dot` → `nexo-dot`) | textos, variables, rutas e iconos; es otra app | coger lo del original y volver a poner el nombre |
| Datos portables (`config`, `isolation`, `cli`, `daemon-claim`) | todo vive en la carpeta de Nexo | conservar nuestras rutas |
| Sin Dot flotante (`shell.rs`, `geometry.rs`, `usePanelWindow.ts`; `position.rs`, `DotSurface`, `rose/` borrados) | la Mascota es la cara | no recuperar lo borrado |
| Solo Windows (Docker, Linux, macOS, VPS, empaquetado y sus docs borrados) | no se usan | dejarlos borrados (`git rm`) |
| Español al compilar (`vite.config.ts`) | traduce sin cambiar las frases del original | conservar el complemento; frases nuevas a `i18n/es.ts` |
| Aspecto y temas (`styles.css`, `main.tsx`, componentes) | tokens de Nexo y barra lateral | aceptar el original y reponer lo nuestro |
| Modelos gratis y reintentos (`bridge`, `conversations`, `protocol`, `store`) | cambiar de modelo cuando uno falla | revisar a mano; las pruebas cubren estos casos |
| Envíos y «Stop» (`bridge`, `supervisor`, `useAttachments`) | carreras al parar, reenviar o cambiar de chat | igual; si el original ya lo arregla, quedarse con el suyo |
| Apps de Nexo y permisos (`connectors`, `mcp-proxy`, `auth`, `approval-guard`, `daemon`) | abrir apps, servicio para otras apps y lecturas privadas | revisar a mano: afecta a la seguridad |
| `vite` 8.4.5 (`packages/ui/package.json`, `pnpm-lock.yaml`) | aviso de seguridad GHSA-p4f5-76q4-ffq7 del servidor de desarrollo | quedarse con la versión más nueva, nunca por debajo de 8.4.5 |
| `Cargo.lock`, `pnpm-lock.yaml` | dependencias | coger el del original y regenerar |

## Lista completa

### Modificados (246)

- `.github/workflows/windows.yml`
- `.gitignore`
- `README.md`
- `apps/desktop/README.md`
- `apps/desktop/package.json`
- `apps/desktop/scripts/make-icon.mjs`
- `apps/desktop/src-tauri/Cargo.lock`
- `apps/desktop/src-tauri/Cargo.toml`
- `apps/desktop/src-tauri/Info.plist`
- `apps/desktop/src-tauri/build.rs`
- `apps/desktop/src-tauri/capabilities/default.json`
- `apps/desktop/src-tauri/icons/128x128.png`
- `apps/desktop/src-tauri/icons/128x128@2x.png`
- `apps/desktop/src-tauri/icons/32x32.png`
- `apps/desktop/src-tauri/icons/64x64.png`
- `apps/desktop/src-tauri/icons/icon.icns`
- `apps/desktop/src-tauri/icons/icon.ico`
- `apps/desktop/src-tauri/icons/icon.png`
- `apps/desktop/src-tauri/icons/source.png`
- `apps/desktop/src-tauri/icons/tray/linux/needs-you.png`
- `apps/desktop/src-tauri/icons/tray/linux/ready.png`
- `apps/desktop/src-tauri/icons/tray/linux/unavailable.png`
- `apps/desktop/src-tauri/icons/tray/linux/working.png`
- `apps/desktop/src-tauri/icons/tray/needs-you.png`
- `apps/desktop/src-tauri/icons/tray/needs-you@2x.png`
- `apps/desktop/src-tauri/icons/tray/ready.png`
- `apps/desktop/src-tauri/icons/tray/ready@2x.png`
- `apps/desktop/src-tauri/icons/tray/unavailable.png`
- `apps/desktop/src-tauri/icons/tray/unavailable@2x.png`
- `apps/desktop/src-tauri/icons/tray/working.png`
- `apps/desktop/src-tauri/icons/tray/working@2x.png`
- `apps/desktop/src-tauri/src/alert.rs`
- `apps/desktop/src-tauri/src/app_channel.rs`
- `apps/desktop/src-tauri/src/app_channel/windows.rs`
- `apps/desktop/src-tauri/src/computer/app.rs`
- `apps/desktop/src-tauri/src/computer/blocklist.rs`
- `apps/desktop/src-tauri/src/computer/fake.rs`
- `apps/desktop/src-tauri/src/computer/macos.rs`
- `apps/desktop/src-tauri/src/computer/mcp.rs`
- `apps/desktop/src-tauri/src/computer/mod.rs`
- `apps/desktop/src-tauri/src/computer/win.rs`
- `apps/desktop/src-tauri/src/computer/winaccess.rs`
- `apps/desktop/src-tauri/src/computer/windows.rs`
- `apps/desktop/src-tauri/src/computer/working.rs`
- `apps/desktop/src-tauri/src/config.rs`
- `apps/desktop/src-tauri/src/daemon.rs`
- `apps/desktop/src-tauri/src/daemon/launch.rs`
- `apps/desktop/src-tauri/src/daemon/windows.rs`
- `apps/desktop/src-tauri/src/daemon/windows_record.rs`
- `apps/desktop/src-tauri/src/disclaimed.rs`
- `apps/desktop/src-tauri/src/geometry.rs`
- `apps/desktop/src-tauri/src/lib.rs`
- `apps/desktop/src-tauri/src/main.rs`
- `apps/desktop/src-tauri/src/platform.rs`
- `apps/desktop/src-tauri/src/secure_store/linux.rs`
- `apps/desktop/src-tauri/src/secure_store/macos.rs`
- `apps/desktop/src-tauri/src/secure_store/mod.rs`
- `apps/desktop/src-tauri/src/secure_store/windows.rs`
- `apps/desktop/src-tauri/src/secure_store/windows_codec.rs`
- `apps/desktop/src-tauri/src/shell.rs`
- `apps/desktop/src-tauri/src/shortcut.rs`
- `apps/desktop/src-tauri/src/status.rs`
- `apps/desktop/src-tauri/src/voice/app.rs`
- `apps/desktop/src-tauri/src/voice/mod.rs`
- `apps/desktop/src-tauri/src/voice/model.rs`
- `apps/desktop/src-tauri/src/voice/parakeet.rs`
- `apps/desktop/src-tauri/src/voice/pipe.rs`
- `apps/desktop/src-tauri/tauri.conf.json`
- `apps/desktop/src-tauri/tauri.linux.conf.json`
- `apps/engram-guard/Cargo.toml`
- `apps/engram-guard/src/main.rs`
- `biome.json`
- `docs/design.md`
- `docs/gentle-shell-compatibility.md`
- `docs/install.md`
- `docs/windows-testing.md`
- `e2e/serve.ts`
- `e2e/token.ts`
- `e2e/web.spec.ts`
- `package.json`
- `packages/daemon/README.md`
- `packages/daemon/native/windows-app-channel-napi.cc`
- `packages/daemon/native/windows-app-channel-napi.h`
- `packages/daemon/native/windows-app-channel-stream.cc`
- `packages/daemon/native/windows-app-channel-stream.h`
- `packages/daemon/native/windows-app-channel.cc`
- `packages/daemon/native/windows-app-channel.h`
- `packages/daemon/native/windows-stop.cc`
- `packages/daemon/package.json`
- `packages/daemon/src/app-channel.ts`
- `packages/daemon/src/auth-helper.ts`
- `packages/daemon/src/auth.ts`
- `packages/daemon/src/bridge.ts`
- `packages/daemon/src/child-guard.ts`
- `packages/daemon/src/cli.ts`
- `packages/daemon/src/config.ts`
- `packages/daemon/src/connector-credentials.ts`
- `packages/daemon/src/connector-import.ts`
- `packages/daemon/src/connector-integrity.ts`
- `packages/daemon/src/connector-oauth.ts`
- `packages/daemon/src/connectors.ts`
- `packages/daemon/src/conversations.ts`
- `packages/daemon/src/daemon-claim.ts`
- `packages/daemon/src/daemon.ts`
- `packages/daemon/src/extensions/approval-guard.ts`
- `packages/daemon/src/identity.md`
- `packages/daemon/src/isolation.ts`
- `packages/daemon/src/mcp-proxy.ts`
- `packages/daemon/src/presentation.ts`
- `packages/daemon/src/profiles.ts`
- `packages/daemon/src/rotation.ts`
- `packages/daemon/src/runtime-build.ts`
- `packages/daemon/src/runtime.ts`
- `packages/daemon/src/secret-file.ts`
- `packages/daemon/src/secret-source.ts`
- `packages/daemon/src/supervisor.ts`
- `packages/daemon/src/uploads.ts`
- `packages/daemon/src/voice.ts`
- `packages/daemon/src/vps.ts`
- `packages/daemon/src/web-pin.ts`
- `packages/daemon/src/white-label.ts`
- `packages/daemon/test/app-channel.test.ts`
- `packages/daemon/test/approval-guard.test.ts`
- `packages/daemon/test/attachments-gateway.test.ts`
- `packages/daemon/test/auth.test.ts`
- `packages/daemon/test/bridge-history.test.ts`
- `packages/daemon/test/bridge-stop.test.ts`
- `packages/daemon/test/child-guard.test.ts`
- `packages/daemon/test/cli.test.ts`
- `packages/daemon/test/computer.test.ts`
- `packages/daemon/test/config.test.ts`
- `packages/daemon/test/connector-credentials.test.ts`
- `packages/daemon/test/connector-draft-probe.test.ts`
- `packages/daemon/test/connector-drafts.test.ts`
- `packages/daemon/test/connector-import.test.ts`
- `packages/daemon/test/connector-integrity.test.ts`
- `packages/daemon/test/connector-masking.test.ts`
- `packages/daemon/test/connector-preparation-flow.test.ts`
- `packages/daemon/test/connector-preparation.test.ts`
- `packages/daemon/test/connector-probe.test.ts`
- `packages/daemon/test/connector-secrets.test.ts`
- `packages/daemon/test/connectors-gateway.test.ts`
- `packages/daemon/test/connectors-guided.test.ts`
- `packages/daemon/test/connectors-proxy-gateway.test.ts`
- `packages/daemon/test/connectors.test.ts`
- `packages/daemon/test/conversations.test.ts`
- `packages/daemon/test/daemon-claim.test.ts`
- `packages/daemon/test/fake-app.ts`
- `packages/daemon/test/fixtures/fake-agent.ts`
- `packages/daemon/test/gateway.test.ts`
- `packages/daemon/test/helpers.ts`
- `packages/daemon/test/isolation-probe.test.ts`
- `packages/daemon/test/isolation.test.ts`
- `packages/daemon/test/mcp-proxy.test.ts`
- `packages/daemon/test/models-gateway.test.ts`
- `packages/daemon/test/private-memory.test.ts`
- `packages/daemon/test/profiles-gateway.test.ts`
- `packages/daemon/test/profiles.test.ts`
- `packages/daemon/test/real-agent.test.ts`
- `packages/daemon/test/rotation.test.ts`
- `packages/daemon/test/runtime-build.test.ts`
- `packages/daemon/test/runtime.test.ts`
- `packages/daemon/test/secret-file.test.ts`
- `packages/daemon/test/setup-lock.test.ts`
- `packages/daemon/test/startup-state.test.ts`
- `packages/daemon/test/subagent-probe.test.ts`
- `packages/daemon/test/supervisor.test.ts`
- `packages/daemon/test/support/fixture-capabilities.test.ts`
- `packages/daemon/test/support/fixture-capabilities.ts`
- `packages/daemon/test/uploads.test.ts`
- `packages/daemon/test/voice.test.ts`
- `packages/daemon/test/vps-auth-helper.test.ts`
- `packages/daemon/test/vps-gateway.test.ts`
- `packages/daemon/test/vps-root.test.ts`
- `packages/daemon/test/vps.test.ts`
- `packages/daemon/test/white-label.test.ts`
- `packages/daemon/test/windows-stop-addon.test.ts`
- `packages/protocol/package.json`
- `packages/protocol/src/index.ts`
- `packages/protocol/test/protocol.test.ts`
- `packages/ui/index.html`
- `packages/ui/package.json`
- `packages/ui/public/favicon.png`
- `packages/ui/public/favicon.svg`
- `packages/ui/src/App.tsx`
- `packages/ui/src/client.ts`
- `packages/ui/src/components/AccountsPanel.tsx`
- `packages/ui/src/components/AskCard.tsx`
- `packages/ui/src/components/ChatSurface.tsx`
- `packages/ui/src/components/Composer.tsx`
- `packages/ui/src/components/Computer.tsx`
- `packages/ui/src/components/ConnectorDraftCard.tsx`
- `packages/ui/src/components/ConnectorsPanel.tsx`
- `packages/ui/src/components/GlowSurface.tsx`
- `packages/ui/src/components/MessageList.tsx`
- `packages/ui/src/components/ModelPicker.tsx`
- `packages/ui/src/components/PinForm.tsx`
- `packages/ui/src/components/ProfilesPanel.tsx`
- `packages/ui/src/components/SettingsPanel.tsx`
- `packages/ui/src/components/VoiceModel.tsx`
- `packages/ui/src/components/icons.tsx`
- `packages/ui/src/components/types.ts`
- `packages/ui/src/desktop.ts`
- `packages/ui/src/main.tsx`
- `packages/ui/src/speech.ts`
- `packages/ui/src/store.ts`
- `packages/ui/src/styles.css`
- `packages/ui/src/uploads.ts`
- `packages/ui/src/useAttachments.ts`
- `packages/ui/src/useDot.ts`
- `packages/ui/src/usePanelWindow.ts`
- `packages/ui/src/useVoice.ts`
- `packages/ui/src/voice-language.ts`
- `packages/ui/test/accounts.test.tsx`
- `packages/ui/test/attachments.test.tsx`
- `packages/ui/test/client.test.ts`
- `packages/ui/test/components.test.tsx`
- `packages/ui/test/computer.test.tsx`
- `packages/ui/test/connectors-more.test.tsx`
- `packages/ui/test/connectors.test.tsx`
- `packages/ui/test/glow.test.tsx`
- `packages/ui/test/header.test.tsx`
- `packages/ui/test/model-picker.test.tsx`
- `packages/ui/test/pin.test.tsx`
- `packages/ui/test/profiles.test.tsx`
- `packages/ui/test/queue.test.tsx`
- `packages/ui/test/reconnect.test.tsx`
- `packages/ui/test/settings.test.tsx`
- `packages/ui/test/single-chat.test.tsx`
- `packages/ui/test/smoke.test.tsx`
- `packages/ui/test/store.test.ts`
- `packages/ui/test/switch.test.tsx`
- `packages/ui/test/voice-model.test.tsx`
- `packages/ui/test/voice.test.tsx`
- `packages/ui/test/window.test.tsx`
- `packages/ui/vite.config.ts`
- `playwright.config.ts`
- `pnpm-lock.yaml`
- `scripts/package/lib.mjs`
- `scripts/package/package-windows.mjs`
- `scripts/package/smoke-runtime.mjs`
- `scripts/package/stage-runtime.mjs`
- `scripts/package/test/lib.test.ts`
- `scripts/package/test/package-windows.test.ts`
- `scripts/package/test/stage-runtime.test.ts`
- `vitest.config.ts`

### Borrados (59)

- `.dockerignore`
- `.github/scripts/comment_guard.py`
- `.github/workflows/comment-guard.yml`
- `.github/workflows/macos.yml`
- `.github/workflows/posix.yml`
- `Dockerfile`
- `apps/desktop/src-tauri/permissions/autogenerated/rose_hidden.toml`
- `apps/desktop/src-tauri/permissions/autogenerated/set_rose_hidden.toml`
- `apps/desktop/src-tauri/src/position.rs`
- `compose.yaml`
- `docker/Caddyfile`
- `docker/apache-gentle-dot.conf`
- `docker/entrypoint.sh`
- `docker/linux-package/Dockerfile`
- `docker/linux-package/Dockerfile.check`
- `docker/linux-package/build-deb.sh`
- `docker/linux-package/cargo-check.sh`
- `docker/linux-package/check-package.sh`
- `docs/assets/brand/gentle-dot-banner.png`
- `docs/assets/brand/rose.png`
- `docs/brand/rose-animation.webm`
- `docs/brand/rose-design.html`
- `docs/brand/rose-design.png`
- `docs/brand/rose-glyph.svg`
- `docs/brand/rose-lines.svg`
- `docs/brand/rose-source.png`
- `docs/brand/tools/build-banner.mjs`
- `docs/brand/tools/build-rose-sheet.mjs`
- `docs/brand/tools/build-rose-strokes.mjs`
- `docs/brand/tools/trace_rose.py`
- `docs/deploy-vps.md`
- `docs/linux-testing.md`
- `odd/tasks/computer-working-rings.md`
- `odd/tasks/gentle-dot.md`
- `odd/tasks/gentle-shell-4-7-main-alignment.md`
- `odd/tasks/recording-followups.md`
- `odd/tasks/update-engine-stable.md`
- `packages/ui/src/components/DotSurface.tsx`
- `packages/ui/src/rose/Rose.tsx`
- `packages/ui/src/rose/strokes.ts`
- `packages/ui/test/dot.test.tsx`
- `packaging/arch/Dockerfile`
- `packaging/arch/PKGBUILD`
- `packaging/arch/build.sh`
- `scripts/linux/common.sh`
- `scripts/linux/hyprland/gentle-dot.conf`
- `scripts/linux/hyprland/gentle-dot.lua`
- `scripts/linux/setup-arch.sh`
- `scripts/linux/setup-debian.sh`
- `scripts/linux/uninstall.sh`
- `scripts/package/create-signing-identity.sh`
- `scripts/package/linux-app-smoke.mjs`
- `scripts/package/linux-cargo-check.mjs`
- `scripts/package/linux-check.mjs`
- `scripts/package/linux-lib.mjs`
- `scripts/package/package-linux.mjs`
- `scripts/package/package-mac.mjs`
- `scripts/package/test-linux/linux-lib.test.ts`
- `scripts/package/test/package-mac.test.ts`
