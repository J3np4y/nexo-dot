import type { ServerPayload } from "@nexo-dot/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DotBridge } from "../src/bridge.ts";
import type { AgentRecord, AgentSupervisor } from "../src/supervisor.ts";
import { fakeSupervisor, waitFor } from "./helpers.ts";

const supervisors: AgentSupervisor[] = [];
afterEach(async () => {
	await Promise.all(supervisors.splice(0).map((s) => s.stop()));
});

async function setup(env: NodeJS.ProcessEnv, stopTimeoutMs = 300) {
	const { supervisor, dataDir } = fakeSupervisor({ env: { ...process.env, ...env } });
	supervisors.push(supervisor);
	const logs: string[] = [];
	const bridge = new DotBridge(supervisor, {
		dataDir,
		log: (line) => logs.push(line),
		stopTimeoutMs,
		features: { conversations: true },
	});
	const received: ServerPayload[] = [];
	const client = { send: (payload: ServerPayload) => received.push(payload) };
	bridge.attach(client);
	await supervisor.start();
	return { bridge, client, received, logs, supervisor, dataDir };
}

function gate() {
	let release!: () => void;
	const reached = new Promise<void>((resolve) => {
		release = resolve;
	});
	return { reached, release };
}

async function holdPrompt(n: number, env: NodeJS.ProcessEnv = {}, stopTimeoutMs?: number, expanded?: string) {
	const context = await setup(env, stopTimeoutMs);
	const { supervisor } = context;
	const request = supervisor.request.bind(supervisor);
	const prompt = gate();
	const accept = gate();
	let count = 0;
	supervisor.request = async (command, signal) => {
		if (command.type !== "prompt") return request(command, signal);
		if (++count === n) {
			prompt.release();
			await accept.reached;
		}
		return request(expanded ? { ...command, message: expanded } : command, signal);
	};
	return { ...context, prompt: prompt.reached, accept: accept.release };
}

