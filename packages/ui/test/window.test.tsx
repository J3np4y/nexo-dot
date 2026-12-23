import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DotState, initialState } from "../src/store.ts";

/** Hide the Dot and full-screen chat (S26), through the panel and its mocked Tauri commands. */
const h = vi.hoisted(() => ({
	tauri: true,
	fullscreen: false,
	computer: { active: false } as unknown,
	invoke: vi.fn(),
	listeners: new Map<string, (event: { payload: unknown }) => void>(),
	state: undefined as unknown as DotState,
}));

vi.mock("@tauri-apps/api/core", () => ({
	isTauri: () => h.tauri,
	invoke: (command: string, args?: unknown) => h.invoke(command, args),
}));

vi.mock("@tauri-apps/api/event", () => ({
	listen: async (name: string, handler: (event: { payload: unknown }) => void) => {
		h.listeners.set(name, handler);
		return () => h.listeners.delete(name);
	},
}));

// As in computer.test.tsx: the panel's other desktop events are not under test, and concurrent first
// imports of the mocked event module can reach the real one.
vi.mock("../src/desktop.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("../src/desktop.ts")>()),
	onDesktopEvent: async () => () => {},
}));

vi.mock("../src/useDot.ts", () => ({
	useDot: () => ({ state: h.state, send: () => {}, dismiss: () => {}, dispatch: () => {} }),
}));

async function renderApp(search: string) {
	window.history.replaceState(null, "", `/${search}`);
	const { App } = await import("../src/App.tsx");
	return render(<App />);
}

const invoked = (command: string) => h.invoke.mock.calls.filter(([c]) => c === command);
const lastArgs = (command: string) => invoked(command).at(-1)?.[1];
const chat = (container: HTMLElement) => container.querySelector(".chat");

beforeEach(() => {
	h.tauri = true;
	h.fullscreen = false;
	h.computer = { active: false };
	h.listeners.clear();
	h.state = { ...initialState, connection: "open", agentState: "idle" };
	h.invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
		switch (command) {
			case "connection_info":
				return new Promise(() => {});
			case "set_panel_fullscreen":
				h.fullscreen = args?.on === true;
				return h.fullscreen;
			case "computer_status":
				return h.computer;
			default:
				return null;
		}
	});
});

afterEach(() => {
	window.history.replaceState(null, "", "/");
});

describe("no floating glyph (Mascota replaces it)", () => {
	it("the panel header has no glyph button and calls no glyph command", async () => {
		await renderApp("?surface=panel");
		await screen.findByRole("button", { name: "Pantalla completa" });
		expect(screen.queryByRole("button", { name: /the Dot/ })).toBeNull();
		expect(invoked("glyph_hidden")).toHaveLength(0);
		expect(h.listeners.has("dot://glyph")).toBe(false);
	});

	it("the panel still reports the assistant state, which drives the tray icon", async () => {
		await renderApp("?surface=panel");
		await waitFor(() => expect(invoked("set_dot_state")).toHaveLength(1));
	});

	it("keeps the computer-control banner, yolo included", async () => {
		h.computer = { active: true, endsAt: Date.now() + 60_000, yolo: true };
		await renderApp("?surface=panel");
		const banner = await screen.findByRole("region", { name: "Control del equipo" });
		expect(banner).toHaveTextContent(/yolo/i);
	});
});

describe("full-screen chat (S26.2)", () => {
	it("the header button fills the screen and the same button restores it", async () => {
		const { container } = await renderApp("?surface=panel");
		const fullScreen = await screen.findByRole("button", { name: "Pantalla completa" });
		expect(fullScreen).toHaveAttribute("title", "Pantalla completa (Ctrl+Shift+F)");
		await userEvent.click(fullScreen);
		expect(h.invoke).toHaveBeenCalledWith("set_panel_fullscreen", { on: true });
		const exit = await screen.findByRole("button", { name: "Salir de pantalla completa" });
		expect(chat(container)).toHaveClass("chat-fullscreen");

		await userEvent.click(exit);
		expect(lastArgs("set_panel_fullscreen")).toEqual({ on: false });
		await screen.findByRole("button", { name: "Pantalla completa" });
		expect(chat(container)).not.toHaveClass("chat-fullscreen");
	});

	it("⌘⇧F toggles full screen while the panel has focus", async () => {
		const { container } = await renderApp("?surface=panel");
		await screen.findByRole("button", { name: "Pantalla completa" });
		fireEvent.keyDown(window, { key: "F", code: "KeyF", metaKey: true, shiftKey: true });
		await waitFor(() => expect(chat(container)).toHaveClass("chat-fullscreen"));
		fireEvent.keyDown(window, { key: "F", code: "KeyF", metaKey: true, shiftKey: true });
		await waitFor(() => expect(chat(container)).not.toHaveClass("chat-fullscreen"));
		// Plain ⌘F (find) and ⇧F (typing a capital F) are left alone.
		fireEvent.keyDown(window, { key: "f", code: "KeyF", metaKey: true });
		fireEvent.keyDown(window, { key: "F", code: "KeyF", shiftKey: true });
		expect(invoked("set_panel_fullscreen")).toHaveLength(2);
	});

	it("Esc restores from full screen first and hides the panel only after that", async () => {
		const { container } = await renderApp("?surface=panel");
		await userEvent.click(await screen.findByRole("button", { name: "Pantalla completa" }));
		await waitFor(() => expect(chat(container)).toHaveClass("chat-fullscreen"));

		fireEvent.keyDown(window, { key: "Escape" });
		await waitFor(() => expect(chat(container)).not.toHaveClass("chat-fullscreen"));
		expect(lastArgs("set_panel_fullscreen")).toEqual({ on: false });
		expect(invoked("hide_panel")).toHaveLength(0);

		fireEvent.keyDown(window, { key: "Escape" });
		expect(invoked("hide_panel")).toHaveLength(1);
		expect(invoked("set_panel_fullscreen")).toHaveLength(2);
	});

	it("leaves an Esc that something inside the panel already handled alone", async () => {
		const { container } = await renderApp("?surface=panel");
		await userEvent.click(await screen.findByRole("button", { name: "Pantalla completa" }));
		await waitFor(() => expect(chat(container)).toHaveClass("chat-fullscreen"));
		const box = screen.getByRole("textbox", { name: "Mensaje" });
		box.addEventListener("keydown", (event) => event.preventDefault());

		fireEvent.keyDown(box, { key: "Escape" });
		expect(chat(container)).toHaveClass("chat-fullscreen");
		expect(invoked("set_panel_fullscreen")).toHaveLength(1);
		expect(invoked("hide_panel")).toHaveLength(0);
	});

	it("gives the conversation a readable centered column in full screen", async () => {
		const stylesheet = "../src/styles.css";
		const css = readFileSync(fileURLToPath(new URL(stylesheet, import.meta.url)), "utf8");
		expect(css).toMatch(/--reading-width: 780px;/);
		expect(css).toMatch(/\.chat-web \{[^}]*max-width: var\(--reading-width\);/);
		expect(css).toMatch(/\.chat-fullscreen \.chat-body[^{]*\{[^}]*var\(--reading-width\)/);
	});
});

describe("outside the desktop panel", () => {
	it("the web page shows no full-screen button and calls nothing", async () => {
		h.tauri = false;
		await renderApp("?#token=web-key");
		await screen.findByRole("textbox", { name: "Mensaje" });
		expect(screen.queryByRole("button", { name: "Pantalla completa" })).toBeNull();
		fireEvent.keyDown(window, { key: "F", metaKey: true, shiftKey: true });
		expect(h.invoke).not.toHaveBeenCalled();
	});
});
