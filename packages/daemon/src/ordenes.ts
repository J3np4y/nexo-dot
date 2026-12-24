/**
 * Simple orders ("abre Hydra", "pausa la música", "sube el volumen") are done at once and without a
 * model. An extension in Dot's own engine home answers them before the model sees them; anything it
 * is not sure about goes to the model as always. Plain text for the same reason as free-model.ts.
 * Music orders go to Wave's own player first, then to whatever else Windows is playing.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { nexoRoot } from "./nexo-secrets.ts";

const FILE = "nexo-dot-ordenes.ts";

const source = (root: string) => String.raw`// Written by Nexo Dot at every start.
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const ROOT = ${JSON.stringify(root)};
// Never Nexo Home (the house), nor Dot itself.
const NUNCA = new Set(["homehub", "dot"]);
// By full path: the engine's PATH does not always have PowerShell.
const POWERSHELL = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const WAVE = join(ROOT, "apps", "wave", "datos");

const PAUSA = [
	"Add-Type -AssemblyName System.Runtime.WindowsRuntime",
	"$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' })[0]",
	"function Wait-Op($op, $type) { $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); [void]$task.Wait(5000); $task.Result }",
	"$manager = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]",
	"$session = (Wait-Op ($manager::RequestAsync()) $manager).GetCurrentSession()",
];

// Asks Windows to pause or play, never to toggle: "pausa" must not start a paused song.
const medios = (orden) => [...PAUSA, "if (-not $session -or -not (Wait-Op ($session." + orden + "()) ([bool]))) { exit 3 }"].join("; ");
// The volume keys, five steps of 2 %.
const volumen = (tecla) => "$w = New-Object -ComObject WScript.Shell; 1..5 | ForEach-Object { $w.SendKeys([string][char]" + tecla + ") }";

const PAUSAR = /^(pausa|pausar|para|deten) (la )?musica$/;
const SEGUIR = /^(reanuda|continua|sigue con) (la )?musica$/;
const QUE_SUENA = /^que (musica |cancion )?(suena|esta sonando)( ahora)?$/;
const VOLUMEN = [
	[/^(sube|subir) (el )?volumen$/, volumen(175), "Volumen subido."],
	[/^(baja|bajar) (el )?volumen$/, volumen(174), "Volumen bajado."],
];

const limpiar = (texto) =>
	texto
		.toLowerCase()
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.replace(/[¡!¿?.]/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^por favor,? /, "")
		.replace(/,? por favor$/, "");

const real = {
	powershell: (script) =>
		promisify(execFile)(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", script], {
			timeout: 10000,
			windowsHide: true,
		}),
	// One order to Wave's player, as its own window talks to it; undefined when Wave is not open.
	wave: async (cmd) => {
		let port, token;
		try {
			port = JSON.parse(readFileSync(join(WAVE, "run", "player.json"), "utf8")).port;
			token = readFileSync(join(WAVE, "token"), "utf8").trim();
		} catch {
			return;
		}
		return new Promise((resolve) => {
			const socket = new WebSocket("ws://127.0.0.1:" + port + "/ws");
			const fin = (estado) => {
				clearTimeout(limite);
				socket.close();
				resolve(estado);
			};
			const limite = setTimeout(fin, 2000);
			let saludado = false;
			socket.onopen = () => socket.send(JSON.stringify({ type: "hello", token, protocol: 1 }));
			socket.onerror = () => fin();
			socket.onmessage = (mensaje) => {
				const respuesta = JSON.parse(mensaje.data);
				if (!respuesta.ok) return fin();
				if (saludado) return fin(respuesta.state);
				saludado = true;
				socket.send(JSON.stringify({ cmd }));
			};
		});
	},
	apps: () => import(pathToFileURL(join(ROOT, "proyectos", "nexo-core", "paquetes", "apps", "src", "index.ts")).href),
};

const sinMusica = "Wave no está abierta y no suena nada más.";

/** Whether Windows' current player, other than Wave, took the order. */
const enWindows = (orden, deps) =>
	deps.powershell(medios(orden)).then(
		() => true,
		() => false,
	);

async function pausar(deps) {
	const wave = await deps.wave("state");
	if (wave?.playing) {
		if (await deps.wave("pause")) return "Música en pausa.";
		return;
	}
	if (await enWindows("TryPauseAsync", deps)) return "Música en pausa.";
	return wave ? "La música ya está en pausa." : sinMusica;
}