describe("stopping before a switch", () => {
	it("switches within the stop budget and leaves a late prompt out of the new conversation", async () => {
		const { bridge, client, received, prompt, accept } = await holdPrompt(1, {}, 40);
		const sent = bridge.handle(client, { type: "send", text: "late prompt" });
		await prompt;
		const switched = bridge.handle(client, { type: "new_conversation" });
		try {
			expect(
				await Promise.race([
					switched.then(() => "switched"),
					new Promise((resolve) => setTimeout(() => resolve("blocked"), 500)),
				]),
			).toBe("switched");
			const history = received.findIndex((p) => p.type === "history");
			expect(received[history]).toMatchObject({ type: "history", messages: [] });

			accept();
			await sent;
			await bridge.handle(client, { type: "send", text: "new prompt" });
			await waitFor(() => received.some((p) => p.type === "message_done" && p.text === "Echo: new prompt"));
			const live = received.slice(history + 1);
			expect(live.filter((p) => p.type === "user_message")).toMatchObject([{ text: "new prompt" }]);
			const answers = live.filter((p) => p.type === "message_done");
			expect(answers).toMatchObject([{ text: "Echo: new prompt" }]);
			expect(new Set(live.filter((p) => p.type === "message_delta").map((p) => p.messageId))).toEqual(
				new Set(answers.map((p) => p.messageId)),
			);
			expect(live.filter((p) => p.type === "error")).toEqual([]);
			await bridge.handle(client, { type: "get_history" });
			expect(received.at(-1)).toMatchObject({
				type: "history",
				messages: [{ text: "new prompt" }, { text: "Echo: new prompt" }],
			});
		} finally {
			accept();
			await Promise.all([sent, switched]);
		}
	});

	it("switches within the stop budget even if the abort request has no reply", async () => {
		const { bridge, client, received, supervisor, prompt, accept } = await holdPrompt(
			1,
			{ FAKE_AGENT_IGNORE_ABORT: "1" },
			40,
		);
		const request = supervisor.request.bind(supervisor);
		const abort = gate();
		const ack = gate();
		const nextSession = gate();
		supervisor.request = async (command) => {
			const response = request(command);
			if (command.type === "abort") {
				abort.release();
				await ack.reached;
			}
			if (command.type === "new_session") nextSession.release();
			return response;
		};
		const sent = bridge.handle(client, { type: "send", text: "hang" });
		await prompt;
		const switched = bridge.handle(client, { type: "new_conversation" });
		try {
			await new Promise<void>((resolve) => setImmediate(resolve));
			accept();
			await abort.reached;
			expect(
				await Promise.race([
					nextSession.reached.then(() => "switched"),
					new Promise((resolve) => setTimeout(() => resolve("blocked"), 150)),
				]),
			).toBe("switched");
			await switched;
			const stopped = received.findIndex((p) => p.type === "message_done" && p.stopped);
			expect(stopped).toBeGreaterThanOrEqual(0);
			expect(received.findIndex((p) => p.type === "history")).toBeGreaterThan(stopped);
		} finally {
			ack.release();
			await Promise.all([sent, switched]);
		}
	});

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
	it.each([false, true])("shows an expanded template once, with Stop: %s", async (stop) => {
		const expanded = "Expanded template";
		const { bridge, client, received, prompt, accept } = await holdPrompt(
			2,
			{ FAKE_AGENT_CUT_MODELS: "fake-model" },
			undefined,
			expanded,
		);
		await bridge.handle(client, { type: "send", text: "/template" });
		await prompt;
		const stopped = stop ? bridge.handle(client, { type: "abort" }) : undefined;
		accept();
		await stopped;
		await waitFor(() => bridge.agentState === "idle");
		expect(received.filter((p) => p.type === "user_message")).toMatchObject([{ text: expanded }]);
		expect(received.filter((p) => p.type === "message_done")).toMatchObject([
			stop ? { stopped: true, text: "Half an ans" } : { text: `Echo: ${expanded}` },
		]);
		await bridge.handle(client, { type: "get_history" });
		expect(received.at(-1)).toMatchObject({
			type: "history",
			messages: stop ? [{ text: expanded }] : [{ text: expanded }, { text: `Echo: ${expanded}` }],
		});
	});

	it("filters a stopped retry when a window reconnects before the run settles", async () => {
		const { bridge, client, supervisor, prompt, accept } = await holdPrompt(
			2,
			{ FAKE_AGENT_FAILING_MODELS: "fake-model" },
			3000,
		);
		const records = supervisor as unknown as { handleRecord(record: AgentRecord): void };
		const handle = records.handleRecord.bind(supervisor);
		let held: AgentRecord | undefined;
		await bridge.handle(client, { type: "send", text: "hola" });
		await prompt;
		const spy = vi.spyOn(records, "handleRecord").mockImplementation((record) => {
			if (record.type === "agent_settled") held = record;
			else handle(record);
		});
		const stopped = bridge.handle(client, { type: "abort" });
		accept();
		const reconnected: ServerPayload[] = [];
		const window = { send: (payload: ServerPayload) => reconnected.push(payload) };
		try {
			await waitFor(() => held);
			bridge.attach(window);
			await bridge.handle(window, { type: "get_history" });
			expect(reconnected.at(-1)).toMatchObject({ type: "history", messages: [{ text: "hola" }] });
		} finally {
			spy.mockRestore();
			if (held) handle(held);
			await stopped;
		}
		await bridge.handle(window, { type: "get_history" });
		expect(reconnected.at(-1)).toMatchObject({ type: "history", messages: [{ text: "hola" }] });
	});

	it("keeps queued exchanges after the stopped turn, even when their text is identical", async () => {
		const { bridge, client, received, supervisor, prompt, accept } = await holdPrompt(1, {}, 3000);
		const sent = bridge.handle(client, { type: "send", text: "slow" });
		await prompt;
		const stopped = bridge.handle(client, { type: "abort" });
		accept();
		await sent;
		await bridge.handle(client, { type: "steer", text: "slow" });
		await bridge.handle(client, { type: "steer", text: "next" });
		await stopped;
		expect(supervisor.busy).toBe(false);
		expect(received.filter((p) => p.type === "user_message")).toMatchObject([
			{ text: "slow" },
			{ text: "slow" },
			{ text: "next" },
		]);
		expect(received.filter((p) => p.type === "message_done")).toMatchObject([
			{ text: "", stopped: true },
			{ text: "Echo: slow" },
			{ text: "Echo: next" },
		]);
		await bridge.handle(client, { type: "get_history" });
		expect(received.at(-1)).toMatchObject({
			type: "history",
			messages: [
				{ role: "user", text: "slow" },
				{ role: "user", text: "slow" },
				{ role: "assistant", text: "Echo: slow" },
				{ role: "user", text: "next" },
				{ role: "assistant", text: "Echo: next" },
			],
		});
	});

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
