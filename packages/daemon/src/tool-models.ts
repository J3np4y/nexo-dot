import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeFreeModelExtension } from "./free-model.ts";
import { writeOrdenesExtension } from "./ordenes.ts";

/** OpenRouter's public model list: no key needed. */
export const CATALOG_URL = "https://openrouter.ai/api/v1/models";
/** The list is asked again once it is older than this. */
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const CURRENT = "openrouter-tool-models.json";
const BACKUP = "openrouter-tool-models.bak.json";
const ASK_MS = 15_000;

/** A free model as OpenRouter lists it, enough to register it with the engine. */
export interface FreeModel {
	id: string;
	name?: string;
	context?: number;
	maxTokens?: number;
	images?: boolean;
	/** It only answers with text: a chat model, not one that makes music or pictures. */
	chat?: boolean;
}

interface Saved {
	at: number;
	/** The free models that use tools: the ones the chat falls back to. */
	models: string[];
	/** Every free model; absent in a file an older version wrote. */
	free?: FreeModel[];
}

const OURS = ".nexo-dot";

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

function read(file: string): Saved | undefined {
	try {
		const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
		if (!isRecord(raw) || typeof raw.at !== "number" || !Array.isArray(raw.models)) return undefined;
		const free = Array.isArray(raw.free)
			? raw.free.filter((m): m is FreeModel => isRecord(m) && typeof m.id === "string")
			: undefined;
		const models = raw.models.filter((id): id is string => typeof id === "string");
		return { at: raw.at, models, ...(free ? { free } : {}) };
	} catch {
		return undefined;
	}
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const positive = (value: unknown) => (typeof value === "number" && value > 0 ? value : undefined);

/** Free (zero price) models from OpenRouter's catalog, and which of them accept tools. */
function freeModels(catalog: unknown): { models: string[]; free: FreeModel[] } {
	const models: string[] = [];
	const free: FreeModel[] = [];
	for (const raw of list(isRecord(catalog) ? catalog.data : undefined)) {
		if (!isRecord(raw) || typeof raw.id !== "string" || !isRecord(raw.pricing)) continue;
		if (Number(raw.pricing.prompt) !== 0 || Number(raw.pricing.completion) !== 0) continue;
		const architecture = isRecord(raw.architecture) ? raw.architecture : {};
		const top = isRecord(raw.top_provider) ? raw.top_provider : {};
		const output = list(architecture.output_modalities);
		const context = positive(raw.context_length);
		const maxTokens = positive(top.max_completion_tokens);
		free.push({
			id: raw.id,
			...(typeof raw.name === "string" ? { name: raw.name } : {}),
			...(context ? { context } : {}),
			...(maxTokens ? { maxTokens } : {}),
			images: list(architecture.input_modalities).includes("image"),
			chat: output.every((kind) => kind === "text"),
		});
		if (list(raw.supported_parameters).includes("tools")) models.push(raw.id);
	}
	return { models, free };
}

/**
 * Which free OpenRouter models can use tools (L24): when the chat's model fails, Dot only moves on to
 * one of these, so the next model can still read the apps. Two files in Dot's data folder, the list
 * in use and the previous one as backup, renewed at most once a day.
 */
export class ToolModels {
	private readonly current: string;
	private readonly backup: string;
	private readonly dir: string;
	private readonly fetch: typeof globalThis.fetch;
	private readonly now: () => number;

	constructor(dir: string, options: { fetch?: typeof globalThis.fetch; now?: () => number } = {}) {
		this.dir = dir;
		this.current = join(dir, CURRENT);
		this.backup = join(dir, BACKUP);
		this.fetch = options.fetch ?? globalThis.fetch;
		this.now = options.now ?? Date.now;
	}

	/** "openrouter/<id>" keys, or undefined when there is no list yet (then nothing is filtered). */
	known(): Set<string> | undefined {
		const saved = read(this.current) ?? read(this.backup);
		return saved ? new Set(saved.models.map((id) => `openrouter/${id}`)) : undefined;
	}

	/** "openrouter/<id>" keys of every free model, or undefined while not known. */
	free(): Set<string> | undefined {
		const saved = read(this.current) ?? read(this.backup);
		return saved?.free ? new Set(saved.free.map((m) => `openrouter/${m.id}`)) : undefined;
	}

	/** The names OpenRouter gives the free models, by "openrouter/<id>" key. */
	names(): Map<string, string> {
		const saved = read(this.current) ?? read(this.backup);
		return new Map((saved?.free ?? []).flatMap((m) => (m.name ? [[`openrouter/${m.id}`, m.name]] : [])));
	}

	/**
	 * Asks OpenRouter when the list is missing or older than `maxAge`. A failure keeps the files as
	 * they are. Says whether a new list was saved.
	 */
	async refresh(maxAge: number = MAX_AGE_MS, wait: number = ASK_MS): Promise<boolean> {
		const saved = read(this.current);
		if (saved?.free && this.now() - saved.at < maxAge) return false;
		let found: ReturnType<typeof freeModels>;
		try {
			const res = await this.fetch(CATALOG_URL, { signal: AbortSignal.timeout(wait) });
			if (!res.ok) return false;
			found = freeModels(await res.json());
		} catch {
			return false;
		}
		if (found.models.length === 0) return false;
		mkdirSync(this.dir, { recursive: true });
		const next = `${this.current}.tmp`;
		writeFileSync(next, JSON.stringify({ at: this.now(), ...found } satisfies Saved));
		// Only a good list becomes the backup: a broken file is replaced, never kept.
		if (saved && existsSync(this.current)) renameSync(this.current, this.backup);
		renameSync(next, this.current);
		return true;
	}

	/**
	 * The engine ships its own catalog, which lags behind OpenRouter's: add the free chat models it
	 * does not know to its `models.json`, before it starts. A `models.json` of the user's own is left
	 * alone, and so is everything while the engine has no catalog to compare with.
	 */
	register(agentHome: string): void {
		writeFreeModelExtension(this.dir, agentHome);
		writeOrdenesExtension(this.dir, agentHome);
		const file = join(agentHome, "models.json");
		const marker = `${file}${OURS}`;
		if (existsSync(file) && !existsSync(marker)) return;
		const saved = read(this.current) ?? read(this.backup);
		let known: Set<unknown>;
		try {
			const store = JSON.parse(readFileSync(join(agentHome, "models-store.json"), "utf8")) as {
				openrouter?: { models?: { id?: unknown }[] };
			};
			known = new Set(list(store.openrouter?.models).map((m) => (m as { id?: unknown }).id));
		} catch {
			return;
		}
		if (!saved?.free || known.size === 0) return;
		const models = saved.free
			.filter((m) => m.chat !== false && !known.has(m.id))
			.map((m) => ({
				id: m.id,
				name: m.name ?? m.id,
				input: m.images ? ["text", "image"] : ["text"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				...(m.context ? { contextWindow: m.context } : {}),
				...(m.maxTokens ? { maxTokens: m.maxTokens } : {}),
			}));
		if (models.length === 0 && !existsSync(marker)) return;
		writeFileSync(marker, "Nexo Dot writes models.json; delete this file to keep your own.\n");
		const providers = models.length > 0 ? { openrouter: { models } } : {};
		writeFileSync(file, JSON.stringify({ providers }, null, 2));
	}
}

/** Leaves out the OpenRouter models not on the list; other providers (subscriptions) pass. */
export function withTools<M extends { provider: string; id: string }>(
	models: M[],
	known: Set<string> | undefined,
): M[] {
	if (!known) return models;
	return models.filter((m) => m.provider !== "openrouter" || known.has(`${m.provider}/${m.id}`));
}
