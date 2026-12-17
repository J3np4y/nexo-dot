import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { FAKE_AGENT, tempDir } from "./helpers.ts";

describe("startup timings", () => {
	it("logs how long each startup phase took, in order", async () => {
		const dataDir = tempDir();
		const uiDir = join(dataDir, "ui");
		mkdirSync(uiDir);
		writeFileSync(join(uiDir, "index.html"), "<!doctype html>");
		const lines: string[] = [];
		const daemon = await startDaemon({
			port: 0,
			host: "127.0.0.1",
			dataDir,
			workspace: join(dataDir, "workspace"),
			uiDir,
			agentCommand: process.execPath,
			agentArgs: [FAKE_AGENT],
			log: (line) => lines.push(line),
		});
		await daemon.close();
		const phases = lines.flatMap((line) => /^startup: (.+) \+\d+ ms$/.exec(line)?.[1] ?? []);
		expect(phases).toEqual(["setup", "listening", "connectors", "models", "engine"]);
	});
});
