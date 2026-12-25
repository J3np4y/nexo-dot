import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ModelsLink } from "./models-link.ts";
import { count, noteHandPick, readPreferences, setPreference } from "./preferencias.ts";

/** How long a model that did not answer is set aside. */
export const SET_ASIDE_MS = 6 * 60 * 60 * 1000;

interface Saved {
	failed: Record<string, string>;
	lastGood?: string;
}

/** The entry that stands for all the models of a "provider/id" key's provider. */
const accountKey = (key: string) => `${key.slice(0, key.indexOf("/"))}/*`;

/** Who answers first: the free ones, then the subscription and paid-for backups, in this order. */
const TURNS: Record<string, number> = {
	"openai-codex": 1,
	google: 2,
	"github-copilot": 3,
	anthropic: 4,
	xai: 4,
	"kimi-coding": 4,
};
/** Its free allowance is smaller than one request of Dot's. */
const NEVER = "groq";

/**
 * Whether the error says the account itself has no credit. Only Hugging Face: without credit
 * OpenRouter still answers with its free models.
 */
export function isAccountFailure(key: string, error: string): boolean {
	return key.startsWith("huggingface/") && /^\s*402\b/.test(error);
}

/**
 * How long a failure waits for another model of its provider to answer before it is forgotten. Dot
 * cannot tell a broken model from no network or a rejected key: only that answer shows it was the model.
 */
const PROOF_MS = 5 * 60 * 1000;

/**
 * Which models failed to answer lately and which one answered last, kept in a file so a restart
 * does not walk the whole list again. Keys are "provider/id". With Nexo Models installed, it is told
 * how each one did, and what other apps set aside counts here too.
 */
export class ModelHealth {
	private readonly file: string;
	private readonly now: () => number;
	private saved: Saved = { failed: {} };
	private readonly link: ModelsLink | undefined;
	/** Failures Models has not been told of, with when they happened. */
	private readonly unproven = new Map<string, number>();

	constructor(file: string, now: () => number = Date.now) {
		this.file = file;
		this.now = now;
		this.link = ModelsLink.find(dirname(file), now);
		try {
			if (existsSync(file)) {
				const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>;
				this.saved = {
					failed: typeof raw.failed === "object" && raw.failed ? raw.failed : {},
					...(typeof raw.lastGood === "string" ? { lastGood: raw.lastGood } : {}),
				};
			}
		} catch {
			// A damaged file only loses the memory.
		}
	}

	get lastGood(): string | undefined {
		return this.saved.lastGood;
	}

	/** When the model, or its whole account, failed, while it is still set aside. */
	failedAt(key: string): string | undefined {
		return this.recent(key) ?? this.recent(accountKey(key)) ?? this.sharedAt(key);
	}

	/** True while the account behind the model has no credit: none of its models can answer. */
	accountAside(key: string): boolean {
		return (this.recent(accountKey(key)) ?? this.link?.asideAt(accountKey(key))) !== undefined;
	}

	/** Sets aside every model of the key's provider. */
	accountFailed(key: string): void {
		this.failed(accountKey(key));
		// An account out of credit needs no proof.
		this.link?.report(accountKey(key), false, SET_ASIDE_MS / 60_000);
		this.unproven.delete(accountKey(key));
		if (this.saved.lastGood?.startsWith(accountKey(key).slice(0, -1))) delete this.saved.lastGood;
		this.save();
	}

	/** When Dot learned that another app set the model, or its whole account, aside. */
	private sharedAt(key: string): string | undefined {
		return this.link?.asideAt(key) ?? this.link?.asideAt(accountKey(key));
	}

	/** Resolves once Models has been told and asked everything so far. */
	idle(): Promise<void> {
		return this.link?.idle() ?? Promise.resolve();
	}

	/** `key` answered: the recent failures of its provider were the models' own fault. */
	private tell(key: string): void {
		this.unproven.delete(key);
		for (const [failed, at] of this.unproven) {
			if (accountKey(failed) !== accountKey(key)) continue;
			this.unproven.delete(failed);
			if (this.now() - at < PROOF_MS) this.link?.report(failed, false, SET_ASIDE_MS / 60_000);
		}
		this.link?.report(key, true, SET_ASIDE_MS / 60_000);
	}

	private recent(key: string): string | undefined {
		const at = this.saved.failed[key];
		if (!at) return undefined;
		return this.now() - Date.parse(at) < SET_ASIDE_MS ? at : undefined;
	}

	/** Vetoed in the AI panel: Dot does not stay on it by itself. */
	vetoed(key: string): boolean {
		return readPreferences(dirname(this.file)).vetados.includes(key);
	}

	/** The user picked it by hand: its failure and its veto no longer count. */
	forget(key: string): void {
		noteHandPick(dirname(this.file));
		if (this.vetoed(key)) {
			setPreference(dirname(this.file), key, "quitar");
			this.link?.prefer(dirname(this.file), key, "quitar");
		}
		if (!this.failedAt(key)) return;
		delete this.saved.failed[key];
		delete this.saved.failed[accountKey(key)];
		this.unproven.delete(key);
		this.save();
	}

	failed(key: string): void {
		count(`${this.file}.conteo.json`, key, false, this.now());
		if (this.link) this.unproven.set(key, this.now());
		this.saved.failed[key] = new Date(this.now()).toISOString();
		if (this.saved.lastGood === key) delete this.saved.lastGood;
		this.save();
	}

	answered(key: string): void {
		count(`${this.file}.conteo.json`, key, true, this.now());
		this.tell(key);
		if (this.saved.lastGood === key && !this.failedAt(key)) return;
		delete this.saved.failed[key];
		delete this.saved.failed[accountKey(key)];
		this.saved.lastGood = key;
		this.save();
	}

	/**
	 * The order to try models in after `current` failed: the one that answered last, then the
	 * others in list order from after `current`, and the ones set aside at the end. The model the
	 * user pinned goes before all unless set aside, and the vetoed ones are left out. The free
	 * ones always go before the backups: Codex, then Gemini, then Copilot.
	 */
	order<T extends { provider: string; id: string }>(models: T[], current?: string): T[] {
		const key = (m: T) => `${m.provider}/${m.id}`;
		const start = current ? models.findIndex((m) => key(m) === current) + 1 : 0;
		const { fijado, vetados } = readPreferences(dirname(this.file));
		const rotated = [...models.slice(start), ...models.slice(0, start)].filter(
			(m) => !vetados.includes(key(m)) && m.provider !== NEVER,
		);
		// The last one to answer goes first, unless another app has set it aside since.
		const { lastGood } = this.saved;
		const pinned =
			fijado && rotated.some((m) => key(m) === fijado) && !this.failedAt(fijado) ? fijado : undefined;
		const first = pinned ?? (lastGood && !this.sharedAt(lastGood) ? lastGood : undefined);
		const good = rotated.filter((m) => key(m) === first);
		const fresh = rotated.filter((m) => key(m) !== first && !this.failedAt(key(m)));
		const aside = rotated.filter((m) => key(m) !== first && this.failedAt(key(m)));
		const usable = [...good, ...fresh];
		const turn = (m: T) => TURNS[m.provider] ?? 0;
		usable.sort((a, b) => turn(a) - turn(b));
		return [...usable, ...aside];
	}

	private save(): void {
		try {
			mkdirSync(dirname(this.file), { recursive: true });
			writeFileSync(this.file, JSON.stringify(this.saved, null, 2));
		} catch {
			// Not being able to save only loses the memory.
		}
	}
}
