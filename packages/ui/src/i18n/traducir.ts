// Translates the interface when it is built, so the source files stay as in the original app.
// It reads the syntax tree: only whole phrases listed in the dictionary, only where they are text.
import { type Plugin, parseSync } from "vite";

/** English phrase → Spanish. `{0}`, `{1}`… stand for the variables, and may be reordered or dropped. */
export type Phrases = Record<string, string>;

/** Attributes that are never read by the user. */
const CODE_ATTRIBUTES =
	/^(className|type|role|id|key|name|value|htmlFor|data-.*|aria-(labelledby|controls|activedescendant))$/;
const VISIBLE_ATTRIBUTES = /^(aria-label|title|placeholder|label|hint|action|alt)$/;
const COMPARISONS = new Set(["==", "===", "!=", "!=="]);

export interface Result {
	code: string;
	/** Phrases of the dictionary that were found. */
	used: Set<string>;
	/** Text that looks visible and has no translation. */
	missing: Set<string>;
}

// biome-ignore lint/suspicious/noExplicitAny: the parser's tree is walked generically
type Node = any;

/** The text React would show for a run of JSX text. */
function jsxValue(raw: string): string {
	const lines = raw.split(/\r\n|\n|\r/);
	return lines
		.map((line, i) => {
			let out = line.replace(/\t/g, " ");
			if (i > 0) out = out.trimStart();
			if (i < lines.length - 1) out = out.trimEnd();
			return out;
		})
		.filter(Boolean)
		.join(" ");
}

