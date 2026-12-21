import type { ServerPayload } from "@nexo-dot/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { DotBridge } from "../src/bridge.ts";
import type { AgentSupervisor } from "../src/supervisor.ts";
import { fakeSupervisor, waitFor } from "./helpers.ts";

const supervisors: AgentSupervisor[] = [];
afterEach(async () => {
	await Promise.all(supervisors.splice(0).map((s) => s.stop()));
});

async function setup(env: NodeJS.ProcessEnv) {
	const { supervisor, dataDir } = fakeSupervisor({ env: { ...process.env, ...env } });
	supervisors.push(supervisor);
	const logs: string[] = [];
	const bridge = new DotBridge(supervisor, {
		dataDir,
		log: (line) => logs.push(line),
		stopTimeoutMs: 300,
		features: { conversations: true },
	});
	const received: ServerPayload[] = [];
	const client = { send: (payload: ServerPayload) => received.push(payload) };
	bridge.attach(client);
	await supervisor.start();
	return { bridge, client, received, logs, supervisor, dataDir };
}

describe("stopping before a switch", () => {
	it("still switches after a bounded wait when the agent ignores the stop, and clears the stop mark", async () => {
		const { bridge, client, received, logs } = await setup({ FAKE_AGENT_IGNORE_ABORT: "1" });
		await bridge.handle(client, { type: "send", text: "hang" });
		await waitFor(() => bridge.agentState === "thinking");
		const started = Date.now();
		await bridge.handle(client, { type: "new_conversation" });
		expect(Date.now() - started).toBeLessThan(3000);
		expect(logs.some((line) => line.includes("did not stop"))).toBe(true);
		const history = received.findIndex((p) => p.type === "history");
		const stopped = received.findIndex((p) => p.type === "message_done" && p.stopped === true);
		expect(stopped).toBeGreaterThanOrEqual(0);
		expect(stopped).toBeLessThan(history);
		expect(received.filter((p) => p.type === "error" || p.type === "toast")).toEqual([]);
		await waitFor(() => bridge.agentState === "idle");

		// The mark is gone: a real failure afterwards is an error, not a stop.
		await bridge.handle(client, { type: "send", text: "fail" });
		const failed = await waitFor(() =>
			received.find(
				(p): p is Extract<ServerPayload, { type: "message_done" }> =>
					p.type === "message_done" && p.error !== undefined,
			),
		);
		expect(failed.stopped).toBeUndefined();
	});
});

async function delayedPrompt(n: number, text: string) {
	const context = await setup({ FAKE_AGENT_FAILING_MODELS: "fake-model" });
	const { supervisor } = context;
	const request = supervisor.request.bind(supervisor);
	let reached = () => {};
	const pending = new Promise<void>((resolve) => {
		reached = resolve;
	});
	let count = 0;
	supervisor.request = async (command) => {
		if (command.type === "prompt" && ++count === n) {
			reached();
			await new Promise((resolve) => setTimeout(resolve, 200));
		}
		return request(command);
	};
	const sent = context.bridge.handle(context.client, { type: "send", text });
	await pending;
	return { ...context, sent };
}

