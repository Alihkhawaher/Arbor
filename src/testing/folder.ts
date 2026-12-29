import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Everything that one run of tests writes is in here; `setup.ts` takes it away at the end. */
const all = mkdtempSync(join(tmpdir(), "arbor-test-"));

/** A new empty folder for a test. */
export function tempFolder(): string {
	return mkdtempSync(join(all, "f"));
}

/** Puts a made-up home in place of the user's, so that no test can reach the real `~/.arbor`, or find the Windows app that is installed and start it. */
export function madeUpHome(): void {
	const home = join(all, "home");
	mkdirSync(home);
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	process.env.LOCALAPPDATA = join(home, "AppData", "Local");
	mkdirSync(process.env.LOCALAPPDATA, { recursive: true });
}

export function removeFolders(): void {
	rmSync(all, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