async function seguir(deps) {
	const wave = await deps.wave("state");
	if (wave?.playing) return "La música ya está sonando.";
	if (wave) return (await deps.wave("play")) ? "Música en marcha." : undefined;
	return (await enWindows("TryPlayAsync", deps)) ? "Música en marcha." : sinMusica;
}

async function queSuena(deps) {
	const wave = await deps.wave("state");
	if (!wave) return "Wave no está abierta.";
	const titulo = wave.track?.title;
	const { genre, mood } = wave.now?.style ?? {};
	const que = titulo ? titulo + " (YouTube)" : [genre, mood].filter(Boolean).join(", ");
	return (wave.playing ? "Suena en Wave: " : "Wave está en pausa: ") + que + ".";
}

/**
 * Writes the order and its answer into the conversation, so the chat shows them and keeps them. The
 * answer carries the model in use: the engine takes a reopened conversation's model from its last one.
 * False when there is no conversation file for the chat to read them from.
 */
function anotar(ctx, pedido, hecho) {
	const model = ctx.model;
	const nada = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
	ctx.sessionManager.appendMessage({ role: "user", content: [{ type: "text", text: pedido }], timestamp: Date.now() });
	ctx.sessionManager.appendMessage({
		role: "assistant",
		content: [{ type: "text", text: hecho }],
		api: model?.api ?? "openai-completions",
		provider: model?.provider ?? "nexo-dot",
		model: model?.id ?? "nexo-dot-ordenes",
		usage: { ...nada, totalTokens: 0, cost: { ...nada, total: 0 } },
		stopReason: "stop",
		timestamp: Date.now(),
		nexoOrden: true,
	});
	const file = ctx.sessionManager.getSessionFile();
	return Boolean(file) && existsSync(file);
}

/** Does the order and answers what to tell the user; undefined when it is not one. */
async function cumplir(texto, deps) {
	const pedido = limpiar(texto);
	if (PAUSAR.test(pedido)) return pausar(deps);
	if (SEGUIR.test(pedido)) return seguir(deps);
	if (QUE_SUENA.test(pedido)) return queSuena(deps);
	const orden = VOLUMEN.find(([patron]) => patron.test(pedido));
	if (orden) {
		await deps.powershell(orden[1]);
		return orden[2];
	}
	const nombre = /^(?:abre|abrir|abreme) (?:nexo )?(.+)$/.exec(pedido)?.[1];
	if (!nombre) return;
	const apps = await deps.apps();
	const registro = apps.leerRegistro(ROOT);
	const app = registro.apps.find(
		(a) => !NUNCA.has(a.id) && a.lanzar && a.estado !== "futura" && limpiar(a.nombre).replace(/^nexo /, "") === nombre,
	);
	if (!app) return;
	apps.abrirApp(registro, app.id, { raiz: ROOT, abiertas: [] });
	return "Abriendo " + app.nombre + ".";
}

export default (pi, deps = real) => {
	// Loaded ahead, so the first "abre …" does not wait for it.
	deps.apps().catch(() => {});
	pi.on("input", async (event, ctx) => {
		const seguir = { action: "continue" };
		// Only what the user just asked in the chat, with nothing attached and nothing running.
		if (!ctx.hasUI || event.source === "extension" || event.streamingBehavior || event.images?.length) return seguir;
		try {
			const hecho = await cumplir(event.text, deps);
			if (!hecho) return seguir;
			let enElChat = false;
			try {
				enElChat = anotar(ctx, event.text, hecho);
			} catch {
				// Already done: it only stays out of the chat, never goes to the model to be done again.
			}
			// Only when the chat cannot show it. Dot's screen only shows warnings and errors.
			if (!enElChat) ctx.ui.notify(hecho, "warning");
			return { action: "handled" };
		} catch {
			// It could not be done here: the model takes it, as before.
			return seguir;
		}
	});
};
`;

/** Only into the engine home Dot owns, and only inside a Nexo folder. */
export function writeOrdenesExtension(
	dataDir: string,
	agentHome: string,
	root = nexoRoot(resolve(dataDir)),
): void {
	if (!root || resolve(agentHome) !== resolve(dataDir, "agent")) return;
	const dir = join(agentHome, "extensions");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, FILE), source(root));
}
