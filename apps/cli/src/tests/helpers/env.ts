import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Trusts the folders the suites launch the CLI in (this checkout and `/tmp`)
 * so the workspace trust prompt stays out of tests that run in a terminal.
 */
export function trustTestWorkspaces(dataDir: string): void {
	const checkoutRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], {
		encoding: "utf8",
	}).trim();
	const settingsDir = path.join(dataDir, "settings");
	mkdirSync(settingsDir, { recursive: true });
	writeFileSync(
		path.join(settingsDir, "trusted-workspaces.json"),
		JSON.stringify({ trustedWorkspaces: [checkoutRoot, "/tmp"] }),
	);
}
