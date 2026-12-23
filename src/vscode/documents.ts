/** Where the old Arbor looked for its folder `Cline`, with what the user had for every project. */

import { execFile } from "node:child_process";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
/** As bytes: the text of a console may be in any code page. */
const ASK = "[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Environment]::GetFolderPath('MyDocuments')))";

/** In its order; some may be the same, and most aren't there. What is given here is for tests. */
export async function documentFolders(
	home = homedir(), real = userInfo().homedir, env: NodeJS.ProcessEnv = process.env, ask = askSystem,
): Promise<string[]> {
	const folders = [home, join(home, "Documents")];
	// The home was put elsewhere on purpose, as a try-out does. All the others would still be the real ones.
	if (home !== real) return folders;
	for (const drive of [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial]) {
		if (drive) folders.push(join(drive, "Documents"));
	}
	// Its page made the files there. Where that can't be told, the usual places have to do.
	const own = await ask().catch(() => "");
	return own ? [...folders, own] : folders;
}

/** They may have been put elsewhere: the system knows. */
async function askSystem(): Promise<string> {
	if (process.platform === "win32") {
		const shell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
		const how = ["-NoProfile", "-NonInteractive", "-Command", ASK];
		const { stdout } = await run(shell, how, { timeout: 30_000, windowsHide: true });
		return Buffer.from(stdout.trim(), "base64").toString();
	}
	if (process.platform !== "linux") return "";
	return (await run("xdg-user-dir", ["DOCUMENTS"], { timeout: 30_000 })).stdout.trim();
}
