/**
 * The quota of the subscription accounts as Nexo Models reports it (`orden: cuota`), and whether the
 * weekly one is being spent faster than the week goes by.
 */
export interface Ventana {
	/** How long the window lasts: 300 is 5 hours, 10080 a week. */
	minutos: number;
	/** Percentage used, 0 to 100. */
	usado: number;
	/** When it starts again, ISO. */
	renueva: string;
}

export type Suscripcion =
	| { estado: "medida"; plan?: string; agotada: boolean; ventanas: Ventana[] }
	| { estado: "desconocida"; motivo: string };

const WEEK = 7 * 24 * 60;

export interface Ritmo {
	/** Percentage of the week gone by. */
	semana: number;
	/** True when the share of quota used is above the share of the week gone by. */
	adelantado: boolean;
}

/** Undefined without a weekly window: then there is no pace to tell. */
export function ritmoSemanal(ventanas: Ventana[], now: number): Ritmo | undefined {
	const week = ventanas.find((v) => v.minutos === WEEK);
	const left = week ? Date.parse(week.renueva) - now : Number.NaN;
	if (!week || Number.isNaN(left)) return undefined;
	const gone = Math.min(1, Math.max(0, 1 - left / (WEEK * 60_000))) * 100;
	return { semana: Math.round(gone), adelantado: week.usado > gone };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** What Models said of one account, checked: anything odd is unknown, never a number. */
export function leerSuscripcion(value: unknown): Suscripcion {
	if (!isRecord(value)) return { estado: "desconocida", motivo: "sin-models" };
	if (value.estado !== "medida" || !Array.isArray(value.ventanas)) {
		const motivo = typeof value.motivo === "string" ? value.motivo : "sin-respuesta";
		return { estado: "desconocida", motivo };
	}
	const ventanas = value.ventanas.filter(
		(v): v is Ventana =>
			isRecord(v) &&
			typeof v.minutos === "number" &&
			typeof v.usado === "number" &&
			typeof v.renueva === "string",
	);
	if (ventanas.length === 0) return { estado: "desconocida", motivo: "sin-respuesta" };
	return {
		estado: "medida",
		agotada: value.agotada === true,
		ventanas,
		...(typeof value.plan === "string" ? { plan: value.plan } : {}),
	};
}
