import { mkdirSync } from "node:fs";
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
async function send(text: string, event: object = {}, fails = false) {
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
});
