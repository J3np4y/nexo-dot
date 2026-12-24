/**
 * The daemon writes some texts while running, so the build-time dictionary cannot reach them.
 * These are turned into Spanish where the window shows them; `traducir.ts` wires it in.
 */

const MODEL_CHANGE =
	/^(.+?) (did not answer earlier; using|did not answer; trying|did not finish; trying) (.+)\.$/;
const CHANGES: Record<string, string> = {
	"did not answer earlier; using": "no respondió antes; uso",
	"did not answer; trying": "no respondió; pruebo con",
	"did not finish; trying": "no terminó de responder; pruebo con",
};
/** The Nexo apps actions that ask first. */
const ACTIONS: Record<string, string> = {
	"open app": "abra una app",
	"reinstall app": "reinstale una app",
	"rollback app": "vuelva a la versión anterior de una app",
};

export function avisoEnEspanol(text: string): string {
	const change = MODEL_CHANGE.exec(text);
	if (change) {
		const [, model = "", what = "", next = ""] = change;
		return `${model === "The model" ? "El modelo" : model} ${CHANGES[what]} ${next}.`;
	}
	const ask = /^Allow (.+?) to (.+)\?$/.exec(text);
	if (ask) {
		const [, who = "", action = ""] = ask;
		return ACTIONS[action] ? `¿Permitir que ${who} ${ACTIONS[action]}?` : `¿Permitir «${action}» en ${who}?`;
	}
	if (text === "Waiting for your answer in the Nexo Dot app.")
		return "Esperando tu respuesta en la ventana de Nexo Dot.";
	return text;
}

/** Adds a notice in Spanish; the change away from a model is told once, not in every conversation. */
export function conAviso<S extends object>(state: S, message: string, add: (state: S, text: string) => S): S {
	const model = MODEL_CHANGE.exec(message)?.[1];
	if (model === undefined) return add(state, avisoEnEspanol(message));
	const told = (state as { avisados?: string[] }).avisados ?? [];
	if (told.includes(model)) return state;
	return { ...add(state, avisoEnEspanol(message)), avisados: [...told, model] };
}
