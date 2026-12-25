/**
 * Writes, from inside the engine, what only it knows: how full the conversation is (for the bar in
 * the window) and how each answer went (for Models' statistics: numbers only, never a text).
 * Plain text for the same reason as the free model extension.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { findModels } from "./models-link.ts";

export const CHAT_STATE_FILE = "chat-estado.json";
const FILE = "nexo-dot-notes.ts";

const source = (dataDir: string, models: string | undefined) => `// Written by Nexo Dot at every start.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DATA = ${JSON.stringify(dataDir)};
const MODELS = ${JSON.stringify(models ?? null)};
const BACKUPS = new Set(["openai-codex", "google", "github-copilot"]);

/** The reason as one word of Dot's own: the error's text stays here. */
const why = (error = "") => {
	if (/429|rate.?limit|quota|usage limit/i.test(error)) return "limite";
	if (/\\b40[13]\\b|unauthori[sz]ed|forbidden/i.test(error)) return "sin-permiso";
	if (/\\b402\\b|credit/i.test(error)) return "sin-saldo";
	if (/time(d)? ?out/i.test(error)) return "lento";
	if (/\\b5\\d\\d\\b|overloaded/i.test(error)) return "caido";
	if (/ECONN|ENOTFOUND|network|fetch failed/i.test(error)) return "sin-red";
	return "otro";
};

const tell = (dato) => {
	if (!MODELS) return;
	try {
		const child = spawn(join(MODELS, "node.exe"), ["models.mjs"], {
			cwd: MODELS,
			windowsHide: true,
			stdio: ["pipe", "ignore", "ignore"],
		});
		child.on("error", () => {});
		child.stdin.on("error", () => {});
		child.stdin.end(JSON.stringify({ v: 1, app: "dot", orden: "registrar", dato }));
		child.unref();
	} catch {
		// Losing a figure never affects the answer.
	}
};

export default (pi) => {
	let started = Date.now();
	let tools = 0;
	let failed = 0;

	const note = (_event, ctx) => {
		if (!ctx.hasUI || !ctx.model) return;
		try {
			const usage = ctx.getContextUsage();
			writeFileSync(
				join(DATA, "${CHAT_STATE_FILE}"),
				JSON.stringify({
					provider: ctx.model.provider,
					model: ctx.model.id,
					tokens: usage?.tokens ?? null,
					window: usage?.contextWindow ?? null,
				}),
			);
		} catch {
			// The window shows it as unknown.
		}
	};
	for (const event of ["session_start", "model_select", "turn_end", "session_compact"]) pi.on(event, note);

	pi.on("agent_start", () => {
		started = Date.now();
		tools = 0;
		failed = 0;
	});
	pi.on("tool_execution_end", (event) => {
		tools += 1;
		if (event.isError) failed += 1;
	});
	pi.on("agent_end", (event, ctx) => {
		note(event, ctx);
		if (!ctx.hasUI) return;
		const answers = event.messages.filter((m) => m.role === "assistant");
		const last = answers.at(-1);
		// Stopped by the user: neither the model's success nor its failure.
		if (!last || last.stopReason === "aborted") return;
		let byHand = false;
		try {
			byHand = JSON.parse(readFileSync(join(DATA, "panel-ia.json"), "utf8")).aMano === true;
		} catch {
			// Nothing picked by hand yet.
		}
		const sum = (of) => answers.reduce((total, m) => total + (of(m.usage ?? {}) || 0), 0);
		const bien = last.stopReason !== "error";
		const usage = ctx.getContextUsage();
		tell({
			...(typeof usage?.tokens === "number" ? { contexto: usage.tokens } : {}),
			...(typeof usage?.contextWindow === "number" ? { contextoTotal: usage.contextWindow } : {}),
			proveedor: last.provider,
			modelo: last.model,
			bien,
			...(bien ? {} : { motivo: why(last.errorMessage) }),
			ms: Date.now() - started,
			entrada: sum((u) => (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0)),
			salida: sum((u) => u.output),
			herramientas: tools,
			herramientasFalladas: failed,
			respaldo: !byHand && BACKUPS.has(last.provider),
			automatico: !byHand,
		});
	});
};
`;

export function writeNotesExtension(dataDir: string, agentHome: string): void {
	const dir = join(agentHome, "extensions");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, FILE), source(resolve(dataDir), findModels(dataDir)));
}
