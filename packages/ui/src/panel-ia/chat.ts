/**
 * By the model list: «Automático» as its first entry, a ring for the quota behind the model in use
 * and a very small bar for how full the conversation is. Added from outside the original picker,
 * so its file stays as it is.
 */
import { type Chat, cargarChat, elegir } from "./datos.ts";

const EVERY_MS = 3000;
let chat: Chat | undefined;

const mil = (n: number) => (n < 1000 ? String(n) : `${Math.round(n / 1000)} mil`);

const short = (model: string) => model.slice(model.lastIndexOf("/") + 1).replace(/:free$/, "");

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => {
	const node = document.createElement(tag);
	node.className = className;
	return node;
};

/** Only writes what changed, so watching the page does not feed itself. */
const set = (node: HTMLElement, name: string, value: string) => {
	if (node.getAttribute(name) !== value) node.setAttribute(name, value);
};

function figures(picker: HTMLElement, data: Chat): void {
	let box = picker.querySelector<HTMLElement>("[data-ia-chat]");
	if (!box) {
		box = element("span", "ia-chat");
		box.setAttribute("data-ia-chat", "");
		const context = element("span", "ia-context");
		context.append(element("i", ""));
		box.append(element("span", "ia-ring"), context);
		picker.querySelector(".model-chip")?.after(box);
	}
	const [ring, context] = [...box.children] as [HTMLElement, HTMLElement];

	const { cuota, contexto } = data;
	const dia = cuota?.renueva
		? `. Se renueva el ${new Date(cuota.renueva).toLocaleString("es-ES", { weekday: "long", hour: "2-digit", minute: "2-digit" })}`
		: "";
	const ahead = cuota?.adelantado ? ", por delante del ritmo" : "";
	set(ring, "class", `ia-ring${cuota ? "" : " ia-unknown"}${cuota?.adelantado ? " ia-ahead" : ""}`);
	set(
		ring,
		"title",
		cuota ? `${cuota.de}: ${cuota.usado} % usado${ahead}${dia}` : "Cuota: no se puede saber",
	);
	set(ring, "style", `--used: ${Math.min(100, cuota?.usado ?? 0)}%`);

	const full = contexto ? Math.min(100, Math.round((contexto.usado * 100) / contexto.total)) : 0;
	set(context, "class", `ia-context${contexto ? "" : " ia-unknown"}`);
	set(
		context,
		"title",
		contexto ? `${mil(contexto.usado)} / ${mil(contexto.total)}` : "Contexto: todavía sin dato",
	);
	set(context.firstElementChild as HTMLElement, "style", `width: ${full}%`);
}

function entry(picker: HTMLElement, data: Chat): void {
	const list = picker.querySelector(".model-list");
	if (!list) return;
	let button = picker.querySelector<HTMLButtonElement>("[data-ia-auto-option]");
	if (!button) {
		button = element("button", "ia-auto");
		button.type = "button";
		button.setAttribute("data-ia-auto-option", "");
		button.innerHTML = "<b>Automático</b><span>Gratis primero; Codex, Gemini y Copilot de respaldo</span>";
		list.before(button);
	}
	set(button, "aria-pressed", String(data.automatico));
}

export function pintar(): void {
	const picker = document.querySelector<HTMLElement>(".model-picker");
	if (!picker || !chat) return;
	figures(picker, chat);
	entry(picker, chat);
	// The chip's own name can be old: in «Automático» it says who is answering.
	const name = picker.querySelector<HTMLElement>(".model-chip-name");
	if (!name) return;
	if (chat.automatico)
		set(name, "data-ia-auto", `Automático${chat.modelo ? ` · ${short(chat.modelo)}` : ""}`);
	else name.removeAttribute("data-ia-auto");
}

export async function refrescar(): Promise<void> {
	if (!document.querySelector(".model-picker")) return;
	try {
		chat = await cargarChat();
	} catch {
		// Nothing is shown rather than an invented figure.
		return;
	}
	pintar();
}

function note(accion: "automatico" | "a-mano"): void {
	if (chat) chat = { ...chat, automatico: accion === "automatico" };
	pintar();
	elegir(accion).then(refrescar, () => {});
}

document.addEventListener(
	"click",
	(event) => {
		const target = event.target as Element;
		if (target.closest?.("[data-ia-auto-option]")) {
			note("automatico");
			// Closes the list the way the chip does.
			document.querySelector<HTMLButtonElement>(".model-chip")?.click();
		} else if (target.closest?.(".model-option")) note("a-mano");
	},
	true,
);
document.addEventListener(
	"keydown",
	(event) => {
		if (event.key !== "Enter" || !(event.target as Element).matches?.(".model-search")) return;
		if (document.querySelector(".model-option")) note("a-mano");
	},
	true,
);

new MutationObserver(pintar).observe(document.documentElement, { childList: true, subtree: true });
setInterval(() => {
	if (!document.hidden) void refrescar();
}, EVERY_MS);