const decode = (text: string) =>
	text.replace(
		/&(amp|lt|gt|quot|apos);/g,
		(_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[e as "amp"],
	);

/** Splits a translation at its placeholders: ["Conectado a ", 0, "."]. */
const parts = (text: string): (string | number)[] =>
	text.split(/\{(\d+)\}/).map((piece, i) => (i % 2 ? Number(piece) : piece));

const lineBreaks = (text: string) => text.split("\n").length - 1;

export function translate(source: string, file: string, phrases: Phrases): Result {
	const used = new Set<string>();
	const missing = new Set<string>();

	const lookup = (english: string, visible: boolean): string | undefined => {
		const found = Object.hasOwn(phrases, english) ? phrases[english] : undefined;
		if (found !== undefined) used.add(english);
		else if (/[A-Za-z]{2}/.test(english) && !/[áéíóúñ¿¡]/i.test(english)) {
			if (visible || /^[A-Z][a-z’']*[,.:]? [a-z]/.test(english)) missing.add(english);
		}
		return found;
	};

	/** The source of a node with its own translations and those of everything inside. */
	const emit = (node: Node, parent: Node, attribute: string, visible: boolean): string => {
		if (node.type === "ImportDeclaration" || node.type.startsWith("TS")) {
			// Types are left alone, but `x as const` and `y satisfies T` wrap real values.
			if (!node.expression) return source.slice(node.start, node.end);
		}
		if (node.type === "JSXAttribute") {
			attribute = String(node.name.name);
			if (CODE_ATTRIBUTES.test(attribute)) return source.slice(node.start, node.end);
			visible = VISIBLE_ATTRIBUTES.test(attribute);
		}
		const isKey = parent?.type === "Property" && parent.key === node;
		const isTest =
			(parent?.type === "BinaryExpression" && COMPARISONS.has(parent.operator)) ||
			(parent?.type === "SwitchCase" && parent.test === node);

		if (node.type === "JSXText") {
			const value = decode(jsxValue(node.value));
			const found = value.trim() ? lookup(value.trim(), true) : undefined;
			const raw = source.slice(node.start, node.end);
			if (found === undefined) return raw;
			const spaced = value.replace(value.trim(), () => found);
			return `{${JSON.stringify(spaced)}${"\n".repeat(lineBreaks(raw))}}`;
		}
		if (node.type === "Literal" && typeof node.value === "string" && !isKey && !isTest) {
			const found = lookup(node.value, visible);
			if (found === undefined) return source.slice(node.start, node.end);
			// An attribute string is not JavaScript: it goes in braces.
			return parent?.type === "JSXAttribute" ? `{${JSON.stringify(found)}}` : JSON.stringify(found);
		}
		if (node.type === "TemplateLiteral" && !isTest) {
			const key = node.quasis.map((q: Node, i: number) => (i ? `{${i - 1}}` : "") + q.value.cooked).join("");
			const found = lookup(key, visible);
			if (found !== undefined) {
				const values = node.expressions.map((e: Node) => emit(e, node, attribute, false));
				const body = parts(found)
					.map((piece) =>
						typeof piece === "number"
							? `\${${values[piece]}}`
							: JSON.stringify(piece)
									.slice(1, -1)
									.replace(/`|\$\{/g, "\\$&"),
					)
					.join("");
				const lost = lineBreaks(source.slice(node.start, node.end)) - lineBreaks(body);
				return `\`${body}\`${"\n".repeat(Math.max(0, lost))}`;
			}
		}
		return splice(node, attribute, visible);
	};

	/**
	 * Text mixed with variables, `Add {name}?`, translated as one phrase. A run is what lies between
	 * two elements; without a whole-phrase entry its pieces are translated one by one.
	 */
	const sentence = (run: Node[], parent: Node, attribute: string): string | undefined => {
		const slots = run.filter(
			(c) => c.type === "JSXExpressionContainer" && c.expression.type !== "JSXEmptyExpression",
		);
		if (slots.length === 0 || !run.some((c) => c.type === "JSXText")) return undefined;
		const whole = run
			.map((c) => {
				if (c.type === "JSXText") return decode(jsxValue(c.value));
				const slot = slots.indexOf(c);
				return slot < 0 ? "" : `{${slot}}`;
			})
			.join("");
		const key = whole.trim();
		if (!Object.hasOwn(phrases, key)) return undefined;
		used.add(key);
		const values = slots.map((c) => emit(c, parent, attribute, false));
		const text = whole.replace(key, () => phrases[key] as string);
		const body = parts(text)
			.map((piece) => (typeof piece === "number" ? values[piece] : piece && `{${JSON.stringify(piece)}}`))
			.join("");
		const lost = lineBreaks(source.slice(run[0].start, run.at(-1).end)) - lineBreaks(body);
		return lost > 0 ? `${body}{${"\n".repeat(lost)}}` : body;
	};

	/** Translates the whole phrases among an element's children. */
	const sentences = (node: Node, attribute: string): Map<Node, { end: number; code: string }> => {
		const found = new Map<Node, { end: number; code: string }>();
		let run: Node[] = [];
		for (const child of [...(node.children ?? []), undefined]) {
			if (child?.type === "JSXText" || child?.type === "JSXExpressionContainer") {
				run.push(child);
				continue;
			}
			const code = sentence(run, node, attribute);
			if (code !== undefined) found.set(run[0], { end: run.at(-1).end, code });
			run = [];
		}
		return found;
	};

	/** A node's source with each child replaced by its translation. */
	const splice = (node: Node, attribute: string, visible: boolean): string => {
		const children: Node[] = [];
		for (const [name, value] of Object.entries(node)) {
			if (name === "parent") continue;
			for (const child of Array.isArray(value) ? value : [value]) {
				if (child && typeof (child as Node).type === "string" && typeof (child as Node).start === "number")
					children.push(child);
			}
		}
		children.sort((a, b) => a.start - b.start);
		const whole = sentences(node, attribute);
		let out = "";
		let at: number = node.start;
		for (const child of children) {
			// A shorthand property lists the same range twice.
			if (child.start < at) continue;
			const run = whole.get(child);
			out += source.slice(at, child.start) + (run ? run.code : emit(child, node, attribute, visible));
			at = run ? run.end : child.end;
		}
		return out + source.slice(at, node.end);
	};

	const { program, errors } = parseSync(file, source);
	if (errors.length) throw new Error(`${file}: ${errors[0]?.message}`);
	const code =
		source.slice(0, program.start) + emit(program, undefined, "", false) + source.slice(program.end);
	return { code, used, missing };
}

/** Texts that arrive while running: where the original shows them, they go through `avisos.ts`. */
const LIVE: Record<string, { from: string; to: string; use: string }[]> = {
	"store.ts": [
		{
			from: "return addNotice(state, message.level, message.message);",
			to: "return conAviso(state, message.message, (s, text) => addNotice(s, message.level, text));",
			use: 'import { conAviso } from "./i18n/avisos.ts";',
		},
	],
	"components/AskCard.tsx": [
		{
			from: "{ask.title}</p>",
			to: "{avisoEnEspanol(ask.title)}</p>",
			use: 'import { avisoEnEspanol } from "../i18n/avisos.ts";',
		},
		{
			from: "{ask.message}</p>",
			to: "{avisoEnEspanol(ask.message)}</p>",
			use: "",
		},
	],
};

/** The Vite plugin. Tests run on the original English, so it stays out of them. */
export function traducir(dictionary: Record<string, Phrases>): Plugin {
	return {
		name: "nexo-dot:traducir",
		enforce: "pre",
		apply: (_config, env) => env.mode !== "test",
		transform(source, id) {
			const file = id.split("?")[0]?.split("/src/")[1];
			const phrases = file ? (dictionary[file] ?? (LIVE[file] ? {} : undefined)) : undefined;
			if (!phrases || !file) return null;
			const translated = translate(source, file, phrases);
			const { used } = translated;
			let { code } = translated;
			for (const { from, to, use } of LIVE[file] ?? []) {
				if (!code.includes(from)) this.warn(`Sin conectar en ${file}: ${from}`);
				// Imports go last so the lines stay where they were.
				else code = `${code.replaceAll(from, to)}${use && `\n${use}`}`;
			}
			for (const phrase of Object.keys(phrases)) {
				if (!used.has(phrase)) this.warn(`Sin usar en ${file}: ${phrase}`);
			}
			return { code, map: null };
		},
	};
}
