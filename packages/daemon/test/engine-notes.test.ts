import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { writeNotesExtension } from "../src/engine-notes.ts";

const FAKE = `
import { appendFileSync } from "node:fs";
let text = "";
for await (const chunk of process.stdin) text += chunk;
appendFileSync("log.jsonl", text + "\\n");
`;

type Handler = (event: object, ctx: object) => unknown;
const codex = { provider: "openai-codex", id: "luna" };

/** A Nexo root with a fake Models, and the extension loaded as the engine would. */
async function load({ models = true, hasUI = true, prefs = {} } = {}) {
	const root = mkdtempSync(join(tmpdir(), "nexo-notes-"));
	const dir = join(root, "apps", "dot", "datos");
	const agentHome = join(dir, "agent");
	mkdirSync(agentHome, { recursive: true });
	const installed = join(root, "apps", "models");
	if (models) {
		mkdirSync(installed, { recursive: true });
		writeFileSync(join(installed, "models.mjs"), FAKE);
		copyFileSync(process.execPath, join(installed, "node.exe"));
	}
	writeFileSync(join(dir, "panel-ia.json"), JSON.stringify(prefs));
	writeNotesExtension(dir, agentHome);
	const file = join(agentHome, "extensions", "nexo-dot-notes.ts");
	const extension = (await import(/* @vite-ignore */ pathToFileURL(file).href)).default;
	const handlers: Record<string, Handler> = {};
	extension({ on: (name: string, fn: Handler) => (handlers[name] = fn) });
	let tokens: number | null = 65_000;
	const ctx = {
		hasUI,
		model: codex,
		getContextUsage: () => ({ tokens, contextWindow: 272_000 }),
	};
	const fire = (name: string, event: object = {}) => handlers[name]?.(event, ctx);
	const log = async () => {
		const out = join(installed, "log.jsonl");
		for (let i = 0; i < 100 && !existsSync(out); i++) await new Promise((r) => setTimeout(r, 50));
		return existsSync(out)
			? readFileSync(out, "utf8")
					.split("\n")
					.filter(Boolean)
					.map((line) => JSON.parse(line))
			: [];
	};
	const state = () => JSON.parse(readFileSync(join(dir, "chat-estado.json"), "utf8"));
	const forget = () => {
		tokens = null;
	};
	return { fire, log, state, forget, dir };
}

const answer = (extra: object = {}) => ({
	role: "assistant",
	...{ provider: codex.provider, model: codex.id },
	stopReason: "stop",
	usage: { input: 100, cacheRead: 900, cacheWrite: 0, output: 10 },
	content: [{ type: "text", text: "a private answer" }],
	...extra,
});

describe("how the conversation is going", () => {
	it("is written for the panel, without any text", async () => {
		const { fire, state, forget } = await load();
		fire("turn_end");
		expect(state()).toEqual({ provider: "openai-codex", model: "luna", tokens: 65_000, window: 272_000 });
		forget();
		fire("session_compact");
		expect(state()).toMatchObject({ tokens: null, window: 272_000 });
	});

	it("leaves helpers alone", async () => {
		const { fire, dir } = await load({ hasUI: false });
		fire("turn_end");
		expect(existsSync(join(dir, "chat-estado.json"))).toBe(false);
	});
});

describe("what Models is told of an answer", () => {
	it("is numbers only", async () => {
		const { fire, log } = await load();
		fire("agent_start");
		fire("tool_execution_end", { isError: false });
		fire("tool_execution_end", { isError: true });
		fire("agent_end", { messages: [{ role: "user", content: "a private question" }, answer(), answer()] });
		const [order] = await log();
		expect(order).toEqual({
			v: 1,
			app: "dot",
			orden: "registrar",
			dato: {
				proveedor: "openai-codex",
				modelo: "luna",
				bien: true,
				ms: expect.any(Number),
				entrada: 2000,
				salida: 20,
				herramientas: 2,
				herramientasFalladas: 1,
				respaldo: true,
				automatico: true,
				contexto: 65_000,
				contextoTotal: 272_000,
			},
		});
		expect(JSON.stringify(order)).not.toContain("private");
	});

	it("says why it failed with one word, never the error's text", async () => {
		const { fire, log } = await load({ prefs: { aMano: true } });
		fire("agent_start");
		fire("agent_end", { messages: [answer({ stopReason: "error", errorMessage: "429 secret detail" })] });
		const [order] = await log();
		expect(order.dato).toMatchObject({ bien: false, motivo: "limite", respaldo: false, automatico: false });
		expect(JSON.stringify(order)).not.toContain("secret");
	});

	it("says nothing of an answer the user stopped, and nothing breaks without Models", async () => {
		const stopped = await load();
		stopped.fire("agent_start");
		stopped.fire("agent_end", { messages: [answer({ stopReason: "aborted" })] });
		await new Promise((r) => setTimeout(r, 500));
		expect(existsSync(join(stopped.dir, "..", "..", "models", "log.jsonl"))).toBe(false);
		const alone = await load({ models: false });
		expect(() => alone.fire("agent_end", { messages: [answer()] })).not.toThrow();
	});
});
