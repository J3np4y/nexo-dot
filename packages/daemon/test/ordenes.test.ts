import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { writeOrdenesExtension } from "../src/ordenes.ts";
import { tempDir } from "./helpers.ts";

const registro = {
	apps: [
		{ id: "hydra", nombre: "Nexo Hydra", estado: "disponible", lanzar: {} },
		{ id: "homehub", nombre: "Nexo Home", estado: "disponible", lanzar: {} },
	],
};

/** Writes the extension the way the daemon does, loads it and sends one message. */
interface Wave {
	playing: boolean;
	track?: { title: string };
	now?: { style: { genre: string; mood: string } };
}

async function send(text: string, event: object = {}, fails = false, wave?: Wave) {
	const dir = tempDir();
	const agentHome = join(dir, "agent");
	mkdirSync(agentHome);
	writeOrdenesExtension(dir, agentHome, dir);
	const file = join(agentHome, "extensions", "nexo-dot-ordenes.ts");
	const extension = (await import(/* @vite-ignore */ pathToFileURL(file).href)).default;
	const done: string[] = [];
	const told: string[] = [];
	let handler: (event: object, ctx: object) => Promise<{ action: string }> = async () => ({ action: "" });
	extension(
		{
			on: (_name: string, fn: typeof handler) => {
				handler = fn;
			},
		},
		{
			powershell: async (script: string) => {
				if (fails) throw new Error("no");
				done.push(script);
			},
			wave: async (cmd: string) => {
				if (wave && cmd !== "state") done.push(`wave ${cmd}`);
				return wave;
			},
			apps: async () => ({
				leerRegistro: () => registro,
				abrirApp: (_registry: unknown, id: string) => done.push(id),
			}),
		},
	);
	const result = await handler(
		{ text, source: "rpc", ...event },
		{ hasUI: true, ui: { notify: (message: string) => told.push(message) } },
	);
	return { action: result.action, done, told };
}

describe("direct orders", () => {
	it("opens an app of the registry without a model", async () => {
		expect(await send("Abre Hydra, por favor.")).toEqual({
			action: "handled",
			done: ["hydra"],
			told: ["Abriendo Nexo Hydra."],
		});
	});

	it.each([
		["pausa la música", "TryPauseAsync"],
		["Reanuda la música", "TryPlayAsync"],
		["sube el volumen", "[char]175"],
		["¡Baja el volumen!", "[char]174"],
	])("does «%s»", async (text, expected) => {
		const result = await send(text);
		expect(result.action).toBe("handled");
		expect(result.done[0]).toContain(expected);
	});

	const youtube = { playing: true, track: { title: "Soft Lofi" } };

	it.each(["pausa la música", "Pausa la música.", "PAUSA LA MUSICA"])(
		"«%s» pauses Wave's YouTube",
		async (text) => {
			expect(await send(text, {}, false, youtube)).toEqual({
				action: "handled",
				done: ["wave pause"],
				told: ["Música en pausa."],
			});
		},
	);

	it.each(["¿Qué suena?", "que suena", "¿Qué música está sonando?"])("answers «%s»", async (text) => {
		expect((await send(text, {}, false, youtube)).told).toEqual(["Suena en Wave: Soft Lofi (YouTube)."]);
	});

	it("says what the generated music is, and that it is paused", async () => {
		const lofi = { playing: false, now: { style: { genre: "lofi", mood: "" } } };
		expect((await send("qué suena", {}, false, lofi)).told).toEqual(["Wave está en pausa: lofi."]);
	});

	it("says without a model that Wave is closed", async () => {
		expect((await send("¿qué suena?")).told).toEqual(["Wave no está abierta."]);
		const paused = await send("pausa la música", {}, true);
		expect(paused.action).toBe("handled");
		expect(paused.told).toEqual(["Wave no está abierta y no suena nada más."]);
	});

	it("resumes Wave", async () => {
		expect((await send("reanuda la música", {}, false, { playing: false })).done).toEqual(["wave play"]);
	});

	it.each([
		"abre Nexo Home",
		"abre el último commit en Hydra",
		"para la música y apaga las luces",
		"¿cómo pausa la música?",
		"abre",
	])("leaves «%s» to the model", async (text) => {
		expect(await send(text)).toEqual({ action: "continue", done: [], told: [] });
	});

	it("leaves to the model what has images, arrives mid-answer or fails", async () => {
		expect((await send("abre Hydra", { images: [{}] })).action).toBe("continue");
		expect((await send("abre Hydra", { streamingBehavior: "steer" })).action).toBe("continue");
		expect((await send("sube el volumen", {}, true)).action).toBe("continue");
	});

	it("loads the app launcher from the shared Nexo folder", async () => {
		const root = tempDir();
		const agentHome = join(root, "agent");
		const launcher = join(root, "codigo", "nexo-core", "paquetes", "apps", "src");
		mkdirSync(agentHome);
		mkdirSync(launcher, { recursive: true });
		writeFileSync(
			join(launcher, "index.ts"),
			`export const leerRegistro = () => (${JSON.stringify(registro)});\nexport const abrirApp = () => {};\n`,
		);
		writeOrdenesExtension(root, agentHome, root);
		const file = join(agentHome, "extensions", "nexo-dot-ordenes.ts");
		const extension = (await import(/* @vite-ignore */ pathToFileURL(file).href)).default;
		let handler: (event: object, ctx: object) => Promise<{ action: string }> = async () => ({ action: "" });
		extension({
			on: (_name: string, fn: typeof handler) => {
				handler = fn;
			},
		});
		const told: string[] = [];
		const ctx = { hasUI: true, ui: { notify: (message: string) => told.push(message) } };
		expect((await handler({ text: "abre Hydra", source: "rpc" }, ctx)).action).toBe("handled");
		expect(told).toEqual(["Abriendo Nexo Hydra."]);
	});
});
