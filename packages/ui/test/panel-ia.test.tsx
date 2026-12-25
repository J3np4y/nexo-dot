// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Panel } from "../src/panel-ia/Panel.tsx";
import "../src/panel-ia/montar.tsx";

const datos = {
	estadisticas: [
		{
			modelo: "openrouter/a:free",
			respuestas: 3,
			fallos: 1,
			ms: 2400,
			entrada: 65_000,
			salida: 900,
			herramientas: 4,
			herramientasFalladas: 1,
			respaldo: 0,
			aMano: 0,
		},
	],
	suscripciones: [
		{
			id: "codex",
			nombre: "Codex (ChatGPT)",
			estado: "medida",
			agotada: false,
			ventanas: [{ minutos: 10080, usado: 57, renueva: "2026-12-27T18:00:00Z" }],
			ritmo: { semana: 71, adelantado: false },
		},
		{ id: "copilot", nombre: "Copilot", estado: "desconocida", motivo: "sin-lectura" },
	],
	cuotas: [
		{
			id: "openrouter",
			nombre: "OpenRouter",
			cuota: { estado: "medido", usadas: 19, limite: 50, restantes: 31, consultado: "2026-12-24T17:30:00Z" },
			hoy: { bien: 3, mal: 1 },
		},
		{ id: "huggingface", nombre: "Hugging Face", hoy: { bien: 0, mal: 0 } },
	],
	modelos: [{ clave: "openrouter/a:free", nombre: "Modelo A", fijado: false, vetado: false }],
};

const respond = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	sessionStorage.clear();
});

describe("Cuotas y modelos", () => {
	it("says what is measured, estimated and unknown, subscriptions included", async () => {
		sessionStorage.setItem("nexo-dot-token", "clave-falsa");
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => respond(datos)),
		);
		render(<Panel close={() => {}} />);
		expect(await screen.findByText("31 de 50")).toBeTruthy();
		expect(screen.getByText("Este proveedor no dice cuánto queda.")).toBeTruthy();
		expect(screen.getByText(/4 peticiones, 1 sin respuesta/)).toBeTruthy();
		expect(screen.getByText("Semana: 57 % usado")).toBeTruthy();
		expect(document.body.textContent).toContain("Ha pasado el 71 % de la semana: vas por debajo del ritmo.");
		expect(screen.getByText("Nexo Models todavía no sabe leer esta cuota.")).toBeTruthy();
		expect(screen.getAllByText("Sin conectar")).toHaveLength(1);
		expect(document.body.textContent).not.toContain("clave-falsa");
	});

	it("shows how each model has gone", async () => {
		sessionStorage.setItem("nexo-dot-token", "clave-falsa");
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => respond(datos)),
		);
		render(<Panel close={() => {}} />);
		fireEvent.click(await screen.findByRole("button", { name: "Modelos" }));
		expect(document.body.textContent).toContain("3 bien, 1 mal · 2,4 s de media");
		expect(document.body.textContent).toContain("Tokens: 65 mil de entrada, 900 de salida");
	});

	it("vetoes a model with the UI's key", async () => {
		sessionStorage.setItem("nexo-dot-token", "clave-falsa");
		const fetch = vi.fn(async (_url: string, init?: RequestInit) =>
			respond(init?.method === "POST" ? { modelos: [{ ...datos.modelos[0], vetado: true }] } : datos),
		);
		vi.stubGlobal("fetch", fetch);
		render(<Panel close={() => {}} />);
		fireEvent.click(await screen.findByRole("button", { name: "Modelos" }));
		fireEvent.click(await screen.findByRole("button", { name: "Vetar Modelo A" }));
		expect(await screen.findByText("Vetado")).toBeTruthy();
		const [url, init] = fetch.mock.calls[1] as [string, RequestInit];
		expect(url).toMatch(/\/apps\/v1\/panel-ia$/);
		expect(init.body).toBe(JSON.stringify({ modelo: "openrouter/a:free", accion: "vetar" }));
		expect(init.headers).toEqual({ Authorization: "Bearer clave-falsa" });
	});

	it("adds its entry to the «More» menu once", async () => {
		document.body.innerHTML = '<div class="header-menu-items"></div>';
		await new Promise((done) => setTimeout(done));
		document.querySelector(".header-menu-items")?.append(document.createElement("span"));
		await new Promise((done) => setTimeout(done));
		expect(screen.getAllByText("Cuotas y modelos")).toHaveLength(1);
	});
});
