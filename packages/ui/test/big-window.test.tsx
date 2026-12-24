import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatSurface } from "../src/components/ChatSurface.tsx";
import { type DotState, initialState } from "../src/store.ts";

const conversations = [
	{ id: "b.jsonl", title: "Current", updatedAt: "2026-10-08T10:00:00.000Z" },
	{ id: "a.jsonl", title: "Trip plan", updatedAt: "2026-10-07T10:00:00.000Z" },
];
const open: DotState = {
	...initialState,
	connection: "open",
	agentState: "idle",
	features: { conversations: true },
	conversationId: "b.jsonl",
	conversations,
};

function show(state: DotState = open, fullscreen = true, send = vi.fn()) {
	render(
		<ChatSurface
			variant="panel"
			state={state}
			send={send}
			dismiss={vi.fn()}
			panelWindow={{ fullscreen, setFullscreen: vi.fn() }}
		/>,
	);
	return send;
}

const sidebar = () => screen.getByRole("complementary", { name: "Barra de conversaciones" });
const entry = (name: RegExp) => within(sidebar()).getByRole("button", { name });

beforeEach(() => localStorage.clear());

describe("big window", () => {
	it("leaves the small panel as it was", () => {
		show(open, false);
		expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
	});

	it("shows no sidebar when there is a single continuous chat", () => {
		show({ ...open, features: { conversations: false } });
		expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
	});

	it("lists the conversations on the left with the open one marked", () => {
		const send = show();
		expect(send).toHaveBeenCalledWith({ type: "list_conversations" });
		expect(entry(/^Current/)).toHaveAttribute("aria-current", "true");
		expect(entry(/^Trip plan/)).not.toHaveAttribute("aria-current");
	});

	it("opens another conversation and starts a new one", async () => {
		const send = show();
		send.mockClear();
		await userEvent.click(entry(/^Trip plan/));
		await userEvent.click(entry(/^Nueva conversación/));
		await userEvent.click(entry(/^Current/));
		expect(send.mock.calls).toEqual([
			[{ type: "open_conversation", conversationId: "a.jsonl" }],
			[{ type: "new_conversation" }],
		]);
	});

	it("asks before stopping a running answer", async () => {
		const send = show({ ...open, agentState: "thinking" });
		send.mockClear();
		await userEvent.click(entry(/^Trip plan/));
		expect(screen.getByRole("alertdialog", { name: "Stop and switch?" })).toBeInTheDocument();
		expect(send).not.toHaveBeenCalled();
	});

	// Inside the desktop app window.confirm answers later, with a promise.
	it("deletes only after an explicit yes", async () => {
		const later = (value: unknown) => value as boolean;
		const confirm = vi
			.spyOn(window, "confirm")
			.mockReturnValueOnce(later(Promise.resolve(false)))
			.mockImplementationOnce(() => later(Promise.reject(new Error("not allowed"))))
			.mockReturnValueOnce(later(Promise.resolve(true)));
		const send = show();
		send.mockClear();
		const remove = () => within(sidebar()).getByRole("button", { name: "Eliminar «Trip plan»" });
		await userEvent.click(remove());
		await userEvent.click(remove());
		expect(send).not.toHaveBeenCalled();
		await userEvent.click(remove());
		expect(confirm).toHaveBeenLastCalledWith("¿Eliminar «Trip plan»?");
		expect(send.mock.calls).toEqual([[{ type: "delete_conversation", conversationId: "a.jsonl" }]]);
		confirm.mockRestore();
	});

	it("folds the sidebar and remembers it", async () => {
		show();
		await userEvent.click(entry(/^Ocultar la lista/));
		expect(within(sidebar()).queryByRole("button", { name: /^Trip plan/ })).not.toBeInTheDocument();
		expect(entry(/^Mostrar la lista/)).toHaveAttribute("aria-expanded", "false");
		expect(localStorage.getItem("nexo-dot.sidebar-folded")).toBe("1");
	});
});
