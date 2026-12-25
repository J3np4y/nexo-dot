/**
 * Dot's side of Nexo Models (`apps/models`, S27): tells it how each model did and learns what other
 * apps set aside. Each order runs Models once, in the background: nothing here blocks, throws or
 * keeps the process from exiting, and without Models installed there is no link.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { SUBSCRIPTION_PROVIDERS } from "./apps-service.ts";
import { type Action, readPreferences, takeShared } from "./preferencias.ts";

const TIMEOUT_MS = 5000;
/** `cuota` also asks the subscription programs, which take longer. */
const QUOTA_TIMEOUT_MS = 15_000;
/** How old what Models said may be before it is asked again. */
const FRESH_MS = 60_000;
/** Models' own limits for one `estado` order and for a key. */
const MAX_KEYS = 500;
const KEY = /^[\w-]+\/(\*|[\w.:@/~-]+)$/;

/** Subscription accounts are Dot's alone: nothing about them is shared. */
const shared = (key: string) =>
	key.length <= 200 && KEY.test(key) && !SUBSCRIPTION_PROVIDERS.has(key.slice(0, key.indexOf("/")));

export function findModels(from: string): string | undefined {
	for (let dir = resolve(from); ; dir = dirname(dir)) {
		const models = join(dir, "apps", "models");
		if (existsSync(join(models, "models.mjs"))) return models;
		if (dirname(dir) === dir) return undefined;
	}
}

/** Opens the Models window installed beside Models; false if there is none. */
export function openWindow(from: string): boolean {
	const models = findModels(from);
	const exe = models && join(models, "..", "models-ventana", "NexoModels.exe");
	if (!exe || !existsSync(exe)) return false;
	const child = spawn(exe, [], { cwd: dirname(exe), detached: true, stdio: "ignore" });
	child.on("error", () => {});
	child.unref();
	return true;
}

/** One order to Models; undefined if it could not be run or did not answer well in time. */
function run(dir: string, order: object, timeout = TIMEOUT_MS): Promise<Record<string, unknown> | undefined> {
	return new Promise((done) => {
		const child = spawn(join(dir, "node.exe"), ["models.mjs"], {
			cwd: dir,
			windowsHide: true,
			stdio: ["pipe", "pipe", "ignore"],
		});
		const timer = setTimeout(() => child.kill(), timeout);
		timer.unref();
		child.unref();
		for (const pipe of [child.stdin, child.stdout]) (pipe as unknown as { unref(): void }).unref();
		let out = "";
		child.stdout.on("data", (chunk) => {
			out += chunk;
		});
		child.stdin.on("error", () => {});
		child.on("error", () => {});
		child.on("close", () => {
			clearTimeout(timer);
			try {
				const reply = JSON.parse(out) as Record<string, unknown>;
				done(reply?.ok === true ? reply : undefined);
			} catch {
				done(undefined);
			}
		});
		child.stdin.end(JSON.stringify(order));
	});
}

export class ModelsLink {
	private readonly dir: string;
	private readonly now: () => number;
	/** The keys other apps have set aside, with when Dot learned it. */
	private readonly aside = new Map<string, string>();
	private readonly watched = new Set<string>();
	/** The last report of each key, so an older `estado` answer does not undo it. */
	private readonly reported = new Map<string, number>();
	private reports = 0;
	private askedAt = 0;
	private asking = false;
	/** One order at a time, in the order they happened. */
	private queue: Promise<void> = Promise.resolve();

	private constructor(dir: string, now: () => number) {
		this.dir = dir;
		this.now = now;
	}

	/** The link, if Models is installed in a folder above `from`. */
	static find(from: string, now: () => number): ModelsLink | undefined {
		const dir = findModels(from);
		return dir ? new ModelsLink(dir, now) : undefined;
	}

	/** When Dot learned the key is set aside, from what is known now; asks again in the background. */
	asideAt(key: string): string | undefined {
		if (!shared(key)) return undefined;
		const unknown = !this.watched.has(key);
		this.watched.add(key);
		if (unknown || this.now() - this.askedAt >= FRESH_MS) this.refresh();
		return this.aside.get(key);
	}

	report(key: string, bien: boolean, minutos: number): void {
		if (!shared(key)) return;
		// Models frees the account too when a model answers.
		const keys = bien ? [key, `${key.slice(0, key.indexOf("/"))}/*`] : [key];
		this.reports += 1;
		for (const k of keys) {
			this.reported.set(k, this.reports);
			this.aside.delete(k);
		}
		this.enqueue(async () => {
			await run(this.dir, { v: 1, app: "dot", orden: "anotar", clave: key, bien, minutos });
		});
	}

	/** The quota Models reports for the subscription accounts; apart from the queue of health orders. */
	async quota(): Promise<Record<string, unknown> | undefined> {
		const reply = await run(this.dir, { v: 1, app: "dot", orden: "cuota" }, QUOTA_TIMEOUT_MS);
		return reply?.cuota as Record<string, unknown> | undefined;
	}

	/**
	 * Pins and vetoes are Models', for every app. The ones Dot had go with the question, which Models
	 * takes only the first time, and its answer replaces Dot's copy. A Models that cannot say changes
	 * nothing.
	 */
	sharePreferences(dataDir: string): Promise<void> {
		this.enqueue(async () => {
			const { fijado, vetados } = readPreferences(dataDir);
			const importar = { ...(fijado ? { fijado } : {}), vetados };
			const reply = await run(this.dir, { v: 1, app: "dot", orden: "preferencias", importar });
			if (reply) takeShared(dataDir, reply);
		});
		return this.queue;
	}

	/** Tells Models of one pin, veto or release. */
	prefer(dataDir: string, clave: string, accion: Action): Promise<void> {
		this.enqueue(async () => {
			const reply = await run(this.dir, { v: 1, app: "dot", orden: "preferir", clave, accion });
			if (reply) takeShared(dataDir, reply);
		});
		return this.queue;
	}

	/** Resolves once every order so far has ended. */
	idle(): Promise<void> {
		return this.queue;
	}

	private refresh(): void {
		if (this.asking) return;
		this.asking = true;
		this.enqueue(async () => {
			// Keys looked up while this one waited its turn go in it too.
			this.asking = false;
			this.askedAt = this.now();
			const keys = [...this.watched];
			for (let i = 0; i < keys.length; i += MAX_KEYS) {
				const claves = keys.slice(i, i + MAX_KEYS);
				const before = this.reports;
				const reply = await run(this.dir, { v: 1, app: "dot", orden: "estado", claves });
				if (!Array.isArray(reply?.apartados)) continue;
				const apartados = new Set<unknown>(reply.apartados);
				for (const key of claves) {
					if ((this.reported.get(key) ?? 0) > before) continue;
					if (!apartados.has(key)) this.aside.delete(key);
					else if (!this.aside.has(key)) this.aside.set(key, new Date(this.now()).toISOString());
				}
			}
		});
	}

	private enqueue(task: () => Promise<void>): void {
		// Models failing only loses the shared memory.
		this.queue = this.queue.then(task).catch(() => {});
	}
}
