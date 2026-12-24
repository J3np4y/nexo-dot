// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { avisoEnEspanol, conAviso } from "../src/i18n/avisos.ts";
import { traducir } from "../src/i18n/traducir.ts";

type State = { avisados?: string[]; textos: string[] };
const add = (state: State, texto: string): State => ({ ...state, textos: [...state.textos, texto] });
const show = (messages: string[]) =>
	messages.reduce((state, message) => conAviso(state, message, add), { textos: [] } as State).textos;

describe("runtime notices in Spanish", () => {
	it("translates the model change notices", () => {
		expect(
			show([
				"moonshotai/kimi-k2.7-code did not answer; trying NVIDIA: Nemotron.",
				"a/b did not finish; trying C.",
				"d/e did not answer earlier; using F.",
				"The model did not answer; trying G.",
			]),
		).toEqual([
			"moonshotai/kimi-k2.7-code no respondió; pruebo con NVIDIA: Nemotron.",
			"a/b no terminó de responder; pruebo con C.",
			"d/e no respondió antes; uso F.",
			"El modelo no respondió; pruebo con G.",
		]);
	});

	it("shows the change notice of a model only once, and leaves other notices alone", () => {
		expect(
			show([
				"a/b did not answer earlier; using C.",
				"a/b did not answer earlier; using C.",
				"a/b did not answer; trying D.",
				"Something else.",
				"Something else.",
			]),
		).toEqual(["a/b no respondió antes; uso C.", "Something else.", "Something else."]);
	});

	it("translates the permission question", () => {
		expect(avisoEnEspanol("Allow Nexo Apps to open app?")).toBe("¿Permitir que Nexo Apps abra una app?");
		expect(avisoEnEspanol("Allow Notion to create page?")).toBe("¿Permitir «create page» en Notion?");
		expect(avisoEnEspanol("Waiting for your answer in the Nexo Dot app.")).toBe(
			"Esperando tu respuesta en la ventana de Nexo Dot.",
		);
		expect(avisoEnEspanol("Which one?")).toBe("Which one?");
	});

	// The build rewrites the original files: if the original changes these lines, this fails.
	it.each([
		["store.ts", "conAviso("],
		["components/AskCard.tsx", "avisoEnEspanol(ask.title)"],
	])("is wired into %s when the app is built", (file, expected) => {
		const plugin = traducir({});
		const id = `/x/packages/ui/src/${file}`;
		const source = readFileSync(`${fileURLToPath(new URL("..", import.meta.url))}src/${file}`, "utf8");
		const transform = plugin.transform as (this: object, code: string, id: string) => { code: string };
		const warnings: string[] = [];
		const { code } = transform.call({ warn: (w: string) => warnings.push(w) }, source, id);
		expect(warnings).toEqual([]);
		expect(code).toContain(expected);
		expect(code).toContain("i18n/avisos.ts");
	});
});
