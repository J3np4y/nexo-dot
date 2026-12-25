/**
 * The data of the «Cuotas y modelos» panel, `GET` and `POST /apps/v1/panel-ia`. Unlike the rest of
 * that prefix it is for Dot's own UI: it takes the UI's access key, never an app's. What cannot be
 * measured is left out, so the panel can say so.
 */
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { CHAT_STATE_FILE } from "./engine-notes.ts";
import { SET_ASIDE_MS } from "./model-health.ts";
import { ModelsLink, openWindow } from "./models-link.ts";
import {
	dayOf,
	noteHandPick,
	readCounts,
	readPreferences,
	setAutomatic,
	setPreference,
} from "./preferencias.ts";
import { leerSuscripcion, type Ritmo, ritmoSemanal, type Suscripcion } from "./ritmo.ts";
import { ToolModels } from "./tool-models.ts";

export const PANEL_PATH = "panel-ia";
const KEY_URL = "https://openrouter.ai/api/v1/key";
const QUOTA_FRESH_MS = 60_000;
const ASK_MS = 8000;
const MAX_BODY = 4096;
const DAY = 24 * 60 * 60 * 1000;
/** Accounts paid by subscription: shown apart, never among the ones with a key. */
const SUBSCRIPTIONS = new Set(["anthropic", "openai-codex", "github-copilot"]);

export interface PanelOptions {
	dataDir: string;
	agentHome: string;
	token: string;
	origins(): Set<string>;
	/** The providers with an account in Dot. */
	providers(): Promise<{ id: string; name: string }[]>;
	/** The key Dot already uses for OpenRouter; it never leaves the daemon. */
	openrouterKey(): Promise<string | undefined>;
	fetch?: typeof globalThis.fetch;
	/** What Nexo Models reports of the subscription accounts; by default it is asked. */
	subscriptions?: () => Promise<Record<string, unknown> | undefined>;
	now?: () => number;
	/** Opens the Models window; by default, the one installed beside Models. */
	openWindow?: () => boolean;
}

/** What goes next to the model list. */
export interface ChatData {
	automatico: boolean;
	modelo?: string;
	/** Absent while the engine does not know it. */
	contexto?: { usado: number; total: number };
	/** The spent share, 0 to 100, of the quota behind the model; absent when it cannot be measured. */
	cuota?: { de: string; usado: number; adelantado?: boolean; renueva?: string };
}

export type Quota =
	| { estado: "medido"; usadas: number; limite: number; restantes: number; consultado: string }
	| { estado: "sin-cuenta" | "no-disponible" };

export type CuentaSuscrita = { id: "codex" | "copilot"; nombre: string } & Suscripcion & {
		/** Dot's own sum, from the measured weekly window. */
		ritmo?: Ritmo;
	};

export interface PanelData {
	suscripciones: CuentaSuscrita[];
	cuotas: {
		id: string;
		nombre: string;
		/** Next reset by the provider's own rule; absent when there is no rule we know. */
		renueva?: string;
		/** Only OpenRouter can be asked. */
		cuota?: Quota;
		hoy: { bien: number; mal: number };
	}[];
	modelos: { clave: string; nombre: string; apartado?: string; fijado: boolean; vetado: boolean }[];
	ultimo?: string;
}

/** Midnight of the next day in `zone`; wrong by an hour only on the two days the clocks change. */
function nextMidnight(now: number, zone: string): string {
	const [h = 0, m = 0, s = 0] = new Intl.DateTimeFormat("en-GB", {
		timeZone: zone,
		hourCycle: "h23",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	})
		.format(now)
		.split(":")
		.map(Number);
	return new Date(now - (now % 1000) + DAY - ((h * 60 + m) * 60 + s) * 1000).toISOString();
}

/** The daily reset of the free quotas whose provider says when it happens. */
const RESETS: Record<string, string> = {
	openrouter: "UTC",
	cloudflare: "UTC",
	google: "America/Los_Angeles",
};

function health(file: string): { failed: Record<string, string>; lastGood?: string } {
	try {
		const raw = JSON.parse(readFileSync(file, "utf8")) as { failed?: unknown; lastGood?: unknown };
		return {
			failed: typeof raw.failed === "object" && raw.failed ? (raw.failed as Record<string, string>) : {},
			...(typeof raw.lastGood === "string" ? { lastGood: raw.lastGood } : {}),
		};
	} catch {
		return { failed: {} };
	}
}

