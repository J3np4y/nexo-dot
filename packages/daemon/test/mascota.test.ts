import type { ServerPayload } from "@nexo-dot/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { DotBridge } from "../src/bridge.ts";
import { caraDeEstado, type MascotaSink } from "../src/mascota.ts";
import type { AgentSupervisor } from "../src/supervisor.ts";
import { fakeSupervisor, waitFor } from "./helpers.ts";

const supervisors: AgentSupervisor[] = [];
afterEach(async () => {
	await Promise.all(supervisors.splice(0).map((s) => s.stop()));
});

function setup() {
	const { supervisor, dataDir } = fakeSupervisor();
	supervisors.push(supervisor);
	const eventos: string[] = [];
	const mascota: MascotaSink = {
		aviso: (texto, cara) => eventos.push(`aviso:${cara ?? "-"}:${texto}`),
		cara: (cara) => eventos.push(`cara:${cara}`),
	};
	const bridge = new DotBridge(supervisor, {
		dataDir,
		log: () => {},
		mascota,
		features: { conversations: true },
	});
	const client = { send: (_: ServerPayload) => {} };
	bridge.attach(client);
	return { supervisor, bridge, client, eventos };
}

describe("Dot to the Mascota (S6, T3)", () => {
	it("maps agent states to faces", () => {
		expect(caraDeEstado("idle")).toBe("contento");
		expect(caraDeEstado("thinking")).toBe("pensando");
		expect(caraDeEstado("working")).toBe("pensando");
		expect(caraDeEstado("needs_you")).toBe("sorpresa");
		expect(caraDeEstado("error")).toBe("neutro");
		expect(caraDeEstado("starting")).toBeUndefined();
		expect(caraDeEstado("restarting")).toBeUndefined();
	});

	it("sends the face when the agent state changes", async () => {
		const { supervisor, eventos } = setup();
		await supervisor.start();
		await supervisor.stop();
		expect(eventos).toEqual(["cara:contento", "cara:neutro"]);
	});

	it("shows a completed answer before returning to idle", async () => {
		const { supervisor, bridge, client, eventos } = setup();
		await supervisor.start();
		await bridge.handle(client, { type: "send", text: "hello" });
		await waitFor(() => bridge.agentState === "idle" && eventos.length >= 3);
		expect(eventos).toEqual(["cara:contento", "cara:pensando", "cara:habla"]);
		await waitFor(() => eventos.length === 4);
		expect(eventos.at(-1)).toBe("cara:contento");
	});

	it("shows a cancellation once and clears any pending return to idle", async () => {
		const { supervisor, bridge, client, eventos } = setup();
		await supervisor.start();
		await bridge.handle(client, { type: "send", text: "hello" });
		await waitFor(() => eventos.includes("cara:habla"));

		await bridge.handle(client, { type: "send", text: "hang" });
		await waitFor(() => bridge.agentState === "thinking");
		// Still thinking when the previous answer would have returned to idle.
		await new Promise((resolve) => setTimeout(resolve, 1250));
		expect(eventos.slice(-2)).toEqual(["cara:habla", "cara:pensando"]);
		await bridge.handle(client, { type: "abort" });
		await waitFor(() => bridge.agentState === "idle");
		expect(eventos.slice(3)).toEqual(["cara:pensando", "cara:cancelado", "cara:contento"]);
		await bridge.handle(client, { type: "abort" });
		expect(eventos.filter((face) => face === "cara:cancelado")).toHaveLength(1);
	});

	it("sends warning and error toasts as notices, not info ones", () => {
		const { bridge, eventos } = setup();
		const b = bridge as unknown as { broadcast(p: ServerPayload): void };
		b.broadcast({ type: "toast", level: "info", message: "ok" });
		b.broadcast({ type: "toast", level: "warning", message: "Un conector se apartó" });
		b.broadcast({ type: "toast", level: "error", message: "Falló" });
		expect(eventos).toEqual(["aviso:sorpresa:Un conector se apartó", "aviso:neutro:Falló"]);
	});

	it("a failing Mascota never breaks Dot", async () => {
		const { supervisor, dataDir } = fakeSupervisor();
		supervisors.push(supervisor);
		const boom = () => {
			throw new Error("down");
		};
		const bridge = new DotBridge(supervisor, {
			dataDir,
			log: () => {},
			mascota: { aviso: boom, cara: boom },
		});
		bridge.attach({ send: () => {} });
		await expect(supervisor.start()).resolves.not.toThrow();
	});
});
