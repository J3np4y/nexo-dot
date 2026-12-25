/**
 * Keeps what Nexo Models says of the subscription quota in Dot's data folder, for the engine to read
 * when a conversation starts. The daemon asks, not the engine: the engine runs isolated, with folders
 * of its own, where Codex's sign-in is not. Pins and vetoes are fetched at the same pace.
 */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ModelsLink } from "./models-link.ts";

export const QUOTA_FILE = "cuotas-suscripciones.json";
const EVERY_MS = 5 * 60_000;

/** Asks now and then every few minutes; without Models installed it does nothing. Returns the stop. */
export function keepSubscriptionQuota(dataDir: string): () => void {
	const link = ModelsLink.find(dataDir, Date.now);
	if (!link) return () => {};
	const save = async () => {
		// Also where the engine reads what was pinned or vetoed from another app.
		void link.sharePreferences(dataDir);
		const quota = await link.quota();
		const { codex, copilot } = quota ?? {};
		if (!codex && !copilot) return;
		const file = join(dataDir, QUOTA_FILE);
		mkdirSync(dataDir, { recursive: true });
		writeFileSync(`${file}.tmp`, JSON.stringify({ at: Date.now(), codex, copilot }));
		renameSync(`${file}.tmp`, file);
	};
	// Failing only leaves the last figures, which go stale.
	const ask = () => void save().catch(() => {});
	ask();
	const timer = setInterval(ask, EVERY_MS);
	timer.unref();
	return () => clearInterval(timer);
}
