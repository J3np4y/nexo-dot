/**
 * What the AI panel keeps in Dot's data folder: the free models the user pinned or vetoed, and how
 * many answers and failures Dot has seen per provider and day. Only counts: never a text.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const PREFERENCES_FILE = "panel-ia.json";
const DAYS_KEPT = 31;

export interface Preferences {
	/** "provider/id" tried first when Dot picks a model by itself. */
	fijado?: string;
	/** "provider/id" Dot never picks by itself. */
	vetados: string[];
	/** A model was picked by hand: it wins until «Automático» is picked. Without it, Dot chooses. */
	aMano?: boolean;
}

export type Counts = Record<string, Record<string, { bien: number; mal: number }>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

function read(file: string): unknown {
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return undefined;
	}
}

function write(file: string, value: unknown): void {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2));
	renameSync(`${file}.tmp`, file);
}

export function readPreferences(dataDir: string): Preferences {
	const raw = read(join(dataDir, PREFERENCES_FILE));
	if (!isRecord(raw)) return { vetados: [] };
	return {
		vetados: Array.isArray(raw.vetados) ? raw.vetados.filter((v): v is string => typeof v === "string") : [],
		...(typeof raw.fijado === "string" ? { fijado: raw.fijado } : {}),
		...(raw.aMano === true ? { aMano: true } : {}),
	};
}

/** The same, from the engine's home, which sits inside Dot's data folder. */
export const preferencesOfEngine = (agentHome: string) => readPreferences(dirname(agentHome));

export type Action = "fijar" | "vetar" | "quitar";

/** Pinning lifts a veto and vetoing unpins: a model is never both. */
export function setPreference(dataDir: string, key: string, action: Action): Preferences {
	const before = readPreferences(dataDir);
	const vetados = before.vetados.filter((k) => k !== key);
	const fijado = action === "fijar" ? key : before.fijado === key ? undefined : before.fijado;
	const next: Preferences = {
		vetados: action === "vetar" ? [...vetados, key] : vetados,
		...(fijado ? { fijado } : {}),
		...(before.aMano ? { aMano: true } : {}),
	};
	write(join(dataDir, PREFERENCES_FILE), next);
	return next;
}

/** The pins and vetoes Models keeps for every app; who chooses the model stays Dot's. */
export function takeShared(dataDir: string, reply: Record<string, unknown>): void {
	if (!Array.isArray(reply.vetados)) return;
	const { aMano } = readPreferences(dataDir);
	write(join(dataDir, PREFERENCES_FILE), {
		vetados: reply.vetados.filter((v): v is string => typeof v === "string"),
		...(typeof reply.fijado === "string" ? { fijado: reply.fijado } : {}),
		...(aMano ? { aMano: true } : {}),
	});
}

/** «Automático» picked in the model list: Dot chooses again. */
export function setAutomatic(dataDir: string): void {
	const { aMano: _, ...rest } = readPreferences(dataDir);
	write(join(dataDir, PREFERENCES_FILE), rest);
}

export function noteHandPick(dataDir: string): void {
	try {
		write(join(dataDir, PREFERENCES_FILE), { ...readPreferences(dataDir), aMano: true });
	} catch {
		// Not being able to save only lets Dot choose again in the next conversation.
	}
}

/** The day on this computer, "YYYY-MM-DD". */
export const dayOf = (time: number) => new Date(time).toLocaleDateString("sv-SE");

export function readCounts(file: string): Counts {
	const raw = read(file);
	return isRecord(raw) ? (raw as Counts) : {};
}

export function count(file: string, key: string, ok: boolean, time: number): void {
	const slash = key.indexOf("/");
	const provider = key.slice(0, slash);
	// "provider/*" sets a whole account aside: it is not a request.
	if (slash < 1 || key.slice(slash + 1) === "*") return;
	try {
		const all = readCounts(file);
		const day = dayOf(time);
		const today = all[day] ?? {};
		const one = today[provider] ?? { bien: 0, mal: 0 };
		today[provider] = ok ? { ...one, bien: one.bien + 1 } : { ...one, mal: one.mal + 1 };
		all[day] = today;
		const kept = Object.keys(all).sort().slice(-DAYS_KEPT);
		write(file, Object.fromEntries(kept.map((d) => [d, all[d]])));
	} catch {
		// Losing a count only makes the estimate lower.
	}
}
