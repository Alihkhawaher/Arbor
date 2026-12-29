/** The programs of the system that Arbor opens: the browser, what shows a file, and the windows to choose files in. */

import { execFile, spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { dirname, extname, isAbsolute } from "node:path";
import { MAIL } from "../api";

const system = process.platform;

/** Starts it on its own. Fails when it isn't there or ends at once with an error. */
function start(program: string, args: string[], asIs = false): Promise<void> {
	return new Promise((done, fail) => {
		const child = spawn(program, args, { detached: true, stdio: "ignore", windowsHide: false, windowsVerbatimArguments: asIs });
		child.on("error", () => fail(new Error(`${program} could not be started.`)));
		child.on("exit", (code) => (code && !asIs ? fail(new Error(`${program} ended with ${code}.`)) : done()));
		child.on("spawn", () => setTimeout(done, 1000).unref());
		child.unref();
	});
}

export async function openLink(url: string): Promise<void> {
	const { protocol, href } = new URL(url);
	if (protocol !== "http:" && protocol !== "https:" && url !== MAIL) throw new Error("Only addresses with http or https are opened.");
	if (system === "win32") await start("rundll32.exe", ["url.dll,FileProtocolHandler", href]);
	else await start(system === "darwin" ? "open" : "xdg-open", [href]);
}

/** Only shown by their program, never run by it. */
const SHOWN = new Set([
	".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".avif", ".pdf", ".mp3", ".wav", ".ogg", ".opus", ".flac", ".m4a", ".mp4", ".webm", ".mov", ".mkv",
	".docx", ".xlsx", ".pptx", ".odt", ".ods", ".odp",
]);

/** The path of a file that is there. Whoever asks has looked at whether it is on another computer (`isStrange`): this one goes there. */
export async function wholeFile(path: string): Promise<string> {
	if (!isAbsolute(path)) throw new Error("Files are opened by their whole path.");
	const found = await stat(path).catch(() => null);
	if (!found?.isFile()) throw new Error(`There is no file ${path}.`);
	return path;
}

/** With the program for its kind, or in a text editor: a link in a chat must not start a script. A folder in the system's window for files. */
export async function openFile(path: string): Promise<void> {
	const isFolder = isAbsolute(path) && !!(await stat(path).catch(() => null))?.isDirectory();
	await start(...openerOf(isFolder ? path : await wholeFile(path), isFolder, system));
}

export function openerOf(path: string, isFolder: boolean, on: NodeJS.Platform): [program: string, args: string[]] {
	const shown = isFolder || SHOWN.has(extname(path).toLowerCase());
	if (on === "win32") return shown ? ["rundll32.exe", ["url.dll,FileProtocolHandler", path]] : ["notepad.exe", [path]];
	// A program is a folder on macOS: it is shown where it lies, and not started.
	if (on === "darwin") return ["open", isFolder ? ["-R", path] : shown ? [path] : ["-t", path]];
	if (!isFolder && /\.(desktop|appimage|jar|exe|msi|run)$/i.test(path)) throw new Error("This is a program: Arbor doesn't open it.");
	return ["xdg-open", [path]];
}

/** Chosen in the system's window for files. Windows' own says 1 also when all went well, and wants the quotes where they are here. */
export async function showFile(path: string): Promise<void> {
	if (!isAbsolute(path)) throw new Error("Files are shown by their whole path.");
	if (!(await stat(path).catch(() => null))) throw new Error(`There is no ${path}.`);
	await start(...showerOf(path, system), system === "win32");
}

export function showerOf(path: string, on: NodeJS.Platform): [program: string, args: string[]] {
	if (on === "win32") return ["explorer.exe", [`/select,"${path}"`]];
	return on === "darwin" ? ["open", ["-R", path]] : ["xdg-open", [dirname(path)]];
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
