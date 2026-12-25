/**
 * In «Automático» (the default), the model each message goes to: a free one, and Codex, Gemini or
 * Copilot only as backup when the free ones cannot answer. A model picked by hand wins. The engine
 * only lets an extension change the model, so Dot writes one into its own engine home. It is plain
 * text because the packaged daemon is a single bundle: the engine has no source file to load.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { keepSubscriptionQuota, QUOTA_FILE } from "./cuotas-suscripciones.ts";
import { writeNotesExtension } from "./engine-notes.ts";
import { SET_ASIDE_MS } from "./model-health.ts";

const FILE = "nexo-dot-free-model.ts";

/** Older figures than this say nothing about today. */
const QUOTA_OLD_MS = 30 * 60_000;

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

const spent = (codex) =>
	codex.agotada === true ||
	codex.ventanas.some((w) => w.usado >= 100 && Date.parse(w.renueva) > Date.now());

const BACKUPS = [
	["openai-codex", "Codex"],
	["google", "Gemini"],
	["github-copilot", "Copilot"],
];
/** Other accounts with a free allowance: a conversation already on one stays there. */
const ALSO_FREE = new Set(["nvidia", "huggingface"]);
const key = (m) => m.provider + "/" + m.id;

export default (pi) => {
	let told;

	/** The model that should answer now; nothing to leave things as they are. */
	const choose = (ctx) => {
		const model = ctx.model;
		const saved = read(join(HOME, "settings.json"));
		const prefs = read(join(DATA, "panel-ia.json")) ?? {};
		const vetoed = new Set(prefs.vetados ?? []);
		const health = read(join(DATA, "model-health.json"));
		const failed = (m) => Date.now() - Date.parse(health.failed?.[key(m)] ?? 0) < ${SET_ASIDE_MS};
		const ok = (m) => !failed(m) && !vetoed.has(key(m));
		const available = ctx.modelRegistry.getAvailable();

		const list = read(join(DATA, "openrouter-tool-models.json"));
		const ids = new Set((list.free ?? []).map((m) => m.id));
		const tools = new Set(list.models ?? []);
		const usable = available.filter(
			(m) => m.provider === "openrouter" && ids.has(m.id) && tools.has(m.id) && ok(m),
		);
		const find = (wanted) => usable.find((m) => key(m) === wanted);
		const pinned = find(prefs.fijado);
		// A free model already in use stays, unless another one is pinned.
		if (model && ok(model) && (!pinned || pinned === model)) {
			if (ALSO_FREE.has(model.provider)) return model;
			if (model.provider === "openrouter" && ids.has(model.id)) return model;
		}
		const free = pinned ?? find(health.lastGood) ?? usable[0];
		if (free) return free;

		const quota = read(join(DATA, "${QUOTA_FILE}"));
		const codex = Date.now() - quota.at < ${QUOTA_OLD_MS} ? quota.codex : undefined;
		const price = (m) => (m.cost?.input ?? 0) + (m.cost?.output ?? 0);
		for (const [provider] of BACKUPS) {
			const own = available.filter((m) => m.provider === provider);
			// One Codex or Gemini model that just failed means the account, not only that model.
			if (provider !== "github-copilot" && own.some(failed)) continue;
			if (provider === "openai-codex" && codex?.estado === "medida" && spent(codex)) continue;
			const next = own.filter(ok).sort((a, b) => price(a) - price(b))[0];
			if (next) return next;
		}
	};

	/** The pick by hand, when there is one that can still be used. */
	const byHand = (ctx) => {
		const prefs = read(join(DATA, "panel-ia.json")) ?? {};
		if (!prefs.aMano) return;
		const saved = read(join(HOME, "settings.json"));
		const mine = ctx.modelRegistry
			.getAvailable()
			.find((m) => m.provider === saved.defaultProvider && m.id === saved.defaultModel);
		return mine && !(prefs.vetados ?? []).includes(key(mine)) ? mine : undefined;
	};

	// Not saved as the default: the user's own choice stays as it was.
	const use = async (ctx, next) => {
		if (next && (!ctx.model || key(next) !== key(ctx.model))) await pi.setModel(next);
	};

	pi.on("session_start", async (event, ctx) => {
		// Only the chat itself (helpers have no window), and only a conversation not begun yet.
		if (!ctx.hasUI || (event.reason !== "new" && event.reason !== "startup")) return;
		if (ctx.sessionManager.getEntries().some((entry) => entry.type === "message")) return;
		await use(ctx, byHand(ctx) ?? choose(ctx));
	});

	/**
	 * An app's private reading only reaches the user's own account (private-reads.ts). It stays in
	 * the conversation, so the conversation stays with that account.
	 */
	const holdsPrivate = (ctx) =>
		BACKUPS.some(([provider]) => provider === ctx.model?.provider) &&
		ctx.sessionManager
			.getEntries()
			.some((entry) =>
				(Array.isArray(entry.message?.content) ? entry.message.content : []).some(
					(part) => part.type === "toolCall" && JSON.stringify(part).includes("inspect_app"),
				),
			);

	pi.on("before_agent_start", async (_event, ctx) => {
		if (!ctx.hasUI || byHand(ctx) || holdsPrivate(ctx)) return;
		const next = choose(ctx);
		await use(ctx, next);
		const name = BACKUPS.find(([provider]) => provider === next?.provider)?.[1];
		// Said when it steps in, not at every message.
		if (name && told !== name)
			ctx.ui.notify(
				"Los gratuitos no están disponibles: responde " + name + ", de respaldo.",
				// The app shows warnings only.
				"warning",
			);
		told = name;
	});
};
`;

/** Only into the engine home Dot owns, inside its data folder: another setup's is left alone. */
export function writeFreeModelExtension(dataDir: string, agentHome: string): void {
	if (resolve(agentHome) !== resolve(dataDir, "agent")) return;
	const dir = join(agentHome, "extensions");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, FILE), source(resolve(dataDir), resolve(agentHome)));
	writeNotesExtension(dataDir, agentHome);
	keepSubscriptionQuota(resolve(dataDir));
}