export function createPanel(options: PanelOptions) {
	const now = options.now ?? Date.now;
	const ask = options.fetch ?? globalThis.fetch;
	const toolModels = new ToolModels(options.dataDir);
	const link = ModelsLink.find(options.dataDir, now);
	let quota: { at: number; value: Quota } | undefined;

	async function openrouterQuota(): Promise<Quota> {
		if (quota && now() - quota.at < QUOTA_FRESH_MS) return quota.value;
		let value: Quota = { estado: "no-disponible" };
		try {
			const key = await options.openrouterKey();
			if (!key) return { estado: "sin-cuenta" };
			const res = await ask(KEY_URL, {
				redirect: "error",
				headers: { Authorization: `Bearer ${key}` },
				signal: AbortSignal.timeout(ASK_MS),
			});
			const body = res.ok ? ((await res.json()) as { data?: Record<string, unknown> }) : undefined;
			const free = body?.data?.free_model_daily_requests as Record<string, unknown> | undefined;
			const { used, limit, remaining } = free ?? {};
			if (typeof used === "number" && typeof limit === "number" && typeof remaining === "number")
				value = {
					estado: "medido",
					usadas: used,
					limite: limit,
					restantes: remaining,
					consultado: new Date(now()).toISOString(),
				};
		} catch {
			// No network or a strange answer: said as such, never a made-up number.
		}
		quota = { at: now(), value };
		return value;
	}

	let subscribed: { at: number; value: Record<string, unknown> | undefined } | undefined;

	/** What Models says of every account's quota. */
	async function reported(): Promise<Record<string, unknown> | undefined> {
		if (!subscribed || now() - subscribed.at >= QUOTA_FRESH_MS) {
			const ask = options.subscriptions ?? (async () => link?.quota());
			subscribed = { at: now(), value: await ask().catch(() => undefined) };
		}
		return subscribed.value;
	}

	async function subscriptions(): Promise<CuentaSuscrita[]> {
		const value = await reported();
		return (
			[
				["codex", "Codex (ChatGPT)"],
				["copilot", "Copilot"],
			] as const
		).map(([id, nombre]) => {
			const read = leerSuscripcion(value?.[id]);
			const ritmo = read.estado === "medida" ? ritmoSemanal(read.ventanas, now()) : undefined;
			return { id, nombre, ...read, ...(ritmo ? { ritmo } : {}) };
		});
	}

	async function quotaBehind(provider: string, model: string): Promise<ChatData["cuota"]> {
		if (provider === "openai-codex") {
			const codex = (await subscriptions()).find((s) => s.id === "codex");
			if (codex?.estado !== "medida") return;
			const week = codex.ventanas.find((w) => w.minutos === 10080);
			if (!week) return;
			const pace = ((await reported())?.codex as { ritmo?: Ritmo } | undefined)?.ritmo;
			return {
				de: "Codex, semana",
				usado: week.usado,
				adelantado: pace?.adelantado ?? codex.ritmo?.adelantado ?? false,
				renueva: week.renueva,
			};
		}
		if (provider !== "openrouter" || !freeKeys().includes(`${provider}/${model}`)) return;
		const today = (await reported())?.openrouter as { usadas?: unknown; limite?: unknown } | undefined;
		const { usadas, limite } = today ?? {};
		if (typeof usadas !== "number" || typeof limite !== "number" || limite <= 0) return;
		return { de: "OpenRouter gratis, hoy", usado: Math.round((usadas * 100) / limite) };
	}

	let sharedAt = 0;

	async function chat(): Promise<ChatData> {
		// Pins and vetoes made in the Models window reach Dot here, within a minute.
		if (now() - sharedAt >= QUOTA_FRESH_MS) {
			sharedAt = now();
			link?.sharePreferences(options.dataDir);
		}
		const automatico = !readPreferences(options.dataDir).aMano;
		let state: Record<string, unknown> = {};
		try {
			state = JSON.parse(readFileSync(join(options.dataDir, CHAT_STATE_FILE), "utf8")) ?? {};
		} catch {
			// No conversation yet.
		}
		const { provider, model, tokens, window } = state;
		if (typeof provider !== "string" || typeof model !== "string") return { automatico };
		const cuota = await quotaBehind(provider, model);
		return {
			automatico,
			modelo: `${provider}/${model}`,
			...(typeof tokens === "number" && typeof window === "number" && window > 0
				? { contexto: { usado: tokens, total: window } }
				: {}),
			...(cuota ? { cuota } : {}),
		};
	}

	async function quotas(): Promise<PanelData["cuotas"]> {
		const counts = [
			join(options.dataDir, "model-health.json.conteo.json"),
			join(options.agentHome, "quick-model-health.json.conteo.json"),
		].map((file) => readCounts(file)[dayOf(now())] ?? {});
		const today = (id: string) =>
			counts.reduce((sum, c) => ({ bien: sum.bien + (c[id]?.bien ?? 0), mal: sum.mal + (c[id]?.mal ?? 0) }), {
				bien: 0,
				mal: 0,
			});
		const accounts = await options.providers().catch(() => []);
		return Promise.all(
			accounts
				.filter(({ id }) => !SUBSCRIPTIONS.has(id))
				.map(async ({ id, name }) => ({
					id,
					nombre: name,
					hoy: today(id),
					...(RESETS[id] ? { renueva: nextMidnight(now(), RESETS[id]) } : {}),
					...(id === "openrouter" ? { cuota: await openrouterQuota() } : {}),
				})),
		);
	}

	/** The free models the chat may move to by itself, as the engine keys them. */
	const freeKeys = () => [...(toolModels.known() ?? [])];

	async function models(): Promise<Pick<PanelData, "modelos" | "ultimo">> {
		const saved = health(join(options.dataDir, "model-health.json"));
		const names = toolModels.names();
		const keys = freeKeys();
		for (const key of keys) link?.asideAt(key);
		await link?.idle();
		const preferences = readPreferences(options.dataDir);
		const recent = (key: string) => {
			const at = saved.failed[key];
			return at && now() - Date.parse(at) < SET_ASIDE_MS ? at : undefined;
		};
		const until = (key: string) => {
			const account = `${key.slice(0, key.indexOf("/"))}/*`;
			const at = recent(key) ?? recent(account);
			if (at) return new Date(Date.parse(at) + SET_ASIDE_MS).toISOString();
			// Set aside by another Nexo app: Models does not say until when.
			return link?.asideAt(key) ? "" : undefined;
		};
		return {
			modelos: keys.map((clave) => {
				const apartado = until(clave);
				return {
					clave,
					nombre: names.get(clave) ?? clave.slice(clave.indexOf("/") + 1),
					...(apartado === undefined ? {} : { apartado }),
					fijado: preferences.fijado === clave,
					vetado: preferences.vetados.includes(clave),
				};
			}),
			...(saved.lastGood ? { ultimo: saved.lastGood } : {}),
		};
	}

	const reply = (res: ServerResponse, status: number, body: unknown) => {
		res.writeHead(status, { "Content-Type": "application/json" });
		res.end(JSON.stringify(body));
	};

	const sameKey = (value: string) => {
		const a = Buffer.from(value);
		const b = Buffer.from(options.token);
		return a.length === b.length && timingSafeEqual(a, b);
	};

	async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
		res.setHeader("Cache-Control", "no-store");
		const refuse = (status: number, code: string) => {
			res.setHeader("Connection", "close");
			reply(res, status, { code });
			req.resume();
		};
		const origin = req.headers.origin;
		if (origin !== undefined) {
			if (!options.origins().has(origin)) return refuse(403, "forbidden");
			res.setHeader("Access-Control-Allow-Origin", origin);
			res.setHeader("Vary", "Origin");
		}
		if (req.method === "OPTIONS") {
			res.writeHead(204, {
				"Access-Control-Allow-Methods": "GET, POST",
				"Access-Control-Allow-Headers": "Authorization, Content-Type",
				"Access-Control-Max-Age": "600",
			});
			res.end();
			return;
		}
		const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
		if (!bearer || !sameKey(bearer)) return refuse(401, "unauthorized");
		if (req.method === "POST") {
			let text = "";
			for await (const chunk of req) {
				text += chunk;
				if (text.length > MAX_BODY) return refuse(400, "bad_request");
			}
			let body: { modelo?: unknown; accion?: unknown } = {};
			try {
				body = JSON.parse(text) ?? {};
			} catch {
				return refuse(400, "bad_request");
			}
			const { modelo, accion } = body;
			if (accion === "ventana") {
				const open = options.openWindow ?? (() => openWindow(options.dataDir));
				return reply(res, 200, { abierta: open() });
			}
			// Picked in the model list: who chooses from now on.
			if (accion === "automatico" || accion === "a-mano") {
				if (accion === "automatico") setAutomatic(options.dataDir);
				else noteHandPick(options.dataDir);
				return reply(res, 200, { automatico: accion === "automatico" });
			}
			// Only the free models in the list can be pinned or vetoed.
			if (typeof modelo !== "string" || !freeKeys().includes(modelo)) return refuse(400, "not_free");
			if (accion !== "fijar" && accion !== "vetar" && accion !== "quitar") return refuse(400, "bad_request");
			setPreference(options.dataDir, modelo, accion);
			link?.prefer(options.dataDir, modelo, accion);
			return reply(res, 200, await models());
		}
		if (req.method !== "GET") return refuse(405, "method_not_allowed");
		if (new URL(req.url ?? "", "http://dot").searchParams.get("vista") === "chat")
			return reply(res, 200, await chat());
		link?.sharePreferences(options.dataDir);
		const [suscripciones, cuotas] = await Promise.all([subscriptions(), quotas()]);
		reply(res, 200, { suscripciones, cuotas, ...(await models()) } satisfies PanelData);
	}

	// Nothing awaits the handler: a request cut halfway or a file that cannot be written must not
	// end the daemon.
	return async function handlePanel(req: IncomingMessage, res: ServerResponse): Promise<void> {
		try {
			await handle(req, res);
		} catch {
			if (res.headersSent || req.destroyed) res.destroy();
			else reply(res, 500, { code: "failed" });
		}
	};
}
