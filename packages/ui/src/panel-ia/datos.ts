import type { ConnectionInfo } from "../client.ts";
import { tokenFromLocation } from "../client.ts";
import { connectionInfo, inDesktop } from "../desktop.ts";
import { uploadBase } from "../uploads.ts";

export interface Cuenta {
	id: string;
	nombre: string;
	renueva?: string;
	cuota?:
		| { estado: "medido"; usadas: number; limite: number; restantes: number; consultado: string }
		| { estado: "sin-cuenta" | "no-disponible" };
	hoy: { bien: number; mal: number };
}

export interface Modelo {
	clave: string;
	nombre: string;
	/** ISO time it comes back, or "" when another app set it aside. */
	apartado?: string;
	fijado: boolean;
	vetado: boolean;
}

export interface Suscripcion {
	id: string;
	nombre: string;
	estado: "medida" | "desconocida";
	motivo?: string;
	agotada?: boolean;
	ventanas?: { minutos: number; usado: number; renueva: string }[];
	ritmo?: { semana: number; adelantado: boolean };
}

export interface Estadistica {
	modelo: string;
	respuestas: number;
	fallos: number;
	ms: number;
	entrada: number;
	salida: number;
	herramientas: number;
	herramientasFalladas: number;
	respaldo: number;
	aMano: number;
}

export interface Chat {
	automatico: boolean;
	modelo?: string;
	contexto?: { usado: number; total: number };
	cuota?: { de: string; usado: number; adelantado?: boolean; renueva?: string };
}

export interface Datos {
	estadisticas?: Estadistica[];
	suscripciones?: Suscripcion[];
	cuotas: Cuenta[];
	modelos: Modelo[];
	ultimo?: string;
}

export type Accion = "fijar" | "vetar" | "quitar";

async function connection(): Promise<ConnectionInfo> {
	if (inDesktop()) return connectionInfo();
	const token = tokenFromLocation(window.location, window.sessionStorage, () => {});
	if (!token) throw new Error("no token");
	const daemon = import.meta.env.VITE_DAEMON_ORIGIN as string | undefined;
	const base = daemon ? new URL(daemon) : window.location;
	return { url: `${base.protocol === "https:" ? "wss:" : "ws:"}//${base.host}/ws`, token };
}

async function call<T>(body?: object, query = ""): Promise<T> {
	const info = await connection();
	const res = await fetch(`${uploadBase(info.url)}/apps/v1/panel-ia${query}`, {
		headers: { Authorization: `Bearer ${info.token}` },
		...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
	});
	if (!res.ok) throw new Error(`panel ${res.status}`);
	return (await res.json()) as T;
}

export const cargar = () => call<Datos>();

export const cargarChat = () => call<Chat>(undefined, "?vista=chat");

/** Who chooses the model from now on, as picked in the list. */
export const elegir = (accion: "automatico" | "a-mano") => call<unknown>({ accion });

/** Pins or vetoes a free model; answers the new list. */
export const cambiar = (modelo: string, accion: Accion) =>
	call<Pick<Datos, "modelos" | "ultimo">>({ modelo, accion });
