/** «Cuotas y modelos»: what is measured, what is Dot's own estimate and what cannot be known. */
import { useCallback, useEffect, useState } from "react";
import { type Accion, type Cuenta, cambiar, cargar, type Datos, type Modelo } from "./datos.ts";

const SIN_CONECTAR = ["Claude", "ChatGPT", "Copilot"];

const hora = (iso: string) =>
	new Date(iso).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });

function Tag({ tipo }: { tipo: "Medido" | "Estimado" | "No se puede saber" | "Sin conectar" }) {
	return <span className={`ia-tag ia-tag-${tipo.split(" ")[0]?.toLowerCase()}`}>{tipo}</span>;
}

function Cuota({ cuenta }: { cuenta: Cuenta }) {
	const { cuota, hoy } = cuenta;
	const total = hoy.bien + hoy.mal;
	return (
		<article className="ia-card">
			<header>
				<h3>{cuenta.nombre}</h3>
				<Tag tipo={cuota?.estado === "medido" ? "Medido" : "No se puede saber"} />
			</header>
			{cuota?.estado === "medido" ? (
				<>
					<strong>
						{cuota.restantes} de {cuota.limite}
					</strong>
					<meter min={0} max={cuota.limite || 1} value={cuota.restantes} aria-label="Peticiones que quedan" />
					<p>Peticiones gratis que quedan hoy, de todas las apps. Visto a las {hora(cuota.consultado)}.</p>
				</>
			) : (
				<p>
					{cuota?.estado === "sin-cuenta"
						? "No hay clave de OpenRouter en Dot."
						: cuota
							? "Ahora no se pudo consultar."
							: "Este proveedor no dice cuánto queda."}
				</p>
			)}
			<p>
				<Tag tipo="Estimado" /> Dot hoy: {total} {total === 1 ? "petición" : "peticiones"}
				{hoy.mal > 0 ? `, ${hoy.mal} sin respuesta` : ""}
			</p>
			<p className="ia-muted">
				{cuenta.renueva
					? `Se renueva a las ${hora(cuenta.renueva)} (calculado).`
					: "No se sabe cuándo se renueva."}
			</p>
		</article>
	);
}

function Cuotas({ datos }: { datos: Datos }) {
	return (
		<>
			<h2>Cuentas con clave</h2>
			{datos.cuotas.length === 0 ? <p>No hay ninguna cuenta con clave en Dot.</p> : null}
			{datos.cuotas.map((cuenta) => (
				<Cuota key={cuenta.id} cuenta={cuenta} />
			))}
			<h2>Suscripciones</h2>
			{SIN_CONECTAR.map((nombre) => (
				<article className="ia-card" key={nombre}>
					<header>
						<h3>{nombre}</h3>
						<Tag tipo="Sin conectar" />
					</header>
				</article>
			))}
		</>
	);
}

const estado = (m: Modelo) => {
	if (m.vetado) return "Vetado";
	if (m.apartado === "") return "Apartado por otra app";
	if (m.apartado) return `Apartado hasta las ${hora(m.apartado)}`;
	return "Sin problema anotado";
};

function Modelos({ datos, mandar }: { datos: Datos; mandar: (m: string, a: Accion) => void }) {
	// Pinned first, then the usable ones, then set aside, vetoed last.
	const peso = (m: Modelo) => (m.fijado ? 0 : m.vetado ? 3 : m.apartado === undefined ? 1 : 2);
	const lista = [...datos.modelos].sort((a, b) => peso(a) - peso(b));
	return (
		<>
			<p className="ia-muted">
				Gratuitos que Dot usa cuando elige solo. <b>Fijar</b> lo pone primero; <b>Vetar</b> impide que lo
				elija. Si eliges a mano un vetado, se le quita el veto.
			</p>
			{lista.length === 0 ? <p>Todavía no hay lista de modelos gratuitos.</p> : null}
			<ul>
				{lista.map((m) => (
					<li key={m.clave} className={m.vetado ? "ia-vetado" : undefined}>
						<div>
							<b>{m.nombre}</b>
							<p className={m.apartado === undefined && !m.vetado ? "ia-muted" : "ia-warn"}>
								{estado(m)}
								{m.clave === datos.ultimo ? " · el último que respondió" : ""}
							</p>
						</div>
						<button
							type="button"
							aria-pressed={m.fijado}
							aria-label={`Fijar ${m.nombre}`}
							onClick={() => mandar(m.clave, m.fijado ? "quitar" : "fijar")}
						>
							Fijar
						</button>
						<button
							type="button"
							aria-pressed={m.vetado}
							aria-label={`Vetar ${m.nombre}`}
							onClick={() => mandar(m.clave, m.vetado ? "quitar" : "vetar")}
						>
							Vetar
						</button>
					</li>
				))}
			</ul>
		</>
	);
}

export function Panel({ close }: { close: () => void }) {
	const [tab, setTab] = useState<"cuotas" | "modelos">("cuotas");
	const [datos, setDatos] = useState<Datos>();
	const [fallo, setFallo] = useState("");

	const leer = useCallback(() => {
		setFallo("");
		cargar().then(setDatos, () => setFallo("No se pudieron leer los datos."));
	}, []);
	useEffect(leer, [leer]);

	const mandar = (modelo: string, accion: Accion) => {
		setFallo("");
		cambiar(modelo, accion).then(
			(nuevo) => setDatos((antes) => (antes ? { ...antes, ...nuevo } : antes)),
			() => setFallo("No se pudo guardar el cambio."),
		);
	};

	return (
		<section className="ia-panel" role="dialog" aria-modal="true" aria-label="Cuotas y modelos">
			<nav>
				{(["cuotas", "modelos"] as const).map((id) => (
					<button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
						{id === "cuotas" ? "Cuotas" : "Modelos"}
					</button>
				))}
				<button type="button" className="ia-close" onClick={close}>
					Cerrar
				</button>
			</nav>
			<div className="ia-body">
				{fallo ? (
					<p role="alert" className="ia-warn">
						{fallo}{" "}
						<button type="button" onClick={leer}>
							Reintentar
						</button>
					</p>
				) : null}
				{!datos ? (
					fallo ? null : (
						<p className="ia-muted">Cargando…</p>
					)
				) : tab === "cuotas" ? (
					<Cuotas datos={datos} />
				) : (
					<Modelos datos={datos} mandar={mandar} />
				)}
			</div>
		</section>
	);
}
