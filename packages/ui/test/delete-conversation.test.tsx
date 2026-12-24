import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ChatSurface } from "../src/components/ChatSurface.tsx";
import { initialState } from "../src/store.ts";

// Inside the desktop app window.confirm answers later, with a promise.
describe("deleting a conversation from the panel", () => {
	it("sends nothing until the answer is yes", async () => {
		const confirm = vi
			.spyOn(window, "confirm")
			.mockReturnValueOnce(Promise.resolve(false) as unknown as boolean)
			.mockReturnValueOnce(Promise.resolve(true) as unknown as boolean);
		const send = vi.fn();
		render(
			<ChatSurface
				variant="panel"
				state={{
					...initialState,
					connection: "open",
					agentState: "idle",
					features: { conversations: true },
					conversationId: "b.jsonl",
					conversations: [{ id: "a.jsonl", title: "Trip plan", updatedAt: "2026-10-07T10:00:00.000Z" }],
				}}
				send={send}
				dismiss={vi.fn()}
			/>,
		);
		await userEvent.click(screen.getByRole("button", { name: "Conversations" }));
		send.mockClear();
		await userEvent.click(screen.getByRole("button", { name: "Delete conversation" }));
		expect(send).not.toHaveBeenCalled();
		await userEvent.click(screen.getByRole("button", { name: "Delete conversation" }));
		expect(send.mock.calls).toEqual([[{ type: "delete_conversation", conversationId: "a.jsonl" }]]);
		confirm.mockRestore();
	});
});
