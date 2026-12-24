import type { ServerMessage } from "@nexo-dot/protocol";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChatSurface } from "../src/components/ChatSurface.tsx";
import { initialState, reduce } from "../src/store.ts";

/** An order done without a model arrives as these two messages, with no streaming before them. */
const state = [
	{ type: "user_message", messageId: "u1", text: "Sube el volumen", seq: 1 },
	{ type: "message_done", messageId: "m2", text: "Volumen subido.", seq: 2 },
].reduce((s, message) => reduce(s, { type: "server", message: message as ServerMessage }), initialState);

describe("an order done without a model", () => {
	it.each([
		["small panel", false],
		["big window", true],
	])("shows the order and its answer in the %s", (_name, fullscreen) => {
		render(
			<ChatSurface
				variant="panel"
				state={{ ...state, connection: "open" }}
				send={vi.fn()}
				dismiss={vi.fn()}
				panelWindow={{ fullscreen, setFullscreen: vi.fn() }}
			/>,
		);
		expect(screen.getByText("Sube el volumen")).toBeInTheDocument();
		expect(screen.getByText("Volumen subido.")).toBeInTheDocument();
	});
});
