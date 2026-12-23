// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { describe, expect, it } from "vitest";
import { es } from "../src/i18n/es.ts";
import { traducir, translate } from "../src/i18n/traducir.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file: string) => readFileSync(`${root}src/${file}`, "utf8");

describe("the translation at build time", () => {
	it("leaves the code alone and translates only the text", () => {
		const source = `const a = x === "Allow" ? "Allow" : { code: "Allow me" };
const V = ({ n }) => <div className="Allow" title={\`Sign out of \${n}\`}>Add {n}?</div>;`;
		const { code } = translate(source, "a.tsx", {
			Allow: "Permitir",
			"Sign out of {0}": "Cerrar sesión de {0}",
			"Add {0}?": "¿Añadir {0}?",
		});
		expect(code).toContain('x === "Allow" ? "Permitir" : { code: "Allow me" }');
		expect(code).toContain('className="Allow"');
		// biome-ignore lint/suspicious/noTemplateCurlyInString: the expected source text.
		expect(code).toContain("title={`Cerrar sesión de ${n}`}");
		expect(code).toContain('{"¿Añadir "}{n}{"?"}');
	});

	// An update of the original may reword a phrase: it would show up in English without this.
	it("finds every phrase of the dictionary in its file", () => {
		const stale = Object.entries(es).flatMap(([file, phrases]) => {
			const { used } = translate(read(file), file, phrases);
			return Object.keys(phrases)
				.filter((phrase) => !used.has(phrase))
				.map((phrase) => `${file}: ${phrase}`);
		});
		expect(stale).toEqual([]);
	});

	// A notice, not a failure: new text of the original stays in English until it gets an entry.
	it("lists the visible text without translation", () => {
		const files = (readdirSync(`${root}src`, { recursive: true }) as string[])
			.map((file) => file.replaceAll("\\", "/"))
			.filter((file) => /\.tsx?$/.test(file) && !file.startsWith("i18n/"));
		const missing = files.flatMap((file) =>
			[...translate(read(file), file, es[file] ?? {}).missing].map((phrase) => `${file}: ${phrase}`),
		);
		if (missing.length) console.warn(`Sin traducir (${missing.length}):\n${missing.join("\n")}`);
	});

	it("shows Spanish in what Vite serves", async () => {
		const server = await createServer({
			configFile: false,
			root,
			mode: "development",
			logLevel: "error",
			plugins: [traducir(es), react()],
			server: { middlewareMode: true, ws: false },
		});
		try {
			const render = async (path: string, name: string, props: object) => {
				const module = await server.ssrLoadModule(path);
				return renderToStaticMarkup(createElement(module[name] as FunctionComponent, props));
			};
			const chat = await render("/src/components/MessageList.tsx", "MessageList", { messages: [] });
			expect(chat).toContain("¡Hola! ¿Qué puedo hacer por ti?");
			const card = await render("/src/components/ConnectorDraftCard.tsx", "ConnectorDraftCard", {
				draft: { draftId: "d", name: "GitHub", transport: "http", url: "https://x", envNames: [] },
				send: () => {},
				approved: () => {},
			});
			expect(card).toContain("¿Añadir GitHub?");
			expect(card).toContain("Rechazar");
		} finally {
			await server.close();
		}
	}, 60_000);
});
