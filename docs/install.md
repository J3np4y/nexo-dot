# Installing Nexo Dot

Nexo Dot ships as a self-contained app: it carries its own Node runtime, the assistant engine, and a fallback Engram. Nothing else needs to be installed first.

## Windows

Requirements: Windows 10 or 11, 64-bit (x64). Computer control screenshots require Windows 10 version 2004 (build 19041) or newer: excluding Nexo Dot's windows from captures requires `WDA_EXCLUDEFROMCAPTURE`.

### Install

1. Run `Nexo Dot_<version>_x64-setup.exe`.
2. The installer is not signed yet, so Windows SmartScreen may say **Windows protected your PC**. Click **More info**, then **Run anyway**. Only do this for an installer you built yourself or got from someone you trust.
3. Follow the installer. It installs for your user only, in `%LOCALAPPDATA%\Nexo Dot` (an update keeps the folder of the earlier install), with no administrator prompt. Where WebView2 is missing, it first runs Microsoft's WebView2 installer, which needs the internet. WebView2 ships with Windows 11 and most Windows 10 installs.

If Nexo Dot is running, the installer says **Nexo Dot is running! Click OK to kill it**. **OK** closes it at once, without the usual orderly quit, so quit it from the tray first.

### First open

Open **Nexo Dot** from the Start menu. The first open needs the network once: the engine installs its companion packages. The computer-control emergency stop is **Alt+Shift+Esc**. Voice input is not available on Windows yet.

### Where data lives

| What | Where |
|---|---|
| The app and its bundled runtime | the install folder, with the runtime in `runtime\` |
| Settings, conversations, logs (`daemon.log`), the engine's own files | `%USERPROFILE%\.nexo-dot\` |
| Connector secrets, encrypted for your Windows user (DPAPI) | `%LOCALAPPDATA%\dev.jenpay.nexo-dot.connectors\` |
| The window's own data (WebView2) | `%LOCALAPPDATA%\dev.jenpay.nexo-dot\` and `%APPDATA%\dev.jenpay.nexo-dot\` |
| Memory (Engram, project `nexo-dot`) | `%USERPROFILE%\.engram\`, shared with any other Engram user on this PC |
| Launch at login (when turned on) | a `Nexo Dot` value under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` |

The app's install folder never changes after install; everything it writes goes to the folders above.

`%USERPROFILE%` is the home folder Windows gives every user. If `HOME` is set (Git Bash and MSYS set it), Nexo Dot uses that folder instead, so `.nexo-dot\` is looked for there. The assistant's background process uses the same order (`HOME` first, then `USERPROFILE`), so an install that already keeps its data under `HOME` keeps finding it.

### A connector secret that cannot be read

Each connector secret is one `.bin` file in a subfolder of `%LOCALAPPDATA%\dev.jenpay.nexo-dot.connectors\`. If one of those files is damaged, or was put there by something other than Nexo Dot, that secret can no longer be read or saved again. The error says `The app's secure store refused it: the secret store failed: …` (in the app or in `%USERPROFILE%\.nexo-dot\daemon.log`), and setting the connector up again does not help. When the damaged file holds the key Nexo Dot checks your connectors with, Nexo Dot says on every start that it could not check your connectors, and the connectors that need a secret stay locked. Restarting, as that notice suggests, does not help in this case.

Nexo Dot never repairs, replaces or deletes such a file, and it never keeps the secret unencrypted instead. That is on purpose. You have to remove it yourself. The file name is a hash and Nexo Dot does not show which file is broken, so remove the whole folder:

