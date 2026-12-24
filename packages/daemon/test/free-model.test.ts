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

interface Case {
	current?: { provider: string; id: string };
	saved?: { provider: string; id: string };
	health?: object;
	hasUI?: boolean;
	reason?: string;
	entries?: object[];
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
	new ToolModels(dir).register(agentHome);
	const file = join(agentHome, "extensions", "nexo-dot-free-model.ts");
	const extension = (await import(/* @vite-ignore */ pathToFileURL(file).href)).default;
	let handler: (event: object, ctx: object) => Promise<void> = async () => {};
	const chosen: string[] = [];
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
			model: options.current ?? paid,
			sessionManager: { getEntries: () => options.entries ?? [] },
			modelRegistry: { getAvailable: () => [paid, noTools, first, good] },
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
