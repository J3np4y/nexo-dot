import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ServerPayload } from "@nexo-dot/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DotBridge } from "../src/bridge.ts";
import { conversationIdOf } from "../src/conversations.ts";
import type { AgentRecord, AgentSupervisor, SupervisorOptions } from "../src/supervisor.ts";
import { fakeSupervisor, tempDir, waitFor } from "./helpers.ts";

const supervisors: AgentSupervisor[] = [];
afterEach(async () => {
	await Promise.all(supervisors.splice(0).map((s) => s.stop()));
});

async function setup(env: NodeJS.ProcessEnv, stopTimeoutMs = 300, options?: Partial<SupervisorOptions>) {
	const { supervisor, dataDir } = fakeSupervisor({ env: { ...process.env, ...env }, ...options });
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

describe("sending while Stop replaces the engine for a conversation change", () => {
	async function pendingSwitch(outcome?: "cancel" | "crash" | "keep crashing") {
		const dataDir = tempDir();
		const stdinLog = join(dataDir, "stdin.jsonl");
		let spawns = 0;
		let target: string | undefined;
		const context = await setup({ FAKE_AGENT_STDIN_FILE: stdinLog }, 40, {
			dataDir,
			startTimeoutMs: 1200,
			prepareSpawn: () => {
				spawns += 1;
				if (spawns === 1) return { FAKE_AGENT_HOLD_PROMPT: "late prompt" };
				if (outcome === "keep crashing" || (outcome === "crash" && spawns === 2)) {
					return { FAKE_AGENT_EXIT_ON_START: "1" };
				}
				return { FAKE_AGENT_CANCEL_SWITCH: outcome === "cancel" ? target : undefined };
			},
		});
		const { bridge, client, received, supervisor } = context;
		const settled = (text: string) =>
			waitFor(() => received.some((p) => p.type === "message_done" && p.text === text));
		const seed = async (text: string) => {
			await bridge.handle(client, { type: "send", text });
			await settled(`Echo: ${text}`);
		};
		target = supervisor.sessionFile as string;
		const targetId = conversationIdOf(join(dataDir, "sessions"), target);
		await seed("target");
		await bridge.handle(client, { type: "new_conversation" });
		const previous = supervisor.sessionFile as string;
		const previousId = conversationIdOf(join(dataDir, "sessions"), previous);
		await seed("previous");

		const reachedRestart = gate();
		const unsubscribe = supervisor.onEvent((e) => {
			if (e.type !== "supervisor_state" || e.state !== "restarting") return;
			unsubscribe();
			reachedRestart.release();
		});
		const reachedSwitch = gate();
		const releaseSwitch = gate();
		const request = supervisor.request.bind(supervisor);
		supervisor.request = async (command, signal) => {
			if (command.type === "new_session" || command.type === "switch_session") {
				reachedSwitch.release();
				await releaseSwitch.reached;
			}
			return request(command, signal);
		};
		const late = bridge.handle(client, { type: "send", text: "late prompt" });
		await waitFor(() => readFileSync(stdinLog, "utf8").includes('"message":"late prompt"'));
		const start = received.length;
		const change = (action: "create" | "open") =>
			bridge.handle(
				client,
				action === "create"
					? { type: "new_conversation" }
					: { type: "open_conversation", conversationId: targetId },
			);
		const next = { type: "send", text: "next prompt", requestId: "pending-send" } as const;
		const history = async () => {
			await bridge.handle(client, { type: "get_history" });
			const page = received.at(-1);
			expect(page?.type).toBe("history");
			return page?.type === "history" ? page.messages.map((m) => m.text) : [];
		};
		return {
			...context,
			start,
			targetId,
			previousId,
			previous,
			next,
			late,
			settled,
			change,
			history,
			reachedRestart: reachedRestart.reached,
			reachedSwitch: reachedSwitch.reached,
			releaseSwitch: releaseSwitch.release,
		};
	}

	it.each([
		["create", "immediately"],
		["create", "during startup"],
		["create", "awaiting confirmation"],
		["open", "immediately"],
		["open", "during startup"],
		["open", "awaiting confirmation"],
	] as const)("sends once after history when asked to %s, %s", async (action, timing) => {
		const c = await pendingSwitch();
		const changed = c.change(action);
		if (timing === "during startup") await c.reachedRestart;
		if (timing === "awaiting confirmation") await c.reachedSwitch;
		const sent = c.bridge.handle(c.client, c.next);
		c.releaseSwitch();
		await Promise.all([c.late, changed, sent]);
		await c.settled("Echo: next prompt");

		expect(readFileSync(c.previous, "utf8")).toContain("Echo: late prompt");
		const live = c.received.slice(c.start);
		const history = live.findIndex((p) => p.type === "history");
		expect(history).toBeGreaterThanOrEqual(0);
		expect(live.findIndex((p) => p.type === "user_message" && p.text === "next prompt")).toBeGreaterThan(
			history,
		);
		expect(
			live.slice(history + 1).filter((p) => p.type === "user_message" || p.type === "message_done"),
		).toMatchObject([
			{ type: "user_message", text: "next prompt" },
			{ type: "message_done", text: "Echo: next prompt" },
		]);
		expect(await c.history()).toEqual([
			...(action === "open" ? ["target", "Echo: target"] : []),
			"next prompt",
			"Echo: next prompt",
		]);
		expect(live.filter((p) => p.type === "error")).toEqual([]);
	});

	it.each(["delete", "cancel"] as const)(
		"leaves the send unsent when the target is %s while waiting",
		async (outcome) => {
			const c = await pendingSwitch(outcome === "cancel" ? outcome : undefined);
			const changed = c.change("open");
			await c.reachedSwitch;
			const sent = c.bridge.handle(c.client, c.next);
			try {
				if (outcome === "delete") {
					await c.bridge.handle({ send() {} }, { type: "delete_conversation", conversationId: c.targetId });
				}
			} finally {
				c.releaseSwitch();
			}
			await Promise.all([c.late, changed, sent]);
			const live = c.received.slice(c.start);
			expect(live.filter((p) => p.type === "history")).toEqual([]);
			expect(live.filter((p) => p.type === "user_message" && p.text === "next prompt")).toEqual([]);
			expect(live.filter((p) => p.type === "error")).toContainEqual(
				expect.objectContaining({ code: "command_failed", message: expect.stringContaining("not sent") }),
			);
			const previousHistory = await c.history();
			expect(previousHistory).not.toContain("next prompt");
			expect(previousHistory).not.toContain("Echo: next prompt");
			if (outcome === "cancel") {
				await c.change("create");
				expect(await c.history()).toEqual([]);
			}
		},
	);

	it("runs the next conversation change and its send after a cancelled change", async () => {
		const c = await pendingSwitch("cancel");
		const cancelled = c.change("open");
		await c.reachedSwitch;
		const unsent = c.bridge.handle(c.client, c.next);
		const created = c.change("create");
		const sent = c.bridge.handle(c.client, { type: "send", text: "for the new chat" });
		c.releaseSwitch();
		await Promise.all([c.late, cancelled, unsent, created, sent]);
		await c.settled("Echo: for the new chat");
		const live = c.received.slice(c.start);
		expect(live.filter((p) => p.type === "history")).toMatchObject([{ messages: [] }]);
		expect(await c.history()).toEqual(["for the new chat", "Echo: for the new chat"]);
		await c.bridge.handle(c.client, { type: "open_conversation", conversationId: c.previousId });
		expect(await c.history()).not.toContain("next prompt");
	});

	it("keeps the original send through a failed startup and sends it once to the opened conversation", async () => {
		const c = await pendingSwitch("crash");
		const changed = c.change("open");
		await c.reachedRestart;
		const sent = c.bridge.handle(c.client, c.next);
		c.releaseSwitch();
		await Promise.all([c.late, changed, sent]);
		const live = c.received.slice(c.start);
		expect(live.filter((p) => p.type === "error")).toEqual([]);
		await c.settled("Echo: next prompt");
		const changedHistory = c.received.findIndex(
			(p, index) => index >= c.start && p.type === "history" && p.conversationId === c.targetId,
		);
		expect(changedHistory).toBeGreaterThanOrEqual(c.start);
		expect(
			c.received.findIndex((p) => p.type === "user_message" && p.text === "next prompt"),
		).toBeGreaterThan(changedHistory);
		await c.bridge.handle(c.client, c.next);
		expect(await c.history()).toEqual(["target", "Echo: target", "next prompt", "Echo: next prompt"]);
		await c.bridge.handle(c.client, { type: "open_conversation", conversationId: c.previousId });
		const previousHistory = await c.history();
		expect(previousHistory.slice(0, 2)).toEqual(["previous", "Echo: previous"]);
		expect(previousHistory).not.toContain("next prompt");
		expect(previousHistory).not.toContain("Echo: next prompt");
	});

	it("submits a send waiting on recovery before a later request to reopen the previous conversation", async () => {
		const c = await pendingSwitch("crash");
		const destinations: string[] = [];
		const request = c.supervisor.request.bind(c.supervisor);
		c.supervisor.request = async (command, signal) => {
			if (command.type === "prompt" && command.message === c.next.text && c.supervisor.sessionFile) {
				destinations.push(conversationIdOf(join(c.dataDir, "sessions"), c.supervisor.sessionFile));
			}
			return request(command, signal);
		};
		const changed = c.change("open");
		await c.reachedRestart;
		const sent = c.bridge.handle(c.client, c.next);
		const reopened = c.bridge.handle(c.client, { type: "open_conversation", conversationId: c.previousId });
		c.releaseSwitch();
		await Promise.all([c.late, changed, sent, reopened]);

		expect(destinations).toEqual([c.targetId]);
		const histories = c.received.slice(c.start).filter((p) => p.type === "history");
		expect(histories.map((p) => p.conversationId)).toEqual([c.targetId, c.previousId]);
		expect(await c.history()).not.toContain("next prompt");
	});

	it("ends the wait when the replacement engine keeps crashing", async () => {
		const c = await pendingSwitch("keep crashing");
		const changed = c.change("open");
		await c.reachedRestart;
		const sent = c.bridge.handle(c.client, c.next);
		c.releaseSwitch();
		await Promise.all([c.late, changed, sent]);
		expect(c.supervisor.state).toBe("restarting");
		const live = c.received.slice(c.start);
		expect(live.filter((p) => p.type === "history")).toEqual([]);
		expect(live.filter((p) => p.type === "error")).toMatchObject([
			{ code: "agent_unavailable" },
			{ code: "command_failed", message: expect.stringContaining("not sent") },
		]);
		expect(c.logs).toContain("command open_conversation failed: Agent did not recover in time");
	});
});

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