1. Quit Nexo Dot from its tray icon (**Quit**), so it does not use the folder while you delete it.
2. Delete `%LOCALAPPDATA%\dev.jenpay.nexo-dot.connectors\`. Only your Windows user (or an administrator) can.
3. Open Nexo Dot again. This removes every connector secret, including the key that checks your connectors. On this start Nexo Dot makes a new key, so it moves `connectors.json` aside as `connectors.rejected-<time>.json` in `%USERPROFILE%\.nexo-dot\`, starts with no connectors, and says connectors were changed while it was closed. This happens even if you had no connectors, because Nexo Dot signs `connectors.json` from its first start.
4. Add your connectors again in **Connectors** and sign in again.

### Uninstall

1. Quit Nexo Dot from its tray icon (**Quit**), so the assistant and its processes stop in order.
2. Open **Settings → Apps → Installed apps**, find **Nexo Dot**, and choose **Uninstall**, or run `uninstall.exe` in the install folder. It removes the app, its Start menu and desktop shortcuts, its launch at login, and its registry entries. Like the installer, it asks to close Nexo Dot if it is still running.
3. Optional: tick **Delete the application data** in the uninstaller to remove the window's data (`%APPDATA%\dev.jenpay.nexo-dot\` and `%LOCALAPPDATA%\dev.jenpay.nexo-dot\`).
4. Optional: remove `%USERPROFILE%\.nexo-dot\` to delete settings and conversations, and `%LOCALAPPDATA%\dev.jenpay.nexo-dot.connectors\` to delete connector secrets. The uninstaller never touches these.

`%USERPROFILE%\.nexo-dot\daemon.owner` stays behind after a normal quit. It records the last launch without any authority over it. Stale records are not replaced today ([#216](https://github.com/Gentleman-Programming/gentle-dot/issues/216)), so if Nexo Dot refuses to start after a crash or a forced stop, quit it, then rename `daemon.owner`, `daemon.pid` and `.nexo-dot-daemon.lock` in `%USERPROFILE%\.nexo-dot\` aside and start it again.


## Windows

Nexo Dot targets Windows 10 and Windows 11, x86_64 (aarch64 is planned later); the runs so far are on Windows 11. There is **no packaged installer yet**: the port is in progress and several units are still pending, so today you build and run it from source. This section says how, where your data and secrets live, what does not work yet, and how to remove it. It is not a claim of parity with macOS or Linux.

Measured on Windows 11 x86_64: the app provisions `%USERPROFILE%\.nexo-dot`, starts its own daemon over the private named-pipe channel, and `GET http://127.0.0.1:4317/` answers HTTP 200; quitting exits with code 0 and takes its daemon with it. `cargo test --lib` reports 399 passed / 0 failed / 4 ignored. Everything else below is the intended behaviour a tester checks, or is marked "not yet".

### Requirements

- Windows 10 or Windows 11, x86_64. aarch64 is not supported yet.
- **Node.js 24** and **pnpm 11.5.0** (the version `package.json` pins; `corepack enable` picks it up).
- **Rust stable with the MSVC toolchain**, plus the **Visual Studio Build Tools with the "Desktop development with C++" workload** (the linker and C compiler).
- **WebView2**: Windows 11 ships it; Windows 10 gets the Evergreen Runtime if it is missing.
- **Go 1.25.10 or newer.** `pnpm install` also needs Go on Windows, because gentle-pi's postinstall builds its package-local Gentle AI binary from source there. On macOS and Linux the same postinstall downloads a pinned release archive, so this requirement is Windows-only.

### Build from source

Building the Windows installers needs Node.js 24, pnpm, Rust with the MSVC toolchain, the Visual Studio Build Tools with the "Desktop development with C++" workload, and Go 1.25.10 or newer — `pnpm install` builds gentle-pi's Gentle AI binary from source on Windows, and so does the staging step.

From the repository root:

```powershell
pnpm install
$env:NEXO_DOT_BUILD_GO = "C:\Program Files\Go\bin\go.exe"
pnpm package:windows           # add --check to verify both installers (needs 7-Zip)
```

`NEXO_DOT_BUILD_GO` must be the full path of the real `go.exe` in `GOROOT\bin`, not a Scoop or Chocolatey shim; staging refuses anything else before it downloads or writes anything. gentle-pi's postinstall builds the Gentle AI engine from source with it. Staging runs `npm install` with a fixed environment instead of yours: a scratch home, the staged Node, the Windows system folders, and the folder of that `go.exe`. Your other variables, tokens such as `GITHUB_TOKEN` included, never reach the install scripts.

`pnpm package:windows` stages the app's runtime (`build/runtime/win-x64`: Node, the assistant engine, a fallback Engram, the daemon, and the web UI), then runs the release build and writes two **self-contained** installers under `apps/desktop/src-tauri/target/release/bundle/`:

| Installer | File | Installs to | Needs |
|---|---|---|---|
| NSIS, per user | `nsis/Nexo Dot_<version>_x64-setup.exe` | `%LOCALAPPDATA%\Nexo Dot` | nothing |
| MSI, per machine | `msi/Nexo Dot_<version>_x64_en-US.msi` | `Program Files\Nexo Dot` | an administrator |

At version 0.1.0 they measure 79,267,489 bytes (75.6 MB) and 125,985,987 bytes (120.1 MB), because each carries the 317.9 MB runtime compressed. `--skip-stage` reuses a runtime staged earlier. `--check` verifies an installer before you trust it, and **installs nothing**: it extracts each payload, compares every one of the ~28,000 files against the staged runtime, checks the SHA-256 of six of them (the manifest, `node\node.exe`, `bin\pi.cmd`, `bin\engram.exe`, the daemon bundle, and the engine binary), and deletes the extractions.

