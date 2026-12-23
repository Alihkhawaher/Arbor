/** The programs of the system that Arbor opens: the browser, what shows a file, and the windows to choose files in. */

import { execFile, spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { extname, isAbsolute } from "node:path";

const system = process.platform;

/** Starts it on its own. Fails when it isn't there or ends at once with an error. */
function start(program: string, args: string[]): Promise<void> {
	return new Promise((done, fail) => {
		const child = spawn(program, args, { detached: true, stdio: "ignore", windowsHide: false });
		child.on("error", () => fail(new Error(`${program} could not be started.`)));
		child.on("exit", (code) => (code ? fail(new Error(`${program} ended with ${code}.`)) : done()));
		child.on("spawn", () => setTimeout(done, 1000).unref());
		child.unref();
	});
}

export async function openLink(url: string): Promise<void> {
	const { protocol, href } = new URL(url);
	if (protocol !== "http:" && protocol !== "https:") throw new Error("Only addresses with http or https are opened.");
	if (system === "win32") await start("rundll32.exe", ["url.dll,FileProtocolHandler", href]);
	else await start(system === "darwin" ? "open" : "xdg-open", [href]);
}

/** Only shown by their program, never run by it. */
const SHOWN = new Set([
	".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".avif", ".pdf", ".mp3", ".wav", ".ogg", ".opus", ".flac", ".m4a", ".mp4", ".webm", ".mov", ".mkv",
	".docx", ".xlsx", ".pptx", ".odt", ".ods", ".odp",
]);

/** The path of a file on this computer. One of another computer would send the user's sign-in there on Windows. */
export async function ownFile(path: string): Promise<string> {
	if (!isAbsolute(path) || /^[\\/]{2}/.test(path)) throw new Error("Only files of this computer are opened, by their whole path.");
	const found = await stat(path).catch(() => null);
	if (!found?.isFile()) throw new Error(`There is no file ${path}.`);
	return path;
}

/** With the program for its kind, or in a text editor: a link in a chat must not start a script. */
export async function openFile(path: string): Promise<void> {
	const file = await ownFile(path);
	const shown = SHOWN.has(extname(file).toLowerCase());
	if (system === "win32") await (shown ? start("rundll32.exe", ["url.dll,FileProtocolHandler", file]) : start("notepad.exe", [file]));
	else if (system === "darwin") await start("open", shown ? [file] : ["-t", file]);
	else if (/\.(desktop|appimage|jar|exe|msi|run)$/i.test(file)) throw new Error("This is a program: Arbor doesn't open it.");
	else await start("xdg-open", [file]);
}

const PICKERS: Partial<Record<NodeJS.Platform, (folder: boolean) => [program: string, args: string[]]>> = {
	win32: (folder) => ["powershell.exe", ["-NoProfile", "-STA", "-Command", [
		"[Console]::OutputEncoding = [Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms",
		"$over = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }",
		folder ? "$box = New-Object System.Windows.Forms.FolderBrowserDialog" : "$box = New-Object System.Windows.Forms.OpenFileDialog -Property @{ Multiselect = $true }",
		`if ($box.ShowDialog($over) -eq 'OK') { ${folder ? "$box.SelectedPath" : "$box.FileNames"} }`,
	].join("; ")]],
	darwin: (folder) => ["osascript", ["-e", folder ? "POSIX path of (choose folder)"
		: 'set all to ""\nrepeat with one in (choose file with multiple selections allowed)\nset all to all & POSIX path of one & linefeed\nend repeat\nall']],
	linux: (folder) => ["zenity", ["--file-selection", ...(folder ? ["--directory"] : ["--multiple", "--separator=\n"])]],
};

/** Paths the user chose in a window of the system; none when it was closed. */
export function pick(folder: boolean): Promise<string[]> {
	const picker = PICKERS[system]?.(folder);
	if (!picker) throw new Error("This system has no window to choose files in: type the path.");
	return new Promise((done, fail) =>
		execFile(picker[0], picker[1], { windowsHide: true }, (error, out) => {
			if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") fail(new Error(`There is no window to choose files in (${picker[0]} is missing): type the path.`));
			else done(out.split(/\r?\n/).filter(Boolean));
		}));
}
