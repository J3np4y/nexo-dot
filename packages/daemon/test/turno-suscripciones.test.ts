import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ModelHealth } from "../src/model-health.ts";
import { readPreferences, setPreference } from "../src/preferencias.ts";
import { tempDir } from "./helpers.ts";

const model = (key: string) => {
	const at = key.indexOf("/");
	return { provider: key.slice(0, at), id: key.slice(at + 1) };
};
const KEYS = [
	"openrouter/a:free",
	"openai-codex/luna",
	"openai-codex/sol",
	"openrouter/b:free",
	"github-copilot/mini",
];
const order = (health: ModelHealth, current: string) =>
	health.order(KEYS.map(model), current).map((m) => `${m.provider}/${m.id}`);

describe("who comes next when a subscription fails", () => {
	it("is Copilot after Codex, then the free models", () => {
		const health = new ModelHealth(join(tempDir(), "model-health.json"));
		health.failed("openai-codex/luna");
		expect(order(health, "openai-codex/luna")).toEqual([
			"github-copilot/mini",
			"openrouter/b:free",
			"openrouter/a:free",
			"openai-codex/sol",
			"openai-codex/luna",
		]);
	});

	it("is the free models after Copilot", () => {
		const health = new ModelHealth(join(tempDir(), "model-health.json"));
		health.failed("github-copilot/mini");
		expect(order(health, "github-copilot/mini")[0]).toBe("openrouter/a:free");
	});
});

describe("a pick by hand", () => {
	it("is noted, and kept when a model is pinned or vetoed", () => {
		const dir = tempDir();
		new ModelHealth(join(dir, "model-health.json")).forget("openai-codex/sol");
		expect(readPreferences(dir).aMano).toBe(true);
		setPreference(dir, "openrouter/a:free", "vetar");
		expect(readPreferences(dir)).toEqual({ aMano: true, vetados: ["openrouter/a:free"] });
	});
});
