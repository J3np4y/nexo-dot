/**
 * A new conversation must not start on a pay-per-use model nobody chose: when the saved default
 * cannot be used, the engine picks its own, which on OpenRouter is a paid one. The engine only
 * lets an extension change that, so Dot writes one into its own engine home. It is plain text
 * because the packaged daemon is a single bundle: the engine has no source file to load.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { SET_ASIDE_MS } from "./model-health.ts";

const FILE = "nexo-dot-free-model.ts";

const source = (dataDir: string, agentHome: string) => `// Written by Nexo Dot at every start.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const DATA = ${JSON.stringify(dataDir)};
const HOME = ${JSON.stringify(agentHome)};

const read = (file) => {
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return {};
	}
};

export default (pi) => {
	pi.on("session_start", async (event, ctx) => {
		// Only the chat itself (helpers have no window), and only a conversation not begun yet.
		if (!ctx.hasUI || (event.reason !== "new" && event.reason !== "startup")) return;
		if (ctx.sessionManager.getEntries().some((entry) => entry.type === "message")) return;
		const model = ctx.model;
		if (model?.provider !== "openrouter") return;
		const saved = read(join(HOME, "settings.json"));
		if (saved.defaultProvider === model.provider && saved.defaultModel === model.id) return;
		const list = read(join(DATA, "openrouter-tool-models.json"));
		const free = new Set((list.free ?? []).map((m) => m.id));
		const prefs = read(join(DATA, "panel-ia.json")) ?? {};
		const vetoed = new Set(prefs.vetados ?? []);
		const current = "openrouter/" + model.id;
		// A free model stays, unless vetoed or another one is pinned.
		const keep = free.has(model.id) && !vetoed.has(current) && (!prefs.fijado || prefs.fijado === current);
		if (free.size === 0 || keep) return;
		const tools = new Set(list.models ?? []);
		const health = read(join(DATA, "model-health.json"));
		const failed = (m) =>
			Date.now() - Date.parse(health.failed?.[m.provider + "/" + m.id] ?? 0) < ${SET_ASIDE_MS};
		const usable = ctx.modelRegistry
			.getAvailable()
			.filter((m) => m.provider === "openrouter" && free.has(m.id) && tools.has(m.id) && !failed(m))
			.filter((m) => !vetoed.has("openrouter/" + m.id));
		const find = (key) => usable.find((m) => "openrouter/" + m.id === key);
		const next = find(prefs.fijado) ?? find(health.lastGood) ?? usable[0];
		// Not saved as the default: the user's own choice stays as it was.
		if (next && next.id !== model.id) await pi.setModel(next);
	});
};
`;

/** Only into the engine home Dot owns, inside its data folder: another setup's is left alone. */
export function writeFreeModelExtension(dataDir: string, agentHome: string): void {
	if (resolve(agentHome) !== resolve(dataDir, "agent")) return;
	const dir = join(agentHome, "extensions");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, FILE), source(resolve(dataDir), resolve(agentHome)));
}
