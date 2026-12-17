import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const stubs = fileURLToPath(new URL("scripts/test/nexo-core-stubs.ts", import.meta.url));
// Without nexo-core next to this repo (CI), its packages are replaced; with it, the real ones run.
const alias = existsSync(new URL("../nexo-core/paquetes/", import.meta.url))
	? []
	: [{ find: /^@nexo\/(apps|mcp-apps|mascota-cliente|secretos)(\/.*)?$/, replacement: stubs }];

export default defineConfig({
	test: {
		projects: [
			{
				resolve: { alias },
				test: {
					name: "node",
					include: [
						"packages/protocol/test/**/*.test.ts",
						"packages/daemon/test/**/*.test.ts",
						"scripts/package/test/**/*.test.ts",
					],
					environment: "node",
					globalSetup: ["scripts/test/temp-sandbox.ts"],
					testTimeout: 20_000,
				},
			},
			"packages/ui",
		],
	},
});
