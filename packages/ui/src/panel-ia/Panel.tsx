/** «Cuotas y modelos»: what is measured, what is Dot's own estimate and what cannot be known. */
import { useCallback, useEffect, useState } from "react";
import {
	type Accion,
	type Cuenta,
	cambiar,
	cargar,
	type Datos,
	type Estadistica,
	type Modelo,
	type Suscripcion,
} from "./datos.ts";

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

const dia = (iso: string) =>
	new Date(iso).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });

const ventana = (minutos: number) =>
	minutos === 10080 ? "Semana" : minutos === 300 ? "Tramo de 5 horas" : `Tramo de ${minutos} minutos`;

/** Why a subscription's figures are unknown. */
const MOTIVOS: Record<string, string> = {
	"sin-lectura": "Nexo Models todavía no sabe leer esta cuota.",
	"sin-programa": "No se encuentra en este PC el programa con el que preguntarla.",
	"sin-models": "Nexo Models no la ha dicho.",
};

function Suscrita({ cuenta }: { cuenta: Suscripcion }) {
	const { ritmo } = cuenta;
	return (
		<article className="ia-card">
			<header>
				<h3>{cuenta.nombre}</h3>
				<Tag tipo={cuenta.estado === "medida" ? "Medido" : "No se puede saber"} />
			</header>
			{cuenta.estado !== "medida" ? (
				<p>{MOTIVOS[cuenta.motivo ?? ""] ?? "Ahora no se pudo consultar."}</p>
			) : (
				<>
					{cuenta.agotada ? <p className="ia-warn">Agotada por ahora.</p> : null}
					{cuenta.ventanas?.map((v) => (
						<div key={v.minutos}>
							<strong>
								{ventana(v.minutos)}: {v.usado} % usado
							</strong>
							<meter min={0} max={100} value={v.usado} aria-label={`${ventana(v.minutos)} usado`} />
							<p className="ia-muted">
								Se renueva el {dia(v.renueva)} a las {hora(v.renueva)}.
							</p>
						</div>
					))}
					{ritmo ? (
						<p>
							<Tag tipo="Estimado" /> Ha pasado el {ritmo.semana} % de la semana: vas{" "}
							{ritmo.adelantado ? "por delante" : "por debajo"} del ritmo.
						</p>
					) : null}
				</>
			)}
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
			{datos.suscripciones?.map((cuenta) => (
				<Suscrita key={cuenta.id} cuenta={cuenta} />
			))}
			<article className="ia-card">
				<header>
					<h3>Claude</h3>
					<Tag tipo="Sin conectar" />
				</header>
			</article>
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
				Gratuitos que Dot usa en «Automático». <b>Fijar</b> lo pone primero; <b>Vetar</b> impide que lo elija.
				Si eliges a mano un vetado, se le quita el veto.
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

const mil = (n: number) => (n < 1000 ? String(n) : `${Math.round(n / 1000)} mil`);

/** What Models counted: numbers only. */
function ComoHaIdo({ modelos }: { modelos: Estadistica[] | undefined }) {
	return (
		<>
			<h2>Cómo ha ido (30 días)</h2>
			{!modelos ? <p className="ia-muted">Nexo Models no lo dice todavía.</p> : null}
			{modelos?.length === 0 ? <p className="ia-muted">Todavía no hay respuestas anotadas.</p> : null}
			{modelos?.map((m) => (
				<article className="ia-card" key={m.modelo}>
					<h3>{m.modelo}</h3>
					<p>
						{m.respuestas} bien, {m.fallos} mal · {(m.ms / 1000).toFixed(1).replace(".", ",")} s de media
					</p>
					<p className="ia-muted">
						Tokens: {mil(m.entrada)} de entrada, {mil(m.salida)} de salida · herramientas: {m.herramientas} (
						{m.herramientasFalladas} mal) · de respaldo: {m.respaldo} · a mano: {m.aMano}
					</p>
				</article>
			))}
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
					<>
						<Modelos datos={datos} mandar={mandar} />
						<ComoHaIdo modelos={datos.estadisticas} />
					</>
				)}
			</div>
		</section>
	);
}
