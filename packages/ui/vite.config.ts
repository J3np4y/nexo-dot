import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { es } from "./src/i18n/es.ts";
import { traducir } from "./src/i18n/traducir.ts";

// Tokens comunes de Nexo: nexo-core está junto a nexo-dot en proyectos/.
const diseno = fileURLToPath(new URL("../../../nexo-core/diseno/", import.meta.url));
const theme = new URL("node_modules/@nexo/theme", import.meta.url);
const { version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8"));

// Los tests pueden correr sin los repos vecinos (la CI solo descarga este): lo demás no.
export default defineConfig(({ mode }) => {
	if (mode !== "test" && !existsSync(`${diseno}tokens.css`))
		throw new Error(`No encuentro ${diseno}tokens.css: nexo-core debe estar junto a nexo-dot.`);
	return {
		plugins: [traducir(es), react()],
		base: "./",
		// La que cuenta el instalador de Nexo, o la de package.json.
		define: { __APP_VERSION__: JSON.stringify(process.env.NEXO_VERSION || version) },
		// @nexo/theme llega enlazado (link:): dedupe hace que use el React de la app, y fs.allow deja
		// a Vite servir sus archivos, que están fuera de esta carpeta.
		resolve: { alias: { "@nexo/tokens.css": `${diseno}tokens.css` }, dedupe: ["react", "react-dom"] },
		server: {
			fs: { allow: [".", diseno, ...(existsSync(theme) ? [realpathSync(theme)] : [])] },
		},
		build: { outDir: "dist/app", emptyOutDir: true },
		test: {
			name: "ui",
			environment: "jsdom",
			include: ["test/**/*.test.tsx", "test/**/*.test.ts"],
			setupFiles: ["test/setup.ts"],
			// Like the node project: jsdom renders are slow when the whole suite runs at once.
			testTimeout: 20_000,
		},
	};
});
