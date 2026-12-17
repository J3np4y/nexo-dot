import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { FAKE_AGENT, tempDir } from "./helpers.ts";

// The engine only remembers the Git identity of a folder that is a repository: in any other it asks
// Git again, blocking, dozens of times while it starts.
async function start(dataDir: string, workspace: string) {
	const daemon = await startDaemon({
		port: 0,
		host: "127.0.0.1",
		dataDir,
		workspace,
		uiDir: dataDir,
		agentCommand: process.execPath,
		agentArgs: [FAKE_AGENT],
	});
	await daemon.close();
}

describe("the assistant's workspace", () => {
	it("is a Git repository when it is the assistant's own folder, and keeps its files", async () => {
		const dataDir = tempDir();
		const workspace = join(dataDir, "workspace");
		mkdirSync(workspace);
		writeFileSync(join(workspace, "note.txt"), "kept");
		await start(dataDir, workspace);
		const root = execFileSync("git", ["-C", workspace, "rev-parse", "--git-dir"], { encoding: "utf8" });
		expect(root.trim()).toBe(".git");
		expect(existsSync(join(workspace, "note.txt"))).toBe(true);
	});

	it("is left alone when the user chose the folder", async () => {
		const dataDir = tempDir();
		const chosen = tempDir();
		await start(dataDir, chosen);
		expect(existsSync(join(chosen, ".git"))).toBe(false);
	});
});
