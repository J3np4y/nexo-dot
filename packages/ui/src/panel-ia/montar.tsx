/**
 * Adds «Cuotas y modelos» to the «More» menu and shows the panel. Mounted from a file of its own,
 * like `menu-esc.ts`, so the original app's files stay as they are.
 */
import { createRoot, type Root } from "react-dom/client";
import { abrirVentana } from "./datos.ts";
import { Panel } from "./Panel.tsx";
import "./panel.css";
import "./chat.ts";

const MARK = "data-panel-ia";
let root: Root | undefined;
let host: HTMLElement | undefined;

export function cerrar(): void {
	root?.unmount();
	host?.remove();
	root = undefined;
	host = undefined;
}

/** The Models window if it is installed; otherwise the panel. */
export async function abrir(): Promise<void> {
	if (await abrirVentana().catch(() => false)) return;
	if (host) return;
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	root.render(<Panel close={cerrar} />);
}

export function anadirBoton(): void {
	const menu = document.querySelector(".header-menu-items");
	if (!menu || menu.querySelector(`[${MARK}]`)) return;
	const button = document.createElement("button");
	button.type = "button";
	button.className = "icon";
	button.setAttribute(MARK, "");
	// A gauge, drawn like the menu's other icons.
	button.innerHTML =
		'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 18a9 9 0 1 1 16 0"/><path d="m12 14 4-4"/></svg><span>Cuotas y modelos</span>';
	button.addEventListener("click", abrir);
	menu.append(button);
}

new MutationObserver(anadirBoton).observe(document.documentElement, { childList: true, subtree: true });
anadirBoton();

// Esc closes the panel and not the whole window.
document.addEventListener(
	"keydown",
	(event) => {
		if (event.key !== "Escape" || !host) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		cerrar();
	},
	true,
);
