import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { beforeEach, describe, expect, it } from "vitest";
import { ModelHealth } from "../src/model-health.ts";

// Stands for the installed Models: logs each request and answers with the keys in aside.json.
const FAKE = `
import { appendFileSync, readFileSync, existsSync } from "node:fs";
let text = "";
for await (const chunk of process.stdin) text += chunk;
appendFileSync("log.jsonl", text + "\\n");
const read = (file) => (existsSync(file) ? readFileSync(file, "utf8") : undefined);
if (read("hang")) await new Promise((done) => setTimeout(done, 30_000));
const order = JSON.parse(text);
const aside = JSON.parse(read("aside.json") ?? "[]");
const reply = order.orden === "estado"
	? { ok: true, apartados: order.claves.filter((k) => aside.includes(k) || aside.includes(k.split("/")[0] + "/*")) }
	: { ok: true };
process.stdout.write(read("garbage") ?? JSON.stringify({ v: 1, ...reply }));
`;

/** A Nexo root of its own, under the system's temp folder, with the fake Models in it. */
const nexo = (withNode = true) => {
	const root = mkdtempSync(join(tmpdir(), "nexo-models-"));
	const models = join(root, "apps", "models");
	mkdirSync(models, { recursive: true });
	writeFileSync(join(models, "models.mjs"), FAKE);
	if (withNode) copyFileSync(process.execPath, join(models, "node.exe"));
	const file = join(root, "apps", "dot", "datos", "model-health.json");
	const set = (name: string, value: unknown) => writeFileSync(join(models, name), JSON.stringify(value));
	const log = (): Record<string, unknown>[] =>
		existsSync(join(models, "log.jsonl"))
			? readFileSync(join(models, "log.jsonl"), "utf8")
					.split("\n")
					.filter(Boolean)
					.map((line) => JSON.parse(line))
			: [];
	const notes = () => log().filter((o) => o.orden === "anotar");
	return { root, file, set, log, notes };
};

const list = [
	{ provider: "openrouter", id: "a:free" },
	{ provider: "openrouter", id: "b:free" },
];
const ids = (models: { id: string }[]) => models.map((m) => m.id);
const note = (clave: string, bien: boolean) => ({
	v: 1,
	app: "dot",
	orden: "anotar",
	clave,
	bien,
	minutos: 360,
});

describe("ModelHealth with Nexo Models", () => {
	let time: number;
	const now = () => time;
	beforeEach(() => {
		time = Date.now();
	});

	it("reports failures and answers, every time", async () => {
		const n = nexo();
		const health = new ModelHealth(n.file, now);
		health.failed("openrouter/a:free");
		health.answered("openrouter/b:free");
		health.answered("openrouter/b:free");
		health.accountFailed("huggingface/x");
		await health.idle();
		expect(n.notes()).toEqual([
			note("openrouter/a:free", false),
			note("openrouter/b:free", true),
			note("openrouter/b:free", true),
			note("huggingface/*", false),
		]);
	});

	it("never tells or asks about subscription accounts", async () => {
		const n = nexo();
		const health = new ModelHealth(n.file, now);
		health.failed("openai-codex/gpt");
		health.answered("github-copilot/gpt");
		health.failedAt("openai-codex/other");
		health.accountAside("github-copilot/gpt");
		await health.idle();
		expect(n.log()).toEqual([]);
		expect(health.failedAt("openai-codex/gpt")).toBeDefined();
	});

	it("learns in the background what other apps set aside", async () => {
		const n = nexo();
		const health = new ModelHealth(n.file, now);
		health.answered("openrouter/a:free");
		n.set("aside.json", ["openrouter/a:free"]);
		expect(ids(health.order(list))).toEqual(["a:free", "b:free"]);
		await health.idle();
		expect(ids(health.order(list))).toEqual(["b:free", "a:free"]);
		expect(health.failedAt("openrouter/a:free")).toBeDefined();
		expect(health.lastGood).toBe("openrouter/a:free");
		expect(n.log().filter((o) => o.orden === "estado")[0]).toEqual({
			v: 1,
			app: "dot",
			orden: "estado",
			claves: ["openrouter/a:free", "openrouter/*", "openrouter/b:free"],
		});
		// Freed there: seen once the answer is old.
		n.set("aside.json", []);
		time += 61_000;
		health.failedAt("openrouter/a:free");
		await health.idle();
		expect(health.failedAt("openrouter/a:free")).toBeUndefined();
	});

	it("learns that a whole account is set aside", async () => {
		const n = nexo();
		n.set("aside.json", ["openrouter/*"]);
		const health = new ModelHealth(n.file, now);
		health.accountAside("openrouter/a:free");
		await health.idle();
		expect(health.accountAside("openrouter/a:free")).toBe(true);
	});

	it("frees there too a model picked by hand", async () => {
		const n = nexo();
		n.set("aside.json", ["openrouter/a:free"]);
		const health = new ModelHealth(n.file, now);
		health.failedAt("openrouter/a:free");
		await health.idle();
		health.forget("openrouter/a:free");
		expect(health.failedAt("openrouter/a:free")).toBeUndefined();
		await health.idle();
		expect(n.notes()).toEqual([note("openrouter/a:free", true)]);
	});

	it.each(["garbage", "no node.exe"])("works as alone when Models is broken (%s)", async (how) => {
		const n = nexo(how !== "no node.exe");
		if (how === "garbage") writeFileSync(join(n.root, "apps", "models", "garbage"), "not json");
		const health = new ModelHealth(n.file, now);
		health.failed("openrouter/a:free");
		health.failedAt("openrouter/b:free");
		await health.idle();
		expect(health.failedAt("openrouter/a:free")).toBeDefined();
		expect(health.failedAt("openrouter/b:free")).toBeUndefined();
	});

	it("does not keep the process from exiting", async () => {
		const n = nexo();
		n.set("hang", true);
		const source = pathToFileURL(join(import.meta.dirname, "..", "src", "model-health.ts")).href;
		const script = `const { ModelHealth } = await import(${JSON.stringify(source)});
			const health = new ModelHealth(${JSON.stringify(n.file)});
			health.failed("openrouter/a:free");
			health.failedAt("openrouter/b:free");`;
		const started = Date.now();
		await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script]);
		expect(Date.now() - started).toBeLessThan(4_000);
	});
});
