/** Arbor's Windows app, installed beside this Arbor. */

import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { isAbsolute, join } from "node:path";

const OLDEST = "0.1.26"; // An older one doesn't know its arguments and would open its window. So nobody starts it to find out.
const ENTRY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Arbor.Desktop";
const cwd = join(process.env.SystemRoot || "C:\\Windows", "System32");
const installed = () => new Promise<string>((done) =>
	void execFile(join(cwd, "reg.exe"), ["query", ENTRY, "/v", "DisplayVersion"], { cwd, windowsHide: true, timeout: 10_000 }, (_, out) => done(String(out))));

/**
 * Where its program is, or in a sentence why it can't be used; looked for anew each time. Start it in `cwd`: its own folder would hold up its
 * update, a project's could lend it a DLL. The arguments are for tests alone, and no setting names another program: it gets secrets.
 */
export async function windowsApp(folder = process.platform === "win32" ? process.env.LOCALAPPDATA ?? "" : null, entry = installed): Promise<{ file: string; cwd: string } | string> {
	const file = join(folder ?? "", "Programs", "Arbor", "arbor.exe");
	if (!isAbsolute(file) || !statSync(file, { throwIfNoEntry: false })?.isFile())
		return `This needs Arbor's Windows app, which ${folder === null ? "there is only on Windows" : "isn't installed"}.`;
	const [, version = ""] = /\sREG_SZ\s+(\d+(?:\.\d+)+)/.exec(await entry()) ?? [];
	return version && version.localeCompare(OLDEST, "en", { numeric: true }) >= 0 ? { file, cwd } : `This needs Arbor's Windows app ${OLDEST} or later${version && `, and ${version} is installed`}. Update it first.`;
}
