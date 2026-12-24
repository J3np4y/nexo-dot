import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { ServerPayload } from "@nexo-dot/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { DotBridge } from "../src/bridge.ts";
import { historyFromMessages, readSessionMessages } from "../src/conversations.ts";
import { writeOrdenesExtension } from "../src/ordenes.ts";
import type { AgentSupervisor } from "../src/supervisor.ts";
import { fakeSupervisor, tempDir, waitFor } from "./helpers.ts";

const supervisors: AgentSupervisor[] = [];
afterEach(async () => {
	await Promise.all(supervisors.splice(0).map((supervisor) => supervisor.stop()));
});

/** Does «sube el volumen» with the written extension on a real, new engine conversation. */
async function order(keep = true) {
	const dir = tempDir();
	const agentHome = join(dir, "agent");
	mkdirSync(agentHome);
	writeOrdenesExtension(dir, agentHome, dir);
	const file = join(agentHome, "extensions", "nexo-dot-ordenes.ts");
	const extension = (await import(/* @vite-ignore */ pathToFileURL(file).href)).default;
	let handler: (event: object, ctx: object) => Promise<unknown> = async () => {};
	extension(
		{ on: (_name: string, fn: typeof handler) => (handler = fn) },
		{ powershell: async () => {}, apps: async () => ({}), wave: async () => {} },
	);
	const session = keep ? SessionManager.create(dir, join(dir, "sessions")) : SessionManager.inMemory(dir);
	const notices: string[] = [];
	await handler(
		{ text: "Sube el volumen", source: "rpc" },
		{
			hasUI: true,
			ui: { notify: (text: string) => notices.push(text) },
			sessionManager: session,
			model: { api: "openai-completions", provider: "openrouter", id: "a/b:free" },
		},
	);
	return { session, notices };
}

describe("orders done without a model, in the chat", () => {
	it("are kept in the conversation, even as its first message, without changing its model", async () => {
		const { session, notices } = await order();
		expect(notices).toEqual([]);
		const history = historyFromMessages(readSessionMessages(session.getSessionFile() as string));
		expect(history).toMatchObject([
			{ role: "user", text: "Sube el volumen" },
			{ role: "assistant", text: "Volumen subido." },
		]);
		expect(session.buildSessionContext().model).toEqual({ provider: "openrouter", modelId: "a/b:free" });
	});

	it("are told in a notice only when there is no conversation to write them in", async () => {
		expect((await order(false)).notices).toEqual(["Volumen subido."]);
	});

	/** A bridge whose engine answers «handled», writing to the conversation what `lines` says. */
	async function chat(lines: string) {
		const { supervisor, dataDir } = fakeSupervisor();
		supervisors.push(supervisor);
		const bridge = new DotBridge(supervisor, { dataDir, features: { conversations: true } });
		const received: ServerPayload[] = [];
		const client = { send: (payload: ServerPayload) => received.push(payload) };
		bridge.attach(client);
		await supervisor.start();
		const request = supervisor.request.bind(supervisor);
		supervisor.request = async (command) => {
			if (command.type !== "prompt" || command.message !== "Sube el volumen") return request(command);
			const file = supervisor.sessionFile as string;
			mkdirSync(dirname(file), { recursive: true });
			appendFileSync(file, lines);
			return { type: "response", command: "prompt", success: true, data: { disposition: "handled" } };
		};
		await bridge.handle(client, { type: "send", text: "Sube el volumen" });
		const shown = () =>
			received.filter((p) => p.type === "user_message" || p.type === "message_done").map((p) => p.text);
		return { bridge, client, received, shown };
	}

	const written = async () => {
		const { session } = await order();
		return session
			.getEntries()
			.map((entry) => `${JSON.stringify(entry)}\n`)
			.join("");
	};

	it("appear once in the open windows", async () => {
		const { shown } = await chat(await written());
		expect(shown()).toEqual(["Sube el volumen", "Volumen subido."]);
	});

	it("add nothing when the engine handled something else", async () => {
		const { shown } = await chat("");
		expect(shown()).toEqual([]);
	});

	it("leave what goes to the model as it was", async () => {
		const { bridge, client, shown } = await chat("");
		await bridge.handle(client, { type: "send", text: "hola" });
		await waitFor(() => shown().includes("Echo: hola"));
		expect(shown()).toEqual(["hola", "Echo: hola"]);
	});
});
