import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_AGE_MS, ToolModels, withTools } from "../src/tool-models.ts";
import { tempDir } from "./helpers.ts";

const catalog = (ids: string[]) => ({
	data: [
		...ids.map((id) => ({ id, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"] })),
		{ id: "free/no-tools", pricing: { prompt: "0", completion: "0" }, supported_parameters: ["temperature"] },
		{
			id: "paid/tools",
			pricing: { prompt: "0.000001", completion: "0.000002" },
			supported_parameters: ["tools"],
		},
	],
});

const fetchOf = (body: unknown, calls: string[] = []) =>
	(async (url: string) => {
		calls.push(url);
		return new Response(JSON.stringify(body), { status: 200 });
	}) as unknown as typeof fetch;

describe("free OpenRouter models that use tools", () => {
	it("keeps only the free models that accept tools", async () => {
		const dir = tempDir();
		const list = new ToolModels(dir, { fetch: fetchOf(catalog(["a/one:free", "b/two:free"])) });
		await list.refresh();
		expect([...(list.known() ?? [])].sort()).toEqual(["openrouter/a/one:free", "openrouter/b/two:free"]);
	});

	it("keeps two files only: the current list and the previous one as backup", async () => {
		const dir = tempDir();
		let now = 0;
		const first = new ToolModels(dir, { fetch: fetchOf(catalog(["a/one:free"])), now: () => now });
		await first.refresh();
		now += MAX_AGE_MS + 1;
		const second = new ToolModels(dir, { fetch: fetchOf(catalog(["b/two:free"])), now: () => now });
		await second.refresh();
		now += MAX_AGE_MS + 1;
		const third = new ToolModels(dir, { fetch: fetchOf(catalog(["c/three:free"])), now: () => now });
		await third.refresh();
		const current = JSON.parse(readFileSync(join(dir, "openrouter-tool-models.json"), "utf8"));
		const backup = JSON.parse(readFileSync(join(dir, "openrouter-tool-models.bak.json"), "utf8"));
		expect(current.models).toEqual(["c/three:free"]);
		expect(backup.models).toEqual(["b/two:free"]);
	});

	it("does not ask again while the list is less than a day old", async () => {
		const dir = tempDir();
		const calls: string[] = [];
		let now = 0;
		await new ToolModels(dir, { fetch: fetchOf(catalog(["a/one:free"]), calls), now: () => now }).refresh();
		now += MAX_AGE_MS - 1;
		await new ToolModels(dir, { fetch: fetchOf(catalog(["b/two:free"]), calls), now: () => now }).refresh();
		expect(calls).toHaveLength(1);
	});

	it("uses the backup when the current file is broken, and keeps the files when OpenRouter fails", async () => {
		const dir = tempDir();
		let now = 0;
		await new ToolModels(dir, { fetch: fetchOf(catalog(["a/one:free"])), now: () => now }).refresh();
		now += MAX_AGE_MS + 1;
		await new ToolModels(dir, { fetch: fetchOf(catalog(["b/two:free"])), now: () => now }).refresh();
		writeFileSync(join(dir, "openrouter-tool-models.json"), "{broken");
		const down = (async () => {
			throw new TypeError("fetch failed");
		}) as unknown as typeof fetch;
		const list = new ToolModels(dir, { fetch: down, now: () => now + MAX_AGE_MS + 1 });
		await list.refresh();
		expect([...(list.known() ?? [])]).toEqual(["openrouter/a/one:free"]);
		expect(existsSync(join(dir, "openrouter-tool-models.bak.json"))).toBe(true);
	});

	it("knows nothing before the first list, so nothing is filtered", () => {
		expect(new ToolModels(tempDir(), { fetch: fetchOf(catalog([])) }).known()).toBeUndefined();
	});
});

describe("withTools", () => {
	const models = [
		{ provider: "openrouter", id: "a/one:free" },
		{ provider: "openrouter", id: "x/silent:free" },
		{ provider: "github-copilot", id: "gpt" },
	];

	it("leaves out OpenRouter models that do not use tools, keeping other providers", () => {
		expect(withTools(models, new Set(["openrouter/a/one:free"]))).toEqual([models[0], models[2]]);
	});

	it("filters nothing when the list is unknown", () => {
		expect(withTools(models, undefined)).toEqual(models);
	});
});

describe("all free OpenRouter models", () => {
	const full = {
		data: [
			...catalog(["a/one:free"]).data,
			{
				id: "music/clip",
				pricing: { prompt: "0", completion: "0" },
				architecture: { output_modalities: ["text", "audio"] },
			},
		],
	};

	it("knows every free model, with or without tools", async () => {
		const list = new ToolModels(tempDir(), { fetch: fetchOf(full) });
		await list.refresh();
		expect([...(list.free() ?? [])]).toEqual([
			"openrouter/a/one:free",
			"openrouter/free/no-tools",
			"openrouter/music/clip",
		]);
	});

	it("asks again when a shorter age is given, and says whether it did", async () => {
		const calls: string[] = [];
		const list = new ToolModels(tempDir(), { fetch: fetchOf(full, calls) });
		expect(await list.refresh()).toBe(true);
		expect(await list.refresh()).toBe(false);
		expect(await list.refresh(0)).toBe(true);
		expect(calls).toHaveLength(2);
	});

	it("registers the free chat models the engine does not know, without touching a user's file", async () => {
		const dir = tempDir();
		const agent = tempDir();
		const list = new ToolModels(dir, { fetch: fetchOf(full) });
		await list.refresh();
		const file = join(agent, "models.json");
		// Without the engine's catalog nothing is known to be missing.
		list.register(agent);
		expect(existsSync(file)).toBe(false);
		writeFileSync(
			join(agent, "models-store.json"),
			JSON.stringify({ openrouter: { models: [{ id: "a/one:free" }] } }),
		);
		list.register(agent);
		const written = JSON.parse(readFileSync(file, "utf8"));
		expect(written.providers.openrouter.models.map((m: { id: string }) => m.id)).toEqual(["free/no-tools"]);
		rmSync(`${file}.nexo-dot`);
		writeFileSync(file, "{}");
		list.register(agent);
		expect(readFileSync(file, "utf8")).toBe("{}");
	});
});
