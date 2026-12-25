import { describe, expect, it } from "vitest";
import { leerSuscripcion, ritmoSemanal } from "../src/ritmo.ts";

const NOW = Date.UTC(2026, 11, 25, 12);
const DAY = 24 * 60 * 60 * 1000;
/** A weekly window with `left` days to go. */
const week = (usado: number, left: number) => ({
	minutos: 10080,
	usado,
	renueva: new Date(NOW + left * DAY).toISOString(),
});

describe("the weekly pace", () => {
	it("is ahead only when more quota than week has gone", () => {
		// Half of the week gone.
		expect(ritmoSemanal([week(50, 3.5)], NOW)).toEqual({ semana: 50, adelantado: false });
		expect(ritmoSemanal([week(51, 3.5)], NOW)).toEqual({ semana: 50, adelantado: true });
		expect(ritmoSemanal([week(0, 7)], NOW)).toEqual({ semana: 0, adelantado: false });
	});

	it("says nothing without a weekly window", () => {
		expect(
			ritmoSemanal([{ minutos: 300, usado: 90, renueva: new Date(NOW).toISOString() }], NOW),
		).toBeUndefined();
	});
});

describe("what Models says of an account", () => {
	it("is unknown unless it brings real figures", () => {
		expect(leerSuscripcion(undefined)).toEqual({ estado: "desconocida", motivo: "sin-models" });
		expect(leerSuscripcion({ estado: "desconocida", motivo: "sin-lectura" })).toEqual({
			estado: "desconocida",
			motivo: "sin-lectura",
		});
		expect(leerSuscripcion({ estado: "medida", ventanas: [{ usado: "3" }] })).toEqual({
			estado: "desconocida",
			motivo: "sin-respuesta",
		});
	});
});
