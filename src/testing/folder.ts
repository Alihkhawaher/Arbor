import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Everything that one run of tests writes is in here; `setup.ts` takes it away at the end. */
const all = mkdtempSync(join(tmpdir(), "arbor-test-"));

/** A new empty folder for a test. */
export function tempFolder(): string {
	return mkdtempSync(join(all, "f"));
}

/** Puts a made-up home in place of the user's, so that no test can reach the real `~/.arbor`, or find what is installed there and start it: Arbor for Windows, or the Claude Code and the Codex of their apps. */
export function madeUpHome(): void {
	const home = join(all, "home");
	mkdirSync(home);
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	for (const [name, folder] of [["LOCALAPPDATA", "Local"], ["APPDATA", "Roaming"]]) {
		mkdirSync((process.env[name] = join(home, "AppData", folder)), { recursive: true });
	}
}

export function removeFolders(): void {
	rmSync(all, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