The app finds its runtime in `runtime\` beside `Nexo Dot.exe` (override with `NEXO_DOT_RUNTIME_DIR`). Measured on Windows 11 x86_64 with the NSIS installer: `"Nexo Dot_0.1.0_x64-setup.exe" /S /D=<folder>` exits 0 and leaves `Nexo Dot.exe`, `runtime\` and `uninstall.exe` in that folder, with an Add/Remove Programs entry under `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Nexo Dot`; the installed `runtime\` holds all 28,273 staged files byte for byte, and running its `bin\pi.cmd`, `bin\engram.exe` and engine binary with no Go on `PATH` reports `1.0.4`, `engram 3.4.0` and `gentle-ai 4.0.0`. **The MSI was measured too**, on the same machine: it installs per machine into `Program Files\Nexo Dot` and registers `MsiExec.exe /X{AD01D81E-8C39-4D16-87A4-04BF1E8BB1A3}` under `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall`. It uninstalls from **Settings → Apps** (`MsiExec /X`) — the install before the current one was removed that way and the new one installed over it, leaving exactly one `Program Files\Nexo Dot` and one Add/Remove Programs entry — and the uninstall keeps the per-user data, so the app came back with its connectors and sign-ins: `%LOCALAPPDATA%\dev.jenpay.nexo-dot.connectors\` and `%USERPROFILE%\.nexo-dot` are not the installer's to delete. It also writes `HKCU\Software\Gentleman Programming\Nexo Dot` (`InstallDir` and the three shortcut flags).

**Git is needed by two engine features, not by the app.** The app hands its daemon — and through it the engine — a fixed `PATH`: the runtime's own `bin` and `node\bin` folders first, so the packaged Node wins, then Git's folder, then `%SystemRoot%\system32` and `%SystemRoot%`. Windows keeps `git.exe` outside those system folders, so the app resolves it once at launch: `where.exe git` first, preferring an answer in Git's own `cmd` folder (because `…\Git\mingw64\bin` also carries an MSYS `curl.exe` that would shadow the Windows one), then `%ProgramFiles%\Git\cmd`, `%ProgramFiles(x86)%\Git\cmd`, `%ProgramFiles%\Git\bin` and `%LOCALAPPDATA%\Programs\Git\cmd` when the executable is really there. Without Git the app still starts: the engine's setup reports `missing dependencies: git`, and RDD's review mode and the skill registry report themselves unavailable instead of writing.

**The installers are not signed** — there is no code-signing identity in this project yet — so Windows shows its "unrecognized app" warning.

`pnpm --filter @nexo-dot/desktop build` still works and is a plain release build: it writes the same two installers, but **they do not carry the runtime**, which is what [docs/windows-testing.md](windows-testing.md) uses.

You can also run the built app directly: `apps/desktop/src-tauri/target/release/nexo-dot.exe`.

### Where data lives

| What | Where |
|---|---|
| Settings, conversations, logs (`daemon.log`), the access key (`token`), the engine's own home and workspace | `%USERPROFILE%\.nexo-dot` |
| Connector secrets, one DPAPI-protected file each | `%LOCALAPPDATA%\dev.jenpay.nexo-dot.connectors\` |
| The installed app and its runtime (only if you used an installer) | `%LOCALAPPDATA%\Nexo Dot` (NSIS, per user) or `Program Files\Nexo Dot` (MSI, per machine) |
| Installer output (build only) | `apps/desktop/src-tauri/target/release/bundle/` |

The app itself never changes after it is built; everything it writes goes to the folders above.

### Panel shortcut and launch at login

The panel opens with the global shortcut **`Ctrl+Alt+Space`**. macOS and Linux keep `Alt+Space`, which is Windows' window-menu key and a poor default for a global hotkey (it would take that menu away from every app). Change it in the panel's Settings or as `shortcut` in `config.json`; **Launch at login** in the tray menu registers the app as **`Nexo Dot`** under the Windows `Run` key — normally `HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Run`, or `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Run` when the app runs with administrator rights, which starts it for every user.

### Memory

The assistant remembers things in your own Engram. Turn on **Private memory** in the panel's Settings to give it a memory of its own instead: it keeps its memories under `%USERPROFILE%\.nexo-dot\home\.engram`, starts empty, and never reads or writes your own Engram. The choice is saved as `"memory": "shared"` or `"memory": "private"` in `config.json`, and changing it in Settings restarts the assistant so the engine starts in the new mode.

**When the assistant may not touch memory, it says so instead of failing.** The memory providers reach a store only by running the program `ENGRAM_BIN` names, so a program that refuses — print a notice, exit `78`, touch nothing — is what stops them before any store is opened, created or migrated. The runtime carries that program as a real executable, `bin\engram-guard.exe` (the POSIX one ships as a `#!/bin/sh` script, which Windows has no interpreter for: the notice then said the binary "could not be found" for a file that was right there). If `ENGRAM_BIN` points at something this platform cannot start, the app gives the engine its own guard instead and writes one line in `daemon.log` saying so; a path that does not exist is left alone, because the provider names that defect better than a refusal would.

### Connector secrets and the Windows limit

