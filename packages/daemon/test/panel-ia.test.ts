import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppsService, modelOrder } from "../src/apps-service.ts";
import { ModelHealth } from "../src/model-health.ts";
import { openWindow } from "../src/models-link.ts";
import { createPanel, type PanelData } from "../src/panel-ia.ts";
import { readPreferences, setPreference } from "../src/preferencias.ts";

const A = "openrouter/a:free";
const B = "openrouter/b:free";
const NOW = Date.parse("2026-12-25T18:00:00.000Z");
let dir: string;
let server: Server | undefined;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "panel-ia-"));
	writeFileSync(
		join(dir, "openrouter-tool-models.json"),
		JSON.stringify({ at: 1, models: ["a:free", "b:free"], free: [{ id: "a:free", name: "A" }] }),
	);
});
afterEach(() => {
	server?.close();
	rmSync(dir, { recursive: true, force: true });
});

const quota = { data: { free_model_daily_requests: { used: 19, limit: 50, remaining: 31 } } };

const codex = {
	estado: "medida",
	plan: "plus",
	agotada: false,
	ventanas: [{ minutos: 10080, usado: 57, renueva: "2026-12-27T18:00:00.000Z" }],
};

async function start(
	ask = vi.fn(async () => new Response(JSON.stringify(quota))),
	subscriptions: () => Promise<Record<string, unknown> | undefined> = async () => undefined,
	openWindow?: () => boolean,
) {
	const panel = createPanel({
		dataDir: dir,
		agentHome: join(dir, "agent"),
		token: "ui-token",
		origins: () => new Set(["http://ui.test"]),
		providers: async () => [
			{ id: "openrouter", name: "OpenRouter" },
			{ id: "github-copilot", name: "Copilot" },
		],
		openrouterKey: async () => "clave-falsa",
		fetch: ask as never,
		subscriptions,
		...(openWindow ? { openWindow } : {}),
		now: () => NOW,
	});
	const apps = createAppsService({ place: { dataDir: dir }, approve: async () => false, panel });
	server = createServer((req, res) => void apps(req, res));
	await new Promise<void>((done) => server?.listen(0, "127.0.0.1", done));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/apps/v1/panel-ia`;
	return (
		body?: object,
		headers: Record<string, string> = { Authorization: "Bearer ui-token" },
		query = "",
	) => fetch(url + query, { headers, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
}

describe("GET /apps/v1/panel-ia", () => {
	it("answers only Dot's own UI", async () => {
		const call = await start();
		expect((await call(undefined, {})).status).toBe(401);
		expect((await call(undefined, { Authorization: "Bearer otra" })).status).toBe(401);
		const foreign = { Authorization: "Bearer ui-token", Origin: "http://evil.test" };
		expect((await call(undefined, foreign)).status).toBe(403);
	});

	it("measures OpenRouter, counts Dot's requests and never sends the key", async () => {
		// Noted on the same day the panel reads.
		const health = new ModelHealth(join(dir, "model-health.json"), () => NOW);
		health.answered(A);
		health.failed(B);
		health.accountFailed(B);
		const call = await start();
		const text = await (await call()).text();
		expect(text).not.toContain("clave-falsa");
		const data = JSON.parse(text) as PanelData;
		expect(data.cuotas).toHaveLength(1);
		expect(data.cuotas[0]).toMatchObject({
			cuota: { estado: "medido", restantes: 31, limite: 50 },
			hoy: { bien: 1, mal: 1 },
		});
		expect(data.modelos.map((m) => m.nombre)).toEqual(["A", "b:free"]);
		expect(data.modelos[1]?.apartado).toBeTruthy();
	});

	it("says it could not ask, without inventing a number", async () => {
		const call = await start(vi.fn(async () => new Response("no", { status: 500 })));
		const data = (await (await call()).json()) as PanelData;
		expect(data.cuotas[0]?.cuota).toEqual({ estado: "no-disponible" });
	});

	it("shows what Models measured of each subscription, and unknown for the rest", async () => {
		const call = await start(undefined, async () => ({
			codex,
			copilot: { estado: "desconocida", motivo: "sin-lectura" },
		}));
		const data = (await (await call()).json()) as PanelData;
		expect(data.suscripciones).toEqual([
			// Two days of the week left: 71 % gone, 57 % used.
			{ id: "codex", nombre: "Codex (ChatGPT)", ...codex, ritmo: { semana: 71, adelantado: false } },
			{ id: "copilot", nombre: "Copilot", estado: "desconocida", motivo: "sin-lectura" },
		]);
	});

	it("says unknown when Models cannot be asked", async () => {
		const call = await start();
		const data = (await (await call()).json()) as PanelData;
		expect(data.suscripciones.map((s) => s.estado)).toEqual(["desconocida", "desconocida"]);
	});

	it("survives a change cut halfway", async () => {
		const call = await start();
		const { port } = (server as Server).address() as AddressInfo;
		await new Promise<void>((done) => {
			const socket = connect(port, "127.0.0.1", () => {
				socket.write(
					"POST /apps/v1/panel-ia HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer ui-token\r\nContent-Length: 100\r\n\r\n{",
				);
				setTimeout(() => {
					socket.destroy();
					done();
				}, 50);
			});
		});
		await new Promise((done) => setTimeout(done, 50));
		expect((await call()).status).toBe(200);
	});

	it("pins and vetoes only the free models of the list", async () => {
		const call = await start();
		expect((await call({ modelo: "openai/gpt", accion: "vetar" })).status).toBe(400);
		expect((await call({ modelo: A, accion: "borrar" })).status).toBe(400);
		await call({ modelo: A, accion: "fijar" });
		await call({ modelo: A, accion: "vetar" });
		expect(readPreferences(dir)).toEqual({ vetados: [A] });
	});

	it("notes who chooses, as picked in the model list", async () => {
		const call = await start();
		await call({ accion: "a-mano" });
		expect(readPreferences(dir)).toEqual({ aMano: true, vetados: [] });
		await call({ accion: "automatico" });
		expect(readPreferences(dir)).toEqual({ vetados: [] });
	});
});

describe("the figures by the model list", () => {
	const chat = async (call: Awaited<ReturnType<typeof start>>) =>
		(await call(undefined, undefined, "?vista=chat")).json();
	const state = (provider: string, model: string, tokens: number | null = 65_000) =>
		writeFileSync(
			join(dir, "chat-estado.json"),
			JSON.stringify({ provider, model, tokens, window: 272_000 }),
		);
	const openrouter = { estado: "conocida", usadas: 40, limite: 50, restantes: 10 };
	const codexCall = () => start(undefined, async () => ({ codex, openrouter }));

	it("gives Codex its week, the model and how full the conversation is", async () => {
		state("openai-codex", "luna");
		expect(await chat(await codexCall())).toEqual({
			automatico: true,
			modelo: "openai-codex/luna",
			contexto: { usado: 65_000, total: 272_000 },
			cuota: { de: "Codex, semana", usado: 57, adelantado: false, renueva: codex.ventanas[0]?.renueva },
		});
	});

	it("gives a free OpenRouter model today's requests, and others no quota", async () => {
		state("openrouter", "a:free", null);
		const call = await codexCall();
		expect(await chat(call)).toEqual({
			automatico: true,
			modelo: A,
			cuota: { de: "OpenRouter gratis, hoy", usado: 80 },
		});
		state("nvidia", "x");
		expect(((await chat(call)) as { cuota?: unknown }).cuota).toBeUndefined();
	});

	it("says who chooses even before any conversation", async () => {
		await (await codexCall())({ accion: "a-mano" });
		server?.close();
		expect(await chat(await codexCall())).toEqual({ automatico: false });
	});
});

describe("pinned and vetoed models", () => {
	const models = ["a:free", "b:free", "c:free"].map((id) => ({ provider: "openrouter", id }));
	const order = (health: ModelHealth) => health.order(models).map((m) => m.id);

	it("puts the pinned one first unless it failed, and leaves the vetoed out", () => {
		const health = new ModelHealth(join(dir, "model-health.json"));
		health.answered("openrouter/c:free");
		setPreference(dir, B, "fijar");
		setPreference(dir, A, "vetar");
		expect(order(health)).toEqual(["b:free", "c:free"]);
		health.failed(B);
		expect(order(health)).toEqual(["c:free", "b:free"]);
	});

	it("lifts the veto of a model picked by hand", () => {
		const health = new ModelHealth(join(dir, "model-health.json"));
		setPreference(dir, A, "vetar");
		expect(health.vetoed(A)).toBe(true);
		health.forget(A);
		expect(health.vetoed(A)).toBe(false);
	});

	it("never picks a vetoed model for another app's request", () => {
		const priced = ["a", "b"].map((id) => ({ provider: "openrouter", id, cost: { input: 0, output: 0 } }));
		const picked = modelOrder(priced, { subscriptions: new Set(), vetado: (key) => key === "openrouter/a" });
		expect(picked.map((m) => m.id)).toEqual(["b"]);
		const pinned = modelOrder(priced, { subscriptions: new Set(), fijado: "openrouter/b" });
		expect(pinned.map((m) => m.id)).toEqual(["b", "a"]);
	});
});

describe("the Models window", () => {
	it("opens when installed and says when it is not", async () => {
		const open = vi.fn(() => true);
		const call = await start(undefined, undefined, open);
		expect(await (await call({ accion: "ventana" })).json()).toEqual({ abierta: true });
		expect(open).toHaveBeenCalledTimes(1);
		open.mockReturnValue(false);
		expect(await (await call({ accion: "ventana" })).json()).toEqual({ abierta: false });
	});

	it("is not found where nothing is installed", async () => {
		expect(openWindow(dir)).toBe(false);
	});
});
