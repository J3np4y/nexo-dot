// @vitest-environment jsdom
import { fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { refrescar } from "../src/panel-ia/chat.ts";

const chat = {
	automatico: true,
	modelo: "openrouter/qwen/qwen3-coder:free",
	contexto: { usado: 65_100, total: 272_000 },
	cuota: { de: "Codex, semana", usado: 57, adelantado: true, renueva: "2026-12-27T18:00:00Z" },
};

/** The composer's model row, as the original app draws it, with the list open. */
const page = () => {
	document.body.innerHTML = `<div class="model-picker">
		<button type="button" class="model-chip"><span class="model-chip-name">Old</span></button>
		<div class="model-popover"><input class="model-search">
		<div class="model-list"><div role="option" class="model-option">Sol</div></div></div></div>`;
};
const serve = (data: object) => {
	sessionStorage.setItem("nexo-dot-token", "clave-falsa");
	const fetch = vi.fn(
		async (_url: string, init?: RequestInit) =>
			new Response(JSON.stringify(init?.method === "POST" ? {} : data)),
	);
	vi.stubGlobal("fetch", fetch);
	return fetch;
};
const posted = (fetch: ReturnType<typeof serve>) =>
	fetch.mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => String(init?.body));
const one = (selector: string) => document.querySelector<HTMLElement>(selector);

afterEach(() => {
	vi.unstubAllGlobals();
	sessionStorage.clear();
	document.body.innerHTML = "";
});

describe("by the model list", () => {
	it("shows the quota ring, the context bar and the model answering", async () => {
		page();
		serve(chat);
		await refrescar();
		await refrescar();
		expect(document.querySelectorAll("[data-ia-chat]")).toHaveLength(1);
		expect(one(".ia-ring")?.title).toContain("Codex, semana: 57 % usado, por delante del ritmo");
		expect(one(".ia-ring")?.className).toContain("ia-ahead");
		expect(one(".ia-context")?.title).toBe("65 mil / 272 mil");
		expect((one(".ia-context > i") as HTMLElement).style.width).toBe("24%");
		expect(one(".model-chip-name")?.dataset.iaAuto).toBe("Automático · qwen3-coder");
		expect(document.querySelectorAll("[data-ia-auto-option]")).toHaveLength(1);
		expect(one(".model-popover [data-ia-auto-option]")?.nextElementSibling?.className).toBe("model-list");
	});

	it("says what it does not know", async () => {
		page();
		serve({ automatico: false, modelo: "nvidia/x" });
		await refrescar();
		expect(one(".ia-ring")?.title).toBe("Cuota: no se puede saber");
		expect(one(".ia-context")?.title).toBe("Contexto: todavía sin dato");
		expect(one(".model-chip-name")?.dataset.iaAuto).toBeUndefined();
		expect(one("[data-ia-auto-option]")?.getAttribute("aria-pressed")).toBe("false");
	});

	it("notes who chooses when the list is used", async () => {
		page();
		const fetch = serve(chat);
		await refrescar();
		fireEvent.click(one("[data-ia-auto-option]") as HTMLElement);
		fireEvent.click(one(".model-option") as HTMLElement);
		fireEvent.keyDown(one(".model-search") as HTMLElement, { key: "Enter" });
		await vi.waitFor(() =>
			expect(posted(fetch)).toEqual(
				["automatico", "a-mano", "a-mano"].map((accion) => JSON.stringify({ accion })),
			),
		);
	});
});
