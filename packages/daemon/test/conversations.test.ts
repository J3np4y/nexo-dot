import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	CONTINUE_PROMPT,
	historyFromMessages,
	pageHistory,
	resolveConversation,
} from "../src/conversations.ts";
import { tempDir } from "./helpers.ts";
import { canCreateFileSymlinks, symlinkDirectory } from "./support/fixture-capabilities.ts";

describe("historyFromMessages", () => {
	it("shows a message asked again of other models once, with the answer that came", () => {
		const failed = { role: "assistant", content: [], stopReason: "error", errorMessage: "429" };
		const history = historyFromMessages([
			{ role: "user", content: "prueba" },
			failed,
			{ role: "user", content: "prueba" },
			failed,
			{ role: "user", content: "prueba" },
			{ role: "assistant", content: [{ type: "text", text: "hola" }] },
		]);
		expect(history.map((m) => [m.role, m.text])).toEqual([
			["user", "prueba"],
			["assistant", "hola"],
		]);
	});
});

describe("historyFromMessages, answers cut half way", () => {
	const cut = { role: "assistant", content: [{ type: "text", text: "Half" }], stopReason: "error" };
	const whole = { role: "assistant", content: [{ type: "text", text: "hola" }] };
	const texts = (messages: unknown[]) => historyFromMessages(messages).map((m) => [m.role, m.text]);
	const asked = { role: "user", content: "prueba" };

	it("shows only the answer that replaced a cut one", () => {
		const shown = [
			["user", "prueba"],
			["assistant", "hola"],
		];
		expect(texts([asked, cut, asked, whole])).toEqual(shown);
		expect(texts([asked, cut, whole])).toEqual(shown);
		const go = { role: "user", content: CONTINUE_PROMPT };
		expect(texts([asked, cut, go, whole])).toEqual(shown);
	});

	it("keeps a cut answer nothing replaced", () => {
		expect(texts([asked, cut])).toEqual([
			["user", "prueba"],
			["assistant", "Half"],
		]);
		expect(texts([asked, cut, { role: "user", content: "otra" }]).at(1)).toEqual(["assistant", "Half"]);
	});

	it("keeps a stopped partial reply and a later identical exchange on separate history pages", () => {
		const file = join(tempDir(), "chat.jsonl");
		const messages = [asked, cut, asked, whole, asked, whole];
		writeFileSync(
			file,
			messages.map((message, id) => JSON.stringify({ type: "message", id: String(id), message })).join("\n"),
		);
		pageHistory([file], 2); // Prime the cache before Dot records the stop.
		const omissions = new Map([[file, new Set(["2", "3"])]]);
		const latest = pageHistory([file], 2, undefined, omissions);
		expect(latest.hasEarlier).toBe(true);
		expect(latest.messages.map((m) => m.text)).toEqual(["prueba", "hola"]);
		const earlier = pageHistory([file], 2, latest.messages[0]?.id, omissions);
		expect(earlier.messages.map((m) => m.text)).toEqual(["prueba", "Half"]);
	});
});

describe("resolveConversation", () => {
	it("resolves a session file inside the sessions folder", () => {
		const sessions = join(tempDir(), "sessions");
		mkdirSync(join(sessions, "nested"), { recursive: true });
		writeFileSync(join(sessions, "nested", "a.jsonl"), "");
		expect(resolveConversation(sessions, "nested/a.jsonl")).toBe(join(sessions, "nested", "a.jsonl"));
		expect(resolveConversation(sessions, "../a.jsonl")).toBeUndefined();
	});

	it.skipIf(!canCreateFileSymlinks("conversations: a session file reached through a symlink"))(
		"refuses a file symlink that leads outside the sessions folder",
		() => {
			const root = tempDir();
			const sessions = join(root, "sessions");
			mkdirSync(join(root, "elsewhere"), { recursive: true });
			mkdirSync(sessions);
			writeFileSync(join(root, "elsewhere", "secret.jsonl"), "");
			symlinkSync(join(root, "elsewhere", "secret.jsonl"), join(sessions, "link.jsonl"));
			expect(resolveConversation(sessions, "link.jsonl")).toBeUndefined();
		},
	);

	it("refuses a linked folder that leads outside the sessions folder", () => {
		const root = tempDir();
		const sessions = join(root, "sessions");
		mkdirSync(join(root, "elsewhere"), { recursive: true });
		mkdirSync(sessions);
		writeFileSync(join(root, "elsewhere", "secret.jsonl"), "");
		symlinkDirectory(join(root, "elsewhere"), join(sessions, "dir"));
		expect(resolveConversation(sessions, "dir/secret.jsonl")).toBeUndefined();
	});
});
