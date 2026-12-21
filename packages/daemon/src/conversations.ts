import {
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	readSync,
	realpathSync,
	renameSync,
	statSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { Activity, ConversationSummary, HistoryMessage } from "@nexo-dot/protocol";
import { describeTool, textOf } from "./presentation.ts";
import { writePrivateFile } from "./private-file.ts";
import { splitAttachments } from "./uploads.ts";
import { presentText } from "./white-label.ts";

const TITLE_SCAN_BYTES = 256 * 1024;
const TITLE_LENGTH = 60;
const PAGE_ID = /^s(\d+)-(\d+)$/;
const CACHED_FILES = 8;
const DISCARDED_REPLY = Symbol("discarded reply");

/** Session files under `sessionDir` (and one level of subfolders), newest first. */
export function listConversations(sessionDir: string): ConversationSummary[] {
	if (!existsSync(sessionDir)) return [];
	const files: { path: string; mtime: Date }[] = [];
	for (const entry of readdirSync(sessionDir, { withFileTypes: true })) {
		const path = join(sessionDir, entry.name);
		if (entry.isFile() && entry.name.endsWith(".jsonl")) files.push({ path, mtime: statSync(path).mtime });
		if (entry.isDirectory()) {
			for (const nested of readdirSync(path, { withFileTypes: true })) {
				if (nested.isFile() && nested.name.endsWith(".jsonl")) {
					const nestedPath = join(path, nested.name);
					files.push({ path: nestedPath, mtime: statSync(nestedPath).mtime });
				}
			}
		}
	}
	return files
		.sort((a, b) => b.mtime.getTime() - a.mtime.getTime())
		.map(({ path, mtime }) => ({
			id: conversationIdOf(sessionDir, path),
			title: titleOf(path),
			updatedAt: mtime.toISOString(),
		}));
}

export function conversationIdOf(sessionDir: string, sessionFile: string): string {
	return relative(sessionDir, sessionFile).split(sep).join("/");
}

/**
 * Resolves a client-supplied id to a session file inside `sessionDir`, or
 * undefined. Symlinks are followed before the check, so none can lead outside.
 */
export function resolveConversation(sessionDir: string, id: string): string | undefined {
	if (!id.endsWith(".jsonl") || id.includes("\0")) return undefined;
	const root = resolve(sessionDir);
	const path = resolve(root, id);
	if (!path.startsWith(root + sep) || !existsSync(path)) return undefined;
	const real = realpathSync(path);
	if (!real.startsWith(realpathSync(root) + sep)) return undefined;
	return statSync(real).isFile() ? path : undefined;
}

/**
 * Takes a conversation out of the list by moving its file to `deleted-conversations` next to the
 * sessions folder: gone from the app, still recoverable by hand.
 */
export function archiveConversation(sessionDir: string, path: string): void {
	const trash = join(dirname(resolve(sessionDir)), "deleted-conversations");
	mkdirSync(trash, { recursive: true });
	renameSync(path, join(trash, `${Date.now()}_${basename(path)}`));
}

function titleOf(path: string): string {
	let name: string | undefined;
	let firstUser: string | undefined;
	for (const line of readHead(path).split("\n")) {
		if (!line.trim()) continue;
		let record: Record<string, unknown>;
		try {
			record = JSON.parse(line) as Record<string, unknown>;
		} catch {
			continue;
		}
		if (record.type === "session_info") name = typeof record.name === "string" ? record.name : undefined;
		const message = (record.message ?? record) as { role?: unknown };
		if (firstUser === undefined && message.role === "user") {
			const { text, attachments } = splitAttachments(textOf(message));
			firstUser = text || attachments.map((a) => a.name).join(", ");
		}
	}
	const title = (name ?? firstUser ?? "").replace(/\s+/g, " ").trim();
	if (!title) return "New conversation";
	return title.length > TITLE_LENGTH ? `${title.slice(0, TITLE_LENGTH - 1)}…` : title;
}

function readHead(path: string): string {
	const fd = openSync(path, "r");
	try {
		const buffer = Buffer.alloc(TITLE_SCAN_BYTES);
		const bytes = readSync(fd, buffer, 0, TITLE_SCAN_BYTES, 0);
		return buffer.subarray(0, bytes).toString("utf8");
	} finally {
		closeSync(fd);
	}
}

/** The messages a session file records, in order; context-only entries (summaries, handoffs) are not messages. */
export function readSessionMessages(file: string): unknown[] {
	return sessionMessages(file).map((entry) => entry.message);
}

function sessionMessages(file: string, offset = 0): { id?: string; message: unknown }[] {
	if (!existsSync(file)) return [];
	const messages: { id?: string; message: unknown }[] = [];
	for (const line of readFileSync(file).subarray(offset).toString("utf8").split("\n")) {
		if (!line.includes('"message"')) continue;
		try {
			const { type, id, message } = JSON.parse(line) as { type?: unknown; id?: unknown; message?: unknown };
			if (type === "message" && message)
				messages.push({ ...(typeof id === "string" ? { id } : {}), message });
		} catch {
			// A torn last line while the engine writes; it is read again next time.
		}
	}
	return messages;
}

/** Resolve discarded events before later queued messages with identical content. */
export function discardedEntryIds(file: string, offset: number, discarded: readonly string[]): string[] {
	const unmatched = [...discarded];
	const ids: string[] = [];
	for (const { id, message } of sessionMessages(file, offset)) {
		if (!id) continue;
		const match = unmatched.lastIndexOf(JSON.stringify(message));
		if (match < 0) continue;
		ids.push(id);
		unmatched.splice(match, 1);
		if (unmatched.length === 0) break;
	}
	return ids;
}

/** Dot's display exclusions, keyed by session file and stable engine entry id. */
export class HistoryOmissions {
	readonly entries = new Map<string, ReadonlySet<string>>();
	private readonly path: string;

	constructor(path: string, log: (message: string) => void) {
		this.path = path;
		try {
			if (!existsSync(path)) return;
			const files = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
			for (const [file, ids] of Object.entries(files)) {
				if (Array.isArray(ids)) this.entries.set(file, new Set(ids.filter((id) => typeof id === "string")));
			}
		} catch (error) {
			log(`could not read stopped history: ${(error as Error).message}`);
		}
	}

	add(file: string, ids: string[]): void {
		if (ids.length === 0) return;
		const path = resolve(file);
		const previous = this.entries.get(path);
		if (previous && ids.every((id) => previous.has(id))) return;
		this.entries.set(path, new Set([...(previous ?? []), ...ids]));
		const data = Object.fromEntries([...this.entries].map(([key, set]) => [key, [...set]]));
		writePrivateFile(this.path, `${JSON.stringify(data)}\n`);
	}
}

const turnCache = new Map<
	string,
	{ size: number; mtimeMs: number; omitted: ReadonlySet<string> | undefined; turns: HistoryMessage[] }
>();

/** The display turns of one session file, cached while the file is unchanged (earlier files never change). */
function sessionTurns(file: string, omitted: ReadonlySet<string> | undefined): HistoryMessage[] {
	if (!existsSync(file)) return [];
	const { size, mtimeMs } = statSync(file);
	const cached = turnCache.get(file);
	if (cached?.size === size && cached.mtimeMs === mtimeMs && cached.omitted === omitted) return cached.turns;
	const messages = sessionMessages(file).flatMap(({ id, message }) => {
		if (!id || !omitted?.has(id)) return [message];
		return (message as AgentMessage).role === "assistant" ? [DISCARDED_REPLY] : [];
	});
	const turns = historyFromMessages(messages);
	turnCache.delete(file);
	turnCache.set(file, { size, mtimeMs, omitted, turns });
	if (turnCache.size > CACHED_FILES) turnCache.delete(turnCache.keys().next().value as string);
	return turns;
}

export interface HistoryPage {
	messages: HistoryMessage[];
	hasEarlier: boolean;
}

/**
 * One page of the chat kept in `chain` (session files, oldest first; the last
 * one is open), ending just before the message `before`, or at the newest one.
 * Ids are `s<file index>-<turn number>`, which stay valid while the chain grows.
 * An unknown `before` yields an empty page.
 */
export function pageHistory(
	chain: string[],
	limit: number,
	before?: string,
	omissions?: ReadonlyMap<string, ReadonlySet<string>>,
): HistoryPage {
	const turnsIn = (path: string) => sessionTurns(path, omissions?.get(resolve(path)));
	let file = chain.length - 1;
	let end = Number.POSITIVE_INFINITY;
	if (before !== undefined) {
		const match = PAGE_ID.exec(before);
		if (!match || Number(match[1]) >= chain.length) return { messages: [], hasEarlier: false };
		file = Number(match[1]);
		end = Number(match[2]) - 1;
	}
	const page: HistoryMessage[] = [];
	for (; file >= 0; file--, end = Number.POSITIVE_INFINITY) {
		const turns = turnsIn(chain[file] as string).slice(0, end);
		const start = Math.max(0, turns.length - (limit - page.length));
		const earlier = file < chain.length - 1 ? { earlier: true as const } : {};
		page.unshift(
			...turns.slice(start).map((turn, i) => ({ ...turn, id: `s${file}-${start + i + 1}`, ...earlier })),
		);
		if (page.length >= limit) {
			const more = start > 0 || chain.slice(0, file).some((path) => turnsIn(path).length > 0);
			return { messages: page, hasEarlier: more };
		}
	}
	return { messages: page, hasEarlier: false };
}

/**
 * Asked instead of the message itself when tools already ran, so their actions are not done twice.
 * The chat never shows it.
 */
export const CONTINUE_PROMPT =
	"[Dot] The previous model failed half way. Continue my last request from where it stopped, and do not repeat actions already done.";

type AgentMessage = {
	role?: string;
	content?: unknown;
	toolCallId?: string;
	isError?: boolean;
	stopReason?: string;
};

/** Converts Pi `get_messages` output into display messages; consecutive assistant messages form one turn. */
export function historyFromMessages(messages: unknown[]): HistoryMessage[] {
	const failed = new Set<string>();
	for (const raw of messages) {
		const m = raw as AgentMessage;
		if (m.role === "toolResult" && m.isError && m.toolCallId) failed.add(m.toolCallId);
	}
	const history: HistoryMessage[] = [];
	let index = 0;
	// The assistant turn whose last answer failed, and its text before that answer.
	let cut: { turn: HistoryMessage; before: string } | undefined;
	let stoppedTurn: HistoryMessage | undefined;
	for (const raw of messages) {
		if (raw === DISCARDED_REPLY) {
			// Close the failed turn so a later identical user message starts a new turn.
			const last = history.at(-1);
			if (last?.role === "assistant") stoppedTurn = last;
			cut = undefined;
			continue;
		}
		const m = raw as AgentMessage;
		if (m.role === "user") {
			const { text, attachments } = splitAttachments(textOf(m));
			// A failed answer, then the same message again (or Dot asking to continue), is that message
			// asked of another model: shown once, and its answer replaces the failed one.
			const last = history.at(-1);
			const before = history.at(-2);
			if (text === CONTINUE_PROMPT && attachments.length === 0) continue;
			if (
				last?.role === "assistant" &&
				last !== stoppedTurn &&
				(cut?.turn === last || (!last.text && last.activities.length === 0)) &&
				before?.role === "user" &&
				before.text === text &&
				attachments.length === 0
			) {
				continue;
			}
			history.push({
				id: `h${++index}`,
				role: "user",
				text,
				activities: [],
				...(attachments.length > 0 ? { attachments } : {}),
			});
			continue;
		}
		if (m.role !== "assistant") continue;
		let turn = history.at(-1);
		if (turn?.role !== "assistant") {
			turn = { id: `h${++index}`, role: "assistant", text: "", activities: [] };
			history.push(turn);
		}
		const text = presentText(textOf(m));
		const errored = m.stopReason === "error";
		if (cut?.turn === turn && (text || !errored)) {
			turn.text = cut.before;
			cut = undefined;
		}
		if (errored && text) cut = { turn, before: turn.text };
		if (text) turn.text = turn.text ? `${turn.text}\n\n${text}` : text;
		turn.activities.push(...activitiesOf(m, failed));
	}
	return history;
}

function activitiesOf(message: AgentMessage, failed: Set<string>): Activity[] {
	if (!Array.isArray(message.content)) return [];
	return message.content.flatMap((block: unknown) => {
		const b = block as { type?: string; id?: string; name?: string; arguments?: unknown };
		if (b?.type !== "toolCall" || typeof b.name !== "string") return [];
		const id = b.id ?? b.name;
		const status = failed.has(id) ? "failed" : "done";
		return [{ id, ...describeTool(b.name, b.arguments, status), status } as Activity];
	});
}
