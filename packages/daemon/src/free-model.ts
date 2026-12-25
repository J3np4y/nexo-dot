/**
 * The model a new conversation starts with: Codex while its weekly quota is not ahead of the pace,
 * then Copilot or a free model; a model picked by hand wins. And, without Codex, never a
 * pay-per-use model nobody chose: when the saved default
 * cannot be used, the engine picks its own, which on OpenRouter is a paid one. The engine only
 * lets an extension change that, so Dot writes one into its own engine home. It is plain text
 * because the packaged daemon is a single bundle: the engine has no source file to load.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { keepSubscriptionQuota, QUOTA_FILE } from "./cuotas-suscripciones.ts";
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

/** How far the week has gone against how much of its Codex quota is spent. */
const ahead = (codex) => {
	const week = codex.ventanas.find((w) => w.minutos === 10080);
	if (!week) return false;
	const gone = Math.min(1, Math.max(0, 1 - (Date.parse(week.renueva) - Date.now()) / (10080 * 60000)));
	return week.usado > gone * 100;
};

const spent = (codex) =>
	codex.agotada === true ||
	codex.ventanas.some((w) => w.usado >= 100 && Date.parse(w.renueva) > Date.now());

export default (pi) => {
	pi.on("session_start", async (event, ctx) => {
		// Only the chat itself (helpers have no window), and only a conversation not begun yet.
		if (!ctx.hasUI || (event.reason !== "new" && event.reason !== "startup")) return;
		if (ctx.sessionManager.getEntries().some((entry) => entry.type === "message")) return;
		const model = ctx.model;
		const saved = read(join(HOME, "settings.json"));
		const prefs = read(join(DATA, "panel-ia.json")) ?? {};
		const vetoed = new Set(prefs.vetados ?? []);
		const key = (m) => m.provider + "/" + m.id;
		const health = read(join(DATA, "model-health.json"));
		const failed = (m) => Date.now() - Date.parse(health.failed?.[key(m)] ?? 0) < ${SET_ASIDE_MS};
		const available = ctx.modelRegistry.getAvailable();
		// Not saved as the default: the user's own choice stays as it was.
		const use = async (next) => {
			if (next && (!model || key(next) !== key(model))) await pi.setModel(next);
		};

		// A model picked by hand wins: the picker saves it as the default.
		if (prefs.aMano) {
			const mine = available.find((m) => m.provider === saved.defaultProvider && m.id === saved.defaultModel);
			if (mine && !vetoed.has(key(mine))) return use(mine);
		}

		/** The free model to move to; with "choosing", whatever the engine started on. */
		const free = (choosing) => {
			if (!choosing) {
				if (model?.provider !== "openrouter") return;
				if (saved.defaultProvider === model.provider && saved.defaultModel === model.id) return;
			}
			const list = read(join(DATA, "openrouter-tool-models.json"));
			const ids = new Set((list.free ?? []).map((m) => m.id));
			if (ids.size === 0) return;
			// A free model stays, unless vetoed or another one is pinned.
			if (model?.provider === "openrouter" && ids.has(model.id) && !vetoed.has(key(model))) {
				if (!prefs.fijado || prefs.fijado === key(model)) return model;
			}
			const tools = new Set(list.models ?? []);
			const usable = available.filter(
				(m) => m.provider === "openrouter" && ids.has(m.id) && tools.has(m.id) && !failed(m) && !vetoed.has(key(m)),
			);
			const find = (wanted) => usable.find((m) => key(m) === wanted);
			return find(prefs.fijado) ?? find(health.lastGood) ?? usable[0];
		};

		const quota = read(join(DATA, "${QUOTA_FILE}"));
		const codex = Date.now() - quota.at < ${QUOTA_OLD_MS} ? quota.codex : undefined;
		const connected = available.some((m) => m.provider === "openai-codex");
		// Without Codex, or without knowing its quota, only a pay-per-use start is left.
		if (!connected || codex?.estado !== "medida") return use(free(false));

		const price = (m) => (m.cost?.input ?? 0) + (m.cost?.output ?? 0);
		const cheapest = (provider) =>
			available
				.filter((m) => m.provider === provider && !failed(m) && !vetoed.has(key(m)))
				.sort((a, b) => price(a) - price(b))[0];
		if (ahead(codex)) {
			const next = free(true);
			await use(next);
			if (next)
				ctx.ui.notify(
					"Codex va por delante de su ritmo semanal: uso modelos gratuitos hasta que se recupere.",
					// The app shows warnings only.
					"warning",
				);
			return;
		}
		// One Codex model that just failed means the account, not only that model.
		const codexFailed = available.some((m) => m.provider === "openai-codex" && failed(m));
		const own = spent(codex) || codexFailed ? undefined : cheapest("openai-codex");
		return use(own ?? cheapest("github-copilot") ?? free(true));
	});
};
`;

/** Only into the engine home Dot owns, inside its data folder: another setup's is left alone. */
export function writeFreeModelExtension(dataDir: string, agentHome: string): void {
	if (resolve(agentHome) !== resolve(dataDir, "agent")) return;
	const dir = join(agentHome, "extensions");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, FILE), source(resolve(dataDir), resolve(agentHome)));
	keepSubscriptionQuota(resolve(dataDir));
}