describe("while a prompt is being accepted", () => {
	it("stops a retry without showing a second answer", async () => {
		const { bridge, client, received } = await delayedPrompt(2, "hola");
		await bridge.handle(client, { type: "abort" });
		await new Promise((resolve) => setTimeout(resolve, 350));
		expect(received.filter((p) => p.type === "message_done")).toMatchObject([{ stopped: true }]);
		expect(bridge.agentState).toBe("idle");
	});

	it("shows the replacement message and answers it once", async () => {
		const { bridge, client, received } = await delayedPrompt(2, "uno");
		await bridge.handle(client, { type: "send", text: "dos" });
		await new Promise((resolve) => setTimeout(resolve, 350));
		expect(received.filter((p) => p.type === "user_message")).toMatchObject([
			{ text: "uno" },
			{ text: "dos" },
		]);
		expect(received.filter((p) => p.type === "message_done")).toMatchObject([
			{ stopped: true },
			{ text: "Echo: dos" },
		]);
	});

	it("stops the first prompt and returns to idle", async () => {
		const { bridge, client, sent, received } = await delayedPrompt(1, "hang");
		await bridge.handle(client, { type: "abort" });
		await sent;
		expect(received.filter((p) => p.type === "user_message")).toMatchObject([{ text: "hang" }]);
		expect(bridge.agentState).toBe("idle");
		expect(received.filter((p) => p.type === "message_done")).toMatchObject([{ stopped: true }]);
	});

	it("stops a prompt awaiting acceptance before showing the new conversation", async () => {
		const { bridge, client, received } = await delayedPrompt(1, "hang");
		await bridge.handle(client, { type: "new_conversation" });
		const stopped = received.findIndex((p) => p.type === "message_done" && p.stopped);
		const history = received.findIndex((p) => p.type === "history");
		expect(stopped).toBeGreaterThanOrEqual(0);
		expect(history).toBeGreaterThan(stopped);
		expect(bridge.agentState).toBe("idle");
	});

	it("waits for the new conversation when stopping a retry settles the old one", async () => {
		const { bridge, client, received, supervisor } = await delayedPrompt(2, "uno");
		const request = supervisor.request.bind(supervisor);
		supervisor.request = async (command) => {
			if (command.type === "new_session") await new Promise((resolve) => setTimeout(resolve, 200));
			return request(command);
		};
		const stopped = bridge.handle(client, { type: "abort" });
		const sent = bridge.handle(client, { type: "send", text: "dos" });
		// Let the send reach the cancellation wait before the conversation switch starts.
		await new Promise<void>((resolve) => setImmediate(resolve));
		const switched = bridge.handle(client, { type: "new_conversation" });
		await Promise.all([stopped, switched, sent]);
		await waitFor(() => received.some((p) => p.type === "message_done" && p.text === "Echo: dos"));
		const history = received.findIndex((p) => p.type === "history");
		const user = received.findIndex((p) => p.type === "user_message" && p.text === "dos");
		expect(user).toBeGreaterThan(history);
		await bridge.handle(client, { type: "get_history" });
		expect(received.at(-1)).toMatchObject({
			type: "history",
			messages: [{ text: "dos" }, { text: "Echo: dos" }],
		});
	});

	it("can send again after stopping a prompt handled directly by the engine", async () => {
		const { bridge, client, received, supervisor } = await setup({});
		const request = supervisor.request.bind(supervisor);
		let accept!: () => void;
		const pending = new Promise<void>((resolve) => {
			accept = resolve;
		});
		let entered = false;
		supervisor.request = async (command) => {
			if (command.type !== "prompt" || command.message !== "/engine-command") return request(command);
			entered = true;
			await pending;
			return { type: "response", command: "prompt", success: true, data: { disposition: "handled" } };
		};
		const sent = bridge.handle(client, { type: "send", text: "/engine-command" });
		await waitFor(() => entered);
		const stopped = bridge.handle(client, { type: "abort" });
		accept();
		await Promise.all([sent, stopped]);
		expect(bridge.agentState).toBe("idle");
		await bridge.handle(client, { type: "send", text: "after stop" });
		expect(received.filter((p) => p.type === "error")).toEqual([]);
		await waitFor(() => received.some((p) => p.type === "message_done" && p.text === "Echo: after stop"));
	});

	it("keeps a discarded retry out of history after reopening and restarting", async () => {
		const { bridge, client, received, supervisor, dataDir } = await delayedPrompt(2, "hola");
		await bridge.handle(client, { type: "abort" });
		expect(received.filter((p) => p.type === "message_done")).toMatchObject([{ stopped: true }]);
		await bridge.handle(client, { type: "get_history" });
		const history = received.at(-1);
		expect(history).toMatchObject({ type: "history", messages: [{ role: "user", text: "hola" }] });
		if (history?.type !== "history" || !history.conversationId) throw new Error("Missing conversation id");
		await bridge.handle(client, { type: "new_conversation" });
		await supervisor.stop();
		const restarted = fakeSupervisor({ dataDir });
		supervisors.push(restarted.supervisor);
		const reopened = new DotBridge(restarted.supervisor, { dataDir, features: { conversations: true } });
		reopened.attach(client);
		await restarted.supervisor.start();
		await reopened.handle(client, { type: "open_conversation", conversationId: history.conversationId });
		await reopened.handle(client, { type: "send", text: "hola" });
		await waitFor(() => received.some((p) => p.type === "message_done" && p.text === "Echo: hola"));
		await reopened.handle(client, { type: "get_history" });
		expect(received.at(-1)).toMatchObject({
			type: "history",
			messages: [{ text: "hola" }, { text: "hola" }, { text: "Echo: hola" }],
		});
	});
});
