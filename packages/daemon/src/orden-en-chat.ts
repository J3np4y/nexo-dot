/**
 * Shows in the chat an order done without a model (`ordenes.ts`). The engine sends no message events
 * for it, so the orders extension writes what was asked and the answer into the conversation, marked,
 * and this reads them back for the windows. Kept out of bridge.ts, which is the original app's.
 */
import { existsSync, readFileSync } from "node:fs";
import type { ServerPayload } from "@nexo-dot/protocol";

interface Message {
	role?: string;
	content?: { type?: string; text?: string }[];
	nexoOrden?: boolean;
}

const textOf = (message: Message) => message.content?.map((part) => part.text ?? "").join("") ?? "";

/** The order written after `offset` of the session file, as the windows get it; nothing otherwise. */
export function mensajesDeOrden(
	file: string | undefined,
	offset: number,
	nextId: () => number,
): ServerPayload[] {
	if (!file || !existsSync(file)) return [];
	let asked: Message | undefined;
	let answer: Message | undefined;
	for (const line of readFileSync(file).subarray(offset).toString("utf8").split("\n")) {
		try {
			const { type, message } = JSON.parse(line) as { type?: string; message?: Message };
			if (type !== "message" || !message) continue;
			if (message.role === "user") asked = message;
			else if (message.nexoOrden) answer = message;
		} catch {
			// A blank or half written line.
		}
	}
	if (!asked || !answer) return [];
	return [
		{ type: "user_message", messageId: `u${nextId()}`, text: textOf(asked) },
		{ type: "message_done", messageId: `m${nextId()}`, text: textOf(answer) },
	];
}
