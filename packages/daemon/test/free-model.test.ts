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
	/** Instead of starting the session, send this many messages. */
	messages?: number;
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
	type Handler = (event: object, ctx: object) => Promise<void>;
	const handlers: Record<string, Handler> = {};
	const chosen: string[] = [];
	said.length = 0;
	const ctx = {
		hasUI: options.hasUI ?? true,
		ui: { notify: (message: string) => said.push(message) },
		model: options.current ?? paid,
		sessionManager: { getEntries: () => options.entries ?? [] },
		modelRegistry: { getAvailable: () => [paid, noTools, first, good, ...(options.extra ?? [])] },
	};
	extension({
		on: (name: string, fn: Handler) => {
			handlers[name] = fn;
		},
		setModel: async (model: { provider: string; id: string }) => {
			chosen.push(model.id);
			ctx.model = model;
			return true;
		},
	});
	if (options.messages) {
		for (let i = 0; i < options.messages; i++) await handlers.before_agent_start?.({}, ctx);
	} else await handlers.session_start?.({ type: "session_start", reason: options.reason ?? "new" }, ctx);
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

	it("keeps the model picked by hand, even a paid one", async () => {
		expect(await start({ saved: paid, prefs: { aMano: true } })).toEqual([]);
	});

	it("chooses a free one over a saved default nobody picked by hand", async () => {
		expect(await start({ saved: paid })).toEqual([first.id]);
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
const gemini = { provider: "google", id: "flash", cost: { input: 1, output: 3 } };
const groq = { provider: "groq", id: "llama", cost: { input: 0, output: 0 } };
const subscribed = { extra: [sol, luna, gemini, copilot] };
const now = () => new Date().toISOString();
const freeDown = { failed: { [`openrouter/${first.id}`]: now(), [`openrouter/${good.id}`]: now() } };
const backup = (name: string) => `Los gratuitos no están disponibles: responde ${name}, de respaldo.`;

describe("Automatic", () => {
	it("takes a free model first, however much Codex is left", async () => {
		expect(await start({ ...subscribed, quota: quota(1) })).toEqual([first.id]);
		expect(await start({ ...subscribed, current: good, quota: quota(1) })).toEqual([]);
		expect(await start({ ...subscribed, current: luna, messages: 1 })).toEqual([first.id]);
		expect(said).toEqual([]);
	});

	it("leaves it to Codex, then Gemini, then Copilot when the free ones fail", async () => {
		const down = { ...subscribed, health: freeDown };
		expect(await start(down)).toEqual([luna.id]);
		expect(await start({ ...down, quota: quota(100) })).toEqual([gemini.id]);
		const codexDown = { failed: { ...freeDown.failed, "openai-codex/gpt-sol": now() } };
		expect(await start({ ...subscribed, health: codexDown })).toEqual([gemini.id]);
		const both = { failed: { ...codexDown.failed, "google/flash": now() } };
		expect(await start({ ...subscribed, health: both })).toEqual([copilot.id]);
	});

	it("says once that a backup steps in", async () => {
		expect(await start({ ...subscribed, health: freeDown, messages: 3 })).toEqual([luna.id]);
		expect(said).toEqual([backup("Codex")]);
		await start({ ...subscribed, health: freeDown, quota: quota(100), messages: 1 });
		expect(said).toEqual([backup("Gemini")]);
	});

	it("never takes Groq, nor a vetoed model", async () => {
		expect(await start({ extra: [groq], health: freeDown })).toEqual([]);
		const vetoed = { vetados: [`openrouter/${first.id}`] };
		expect(await start({ ...subscribed, prefs: vetoed })).toEqual([good.id]);
	});

	it("never goes over a model picked by hand", async () => {
		const hand = { ...subscribed, saved: sol, prefs: { aMano: true } };
		expect(await start(hand)).toEqual([sol.id]);
		expect(await start({ ...hand, current: sol, messages: 2 })).toEqual([]);
		expect(said).toEqual([]);
		// Vetoed since: not picked by itself any more.
		const vetoed = { aMano: true, vetados: ["openai-codex/gpt-sol"] };
		expect(await start({ ...hand, prefs: vetoed })).toEqual([first.id]);
	});

	it("stays on the account model once a private reading is in the conversation", async () => {
		const read = {
			type: "message",
			message: {
				role: "assistant",
				content: [{ type: "toolCall", name: "mcp__nexo_apps__inspect_app", arguments: { id: "hydra" } }],
			},
		};
		expect(await start({ ...subscribed, current: luna, entries: [read], messages: 1 })).toEqual([]);
	});

	it("does nothing in helpers", async () => {
		expect(await start({ ...subscribed, hasUI: false, messages: 1 })).toEqual([]);
	});
});
