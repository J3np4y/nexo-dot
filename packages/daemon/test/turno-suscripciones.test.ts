import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ModelHealth } from "../src/model-health.ts";
import { readPreferences, setAutomatic, setPreference } from "../src/preferencias.ts";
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

describe("who comes next when a model fails", () => {
	const all = [...KEYS, "google/flash", "groq/llama", "xai/grok"];
	const next = (health: ModelHealth, current: string) =>
		health.order(all.map(model), current).map((m) => `${m.provider}/${m.id}`);

	it("is the free models, then Codex, Gemini and Copilot, and never Groq", () => {
		const health = new ModelHealth(join(tempDir(), "model-health.json"));
		health.failed("openrouter/a:free");
		expect(next(health, "openrouter/a:free")).toEqual([
			"openrouter/b:free",
			"openai-codex/luna",
			"openai-codex/sol",
			"google/flash",
			"github-copilot/mini",
			"xai/grok",
			"openrouter/a:free",
		]);
	});

	it("does not put the last one to answer ahead of the free models if it is a backup", () => {
		const health = new ModelHealth(join(tempDir(), "model-health.json"));
		health.answered("openai-codex/sol");
		expect(next(health, "openai-codex/luna")[0]).toBe("openrouter/b:free");
		expect(next(health, "openai-codex/luna")[2]).toBe("openai-codex/sol");
	});
});

describe("a pick by hand", () => {
	it("is noted, and kept when a model is pinned or vetoed", () => {
		const dir = tempDir();
		new ModelHealth(join(dir, "model-health.json")).forget("openai-codex/sol");
		expect(readPreferences(dir).aMano).toBe(true);
		setPreference(dir, "openrouter/a:free", "vetar");
		expect(readPreferences(dir)).toEqual({ aMano: true, vetados: ["openrouter/a:free"] });
		setAutomatic(dir);
		expect(readPreferences(dir)).toEqual({ vetados: ["openrouter/a:free"] });
	});
});
