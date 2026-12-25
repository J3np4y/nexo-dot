import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { keepSubscriptionQuota } from "../src/cuotas-suscripciones.ts";
import { tempDir } from "./helpers.ts";

const FAKE = `process.stdin.resume().on("end", () => {
	console.log(JSON.stringify({ v: 1, ok: true, cuota: { openrouter: {}, codex: { estado: "medida" } } }));
});`;

describe("the subscription quota Dot keeps", () => {
	it("saves what Models says of the subscriptions for the engine to read", async () => {
		const root = tempDir();
		const models = join(root, "apps", "models");
		mkdirSync(models, { recursive: true });
		writeFileSync(join(models, "models.mjs"), FAKE);
		copyFileSync(process.execPath, join(models, "node.exe"));
		const data = join(root, "apps", "dot", "datos");
		mkdirSync(data, { recursive: true });
		const stop = keepSubscriptionQuota(data);
		const file = join(data, "cuotas-suscripciones.json");
		await vi.waitFor(
			() => expect(JSON.parse(readFileSync(file, "utf8")).codex).toEqual({ estado: "medida" }),
			8000,
		);
		expect(Object.keys(JSON.parse(readFileSync(file, "utf8"))).sort()).toEqual(["at", "codex"]);
		stop();
	});
});
