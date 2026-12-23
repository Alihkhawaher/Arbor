/** Where the user's documents are: the old Arbor had rules, workflows and hooks for every project there. */

import { execFile } from "node:child_process";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
/** As bytes: the text of a console may be in any code page. */
const ASK = "[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Environment]::GetFolderPath('MyDocuments')))";

/** They may have been put elsewhere, such as into OneDrive: the system knows. */
export async function documentsFolder(): Promise<string> {
	const usual = join(homedir(), "Documents");
	// The home was put elsewhere on purpose, as a try-out does. The system would still give the real folder.
	if (homedir() !== userInfo().homedir) return usual;
	if (process.platform === "win32") {
		const shell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
		const how = ["-NoProfile", "-NonInteractive", "-Command", ASK];
		const { stdout } = await run(shell, how, { timeout: 30_000, windowsHide: true });
		return Buffer.from(stdout.trim(), "base64").toString() || usual;
	}
	if (process.platform !== "linux") return usual;
	const { stdout } = await run("xdg-user-dir", ["DOCUMENTS"], { timeout: 30_000 }).catch(() => ({ stdout: "" }));
	// It gives the home folder when there is none for documents.
	return [homedir(), ""].includes(stdout.trim()) ? usual : stdout.trim();
}
