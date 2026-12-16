import { invoke } from "@tauri-apps/api/core";
import { type FormEvent, useRef, useState } from "react";

type Referencia = { proyecto: string; fecha: string };
type LocalJournal = {
	listar(): Promise<Referencia[]>;
	abrir(proyecto: string, fecha: string): Promise<string>;
};
const api: LocalJournal = {
	listar: () => invoke("journal_listar"),
	abrir: (proyecto, fecha) => invoke("journal_abrir", { proyecto, fecha }),
};

export function DevJournal({ local = api }: { local?: LocalJournal }) {
	const dialogo = useRef<HTMLDialogElement>(null);
	const boton = useRef<HTMLButtonElement>(null);
	const peticion = useRef(0);
	const [entradas, setEntradas] = useState<Referencia[]>([]);
	const [proyecto, setProyecto] = useState("");
	const [fecha, setFecha] = useState("");
	const [markdown, setMarkdown] = useState("");
	const [estado, setEstado] = useState("");
	const [cargando, setCargando] = useState(false);
	const proyectos = [...new Set(entradas.map((item) => item.proyecto))];

	async function mostrar() {
		const turno = ++peticion.current;
		setMarkdown("");
		setEstado("");
		setEntradas([]);
		setProyecto("");
		setFecha("");
		setCargando(true);
		dialogo.current?.showModal();
		try {
			const referencias = await local.listar();
			if (turno !== peticion.current) return;
			setEntradas(referencias);
			setProyecto(referencias[0]?.proyecto ?? "");
			setFecha(referencias[0]?.fecha ?? "");
			if (!referencias.length) setEstado("Genera una entrada en Deck para abrirla aquí.");
		} catch {
			if (turno === peticion.current) setEstado("No se pudo consultar el diario local.");
		} finally {
			if (turno === peticion.current) setCargando(false);
		}
	}

	async function abrir(e: FormEvent) {
		e.preventDefault();
		const turno = ++peticion.current;
		setMarkdown("");
		setEstado("");
		setCargando(true);
		try {
			const texto = await local.abrir(proyecto, fecha);
			if (turno === peticion.current) setMarkdown(texto);
		} catch {
			if (turno === peticion.current) setEstado("La entrada local ya no está disponible.");
		} finally {
			if (turno === peticion.current) setCargando(false);
		}
	}

	return (
		<>
			<button type="button" ref={boton} className="journal-open" onClick={() => void mostrar()}>
				Abrir diario
			</button>
			<dialog
				ref={dialogo}
				className="journal-local"
				aria-labelledby="journal-local-title"
				onClose={() => {
					peticion.current++;
					setMarkdown("");
					boton.current?.focus();
				}}
			>
				<header>
					<h2 id="journal-local-title">Dev Journal</h2>
					<form method="dialog">
						<button type="submit">Cerrar</button>
					</form>
				</header>
				<form onSubmit={abrir}>
					<label>
						Proyecto
						<select
							value={proyecto}
							disabled={cargando || !proyectos.length}
							onChange={(e) => {
								const nombre = e.target.value;
								setProyecto(nombre);
								setFecha(entradas.find((item) => item.proyecto === nombre)?.fecha ?? "");
								setMarkdown("");
							}}
						>
							{proyectos.map((nombre) => (
								<option key={nombre}>{nombre}</option>
							))}
						</select>
					</label>
					<label>
						Fecha
						<select
							value={fecha}
							disabled={cargando || !proyecto}
							onChange={(e) => {
								setFecha(e.target.value);
								setMarkdown("");
							}}
						>
							{entradas
								.filter((item) => item.proyecto === proyecto)
								.map((item) => (
									<option key={item.fecha}>{item.fecha}</option>
								))}
						</select>
					</label>
					<button type="submit" disabled={!fecha || cargando}>
						Abrir Markdown local
					</button>
				</form>
				<p role="status">{cargando ? "Consultando el diario local…" : estado}</p>
				{markdown && (
					<section aria-label="Entrada Markdown local">
						<pre>{markdown}</pre>
					</section>
				)}
			</dialog>
		</>
	);
}
