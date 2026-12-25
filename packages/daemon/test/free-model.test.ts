import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { ToolModels } from "../src/tool-models.ts";
import { tempDir } from "./helpers.ts";

const paid = { provider: "openrouter", id: "moonshotai/kimi-k2.7-code" };
const first = { provider: "openrouter", id: "a/first:free" };
const good = { provider: "openrouter", id: "b/good:free" };
const noTools = { provider: "openrouter", id: "c/chat:free" };

/** What the last session told the user. */
const said: string[] = [];

interface Case {
	current?: { provider: string; id: string };
	saved?: { provider: string; id: string };
	health?: object;
	hasUI?: boolean;
	reason?: string;
	entries?: object[];
	/** Accounts besides OpenRouter's models. */
	extra?: { provider: string; id: string; cost?: { input: number; output: number } }[];
	/** What the daemon saved of the subscription quota. */
	quota?: object;
	prefs?: object;
}

/** Writes the extension the way the daemon does, loads it and starts one session. */
async function start(options: Case = {}) {
	const dir = tempDir();
	const agentHome = join(dir, "agent");
	mkdirSync(agentHome);
	writeFileSync(
		join(dir, "openrouter-tool-models.json"),
		JSON.stringify({
			at: 0,
			models: [first.id, good.id],
			free: [first, good, noTools].map(({ id }) => ({ id })),
		}),
	);
	const saved = options.saved ?? { provider: "nvidia", id: "gone" };
	writeFileSync(
		join(agentHome, "settings.json"),
		JSON.stringify({ defaultProvider: saved.provider, defaultModel: saved.id }),
	);
	if (options.health) writeFileSync(join(dir, "model-health.json"), JSON.stringify(options.health));
	if (options.quota) writeFileSync(join(dir, "cuotas-suscripciones.json"), JSON.stringify(options.quota));
	if (options.prefs) writeFileSync(join(dir, "panel-ia.json"), JSON.stringify(options.prefs));
	new ToolModels(dir).register(agentHome);
	const file = join(agentHome, "extensions", "nexo-dot-free-model.ts");
	const extension = (await import(/* @vite-ignore */ pathToFileURL(file).href)).default;
	let handler: (event: object, ctx: object) => Promise<void> = async () => {};
	const chosen: string[] = [];
	said.length = 0;
	extension({
		on: (_name: string, fn: typeof handler) => {
			handler = fn;
		},
		setModel: async (model: { id: string }) => {
			chosen.push(model.id);
			return true;
		},
	});
	await handler(
		{ type: "session_start", reason: options.reason ?? "new" },
		{
			hasUI: options.hasUI ?? true,
			ui: { notify: (message: string) => said.push(message) },
			model: options.current ?? paid,
			sessionManager: { getEntries: () => options.entries ?? [] },
			modelRegistry: { getAvailable: () => [paid, noTools, first, good, ...(options.extra ?? [])] },
		},
	);
	return chosen;
}

describe("the model a new conversation starts with", () => {
	it("moves off a pay-per-use model the engine picked by itself", async () => {
		expect(await start()).toEqual([first.id]);
	});

	it("takes the one that answered last, and skips those that just failed", async () => {
		const now = new Date().toISOString();
		expect(await start({ health: { failed: {}, lastGood: `openrouter/${good.id}` } })).toEqual([good.id]);
		expect(await start({ health: { failed: { [`openrouter/${first.id}`]: now } } })).toEqual([good.id]);
	});

	it("keeps the model the user picked, even a paid one", async () => {
		expect(await start({ saved: paid })).toEqual([]);
	});

	it("leaves alone free models, other accounts, helpers and conversations already begun", async () => {
		expect(await start({ current: good })).toEqual([]);
		expect(await start({ current: { provider: "nvidia", id: "x" } })).toEqual([]);
		expect(await start({ hasUI: false })).toEqual([]);
		expect(await start({ reason: "resume" })).toEqual([]);
		expect(await start({ reason: "startup", entries: [{ type: "message" }] })).toEqual([]);
	});

	it("writes nothing into an engine home that is not Dot's own", () => {
		const agentHome = tempDir();
		new ToolModels(tempDir()).register(agentHome);
		expect(existsSync(join(agentHome, "extensions"))).toBe(false);
	});
});

const luna = { provider: "openai-codex", id: "gpt-luna", cost: { input: 1, output: 6 } };
const sol = { provider: "openai-codex", id: "gpt-sol", cost: { input: 5, output: 30 } };
const copilot = { provider: "github-copilot", id: "mini", cost: { input: 0, output: 0 } };
const DAY = 24 * 60 * 60 * 1000;
/** Half of the week gone, with `used` percent of the quota spent. */
const quota = (used: number, extra: object = {}) => ({
	at: Date.now(),
	codex: {
		estado: "medida",
		agotada: false,
		ventanas: [{ minutos: 10080, usado: used, renueva: new Date(Date.now() + 3.5 * DAY).toISOString() }],
		...extra,
	},
});
const subscribed = { extra: [sol, luna, copilot] };

describe("Codex in a new conversation", () => {
	it("is used, its cheapest model, while the week's pace holds", async () => {
		expect(await start({ ...subscribed, quota: quota(40) })).toEqual([luna.id]);
		expect(said).toEqual([]);
		expect(await start({ ...subscribed, current: good, quota: quota(40) })).toEqual([luna.id]);
	});

	it("gives way to the free models when ahead of the pace, saying so in one sentence", async () => {
		expect(await start({ ...subscribed, current: luna, quota: quota(60) })).toEqual([first.id]);
		expect(said).toEqual([
			"Codex va por delante de su ritmo semanal: uso modelos gratuitos hasta que se recupere.",
		]);
	});

	it("leaves it to Copilot when Codex ran out or just failed, and to the free ones without it", async () => {
		const out = quota(40, { agotada: true });
		expect(await start({ ...subscribed, quota: out })).toEqual([copilot.id]);
		const failed = { failed: { "openai-codex/gpt-luna": new Date().toISOString() } };
		expect(await start({ ...subscribed, quota: quota(40), health: failed })).toEqual([copilot.id]);
		expect(await start({ extra: [luna], quota: out })).toEqual([first.id]);
	});

	it("never goes over a model picked by hand", async () => {
		const hand = { ...subscribed, saved: good, prefs: { aMano: true } };
		expect(await start({ ...hand, quota: quota(40) })).toEqual([good.id]);
		expect(await start({ ...hand, current: good, quota: quota(40) })).toEqual([]);
		// A saved default from before picks by hand were noted does not count.
		expect(await start({ ...subscribed, saved: good, quota: quota(40) })).toEqual([luna.id]);
		// Vetoed since: not picked by itself any more.
		const vetoed = { aMano: true, vetados: [`openrouter/${good.id}`] };
		expect(await start({ ...hand, prefs: vetoed, quota: quota(40) })).toEqual([luna.id]);
	});

	it("changes nothing without figures, or with old ones", async () => {
		expect(await start(subscribed)).toEqual([first.id]);
		expect(await start({ ...subscribed, quota: { ...quota(40), at: Date.now() - DAY } })).toEqual([first.id]);
		expect(await start({ ...subscribed, current: luna })).toEqual([]);
		expect(said).toEqual([]);
	});
});
