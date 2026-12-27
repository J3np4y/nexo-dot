/** La pone la compilación (`define` de vite.config.ts): el instalador de Nexo la cuenta en NEXO_VERSION. */
declare const __APP_VERSION__: string;

/** Nombre, versión, autor y año: el último bloque de los ajustes. */
export function AcercaDe() {
	return (
		<div className="acerca">
			<img src="./favicon.png" width={48} height={48} alt="" />
			<div>
				<p className="acerca-nombre">Nexo Dot</p>
				<p>Versión {__APP_VERSION__}</p>
				<p className="acerca-autor">Jenpay, 2026</p>
			</div>
		</div>
	);
}