On Windows, connector secrets (tokens, client secrets, imported header and environment values, and OAuth sign-ins) live in files the app owns under `%LOCALAPPDATA%\dev.jenpay.nexo-dot.connectors\`, one file per secret. Inside it is a subfolder named by a hash, and in that subfolder each secret is a `<64 hex digits>.bin` file whose name is a SHA-256 hash of the connector's secret id, so a file name does not say which secret it holds (the subfolder also holds a `namespace.lock` file the app uses to keep a second copy of itself out). Each file is written with `CryptProtectData` and read with `CryptUnprotectData` at the default user scope (never `CRYPTPROTECT_LOCAL_MACHINE`), is bound to its id, and is replaced atomically. The Windows Credential Manager is deliberately not used: a generic credential's blob is capped at 2560 bytes, and the daemon keeps a sign-in as one JSON secret that already measures 2744 bytes for a Microsoft-backed connector before any token exists.

**Limit on Windows:** any process running as the same user — the agent's shell included — can read these secrets, exactly as the Linux limit above states for the Secret Service. DPAPI's documented scope is "only the same user account on the same machine". Deleting `%LOCALAPPDATA%\dev.jenpay.nexo-dot.connectors\` clears every connector secret, as the steps under *A connector secret that cannot be read* and *Uninstall* above describe. The honest ceiling is the same as everywhere else in this family: neither a DPAPI file nor a Credential Manager item protects against other applications running in the same userspace (Electron documents this for Windows in as many words). Chrome's App-Bound Encryption — a SYSTEM COM broker that validates the calling executable — is the state of the art and is **not** implemented here. One more DPAPI property worth knowing: it derives its keys from your Windows account, so if an administrator resets your password (rather than you changing it), previously protected data may become unreadable unless a recovery agent or a DPAPI backup key is in place.

### What does not work yet on Windows

The port is incomplete on purpose. Each item names the unit that carries it.

- **Connectors that need a secret or an approval work over the private channel** (W7). The app hands the daemon its end of the private channel as fd 3 through a native handle-inheritance launch (stop record and owner record written before the child executes), so a daemon the app did not start is refused rather than answered. A connector that needs a secret asks for it in the app and the value reaches the daemon over that channel; a connector whose secret is missing fails closed rather than falling back to a file.
- **Voice** (W12) and **computer control** (W13, macOS-only today) are not available.
- **The panel's blur is gated and unverified** (W8d): the app asks for `Mica` only on Windows 11 (build ≥ 22000) with transparency effects on, a local session, and DWM composition on; otherwise the panel is opaque. Tauri gives no readback, so the blur can still silently fail even when those facts hold — the gate is the mitigation, and confirming it is the tester's visual check in [docs/windows-testing.md](windows-testing.md).

Nothing else in the Windows install path is missing: the self-contained installer is built by `pnpm package:windows` (W11), its payload is verified, and the engine it carries is the project's own Go SumDB source build of the pinned Gentle AI module — unsigned, hash-pinned in `integrity.json`, and not an upstream release asset, because upstream stopped publishing unsigned Windows builds.

For a step-by-step tester checklist, see [docs/windows-testing.md](windows-testing.md).

### Uninstall

1. Quit Nexo Dot from the tray.
2. If you built from source, delete the folder you built or the built app; if you installed one of the installers, remove **Nexo Dot** from **Settings → Apps → Installed apps** (the NSIS installer writes its own `uninstall.exe` next to the app as well).
3. Optional: delete `%USERPROFILE%\.nexo-dot` to remove settings and conversations.
4. Optional: quit Nexo Dot, then delete `%LOCALAPPDATA%\dev.jenpay.nexo-dot.connectors\` to remove every connector secret. Neither a source build nor the uninstallers touch it. Do not delete `%LOCALAPPDATA%\Nexo Dot` for this: that is where the NSIS installer puts the app itself.

The NSIS uninstaller removes the app folder and its Add/Remove Programs entry, but leaves an empty `HKCU\Software\Gentleman Programming\Nexo Dot` key behind — that is Tauri's installer template, not this app. Deleting it is optional.

### For developers

**Line endings after switching branches.** `.gitattributes` (`* text=auto eol=lf`) heals a fresh clone, but an existing Windows checkout that switches branches keeps CRLF on files that are identical between the branches, and `biome check` then reports around 178 errors that are only line endings. The fix is to renormalize the tracked files:

```sh
git add --renormalize .
git diff --stat   # must stay empty
```

**A cold build that fails inside a dependency.** A cold build can fail inside a dependency's build script with a silent `cl.exe` exit code 2 and empty stderr. That is a missing Windows SDK include path (`stddef.h`), not a defect in this repository. The workaround that worked is a `.bat` that sets `INCLUDE` and `LIB` explicitly before the build; a Developer Command Prompt through `vcvars64.bat` does not run well from git-bash.
