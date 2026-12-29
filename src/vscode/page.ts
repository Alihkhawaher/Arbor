/** The one page in a webview of VS Code's, a tab or the side bar, and what VS Code does for both (`Shell`). */

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import * as vscode from "vscode";
import { type Begun, MAIL, type Place, type Program, serve, type Shell, type Spelling, type ToProgram } from "../api";
import { isStrange } from "../net";
import { GUIDE, NEWS } from "../program";
import { writeWhole } from "./moving";

export const TAB = "arbor.page";
/** Before and after of a change: a text that is not a file. */
export const BEFORE = "arbor-before";
export type Half = { session: string; path: string; side: "before" | "after" };
const MEDIA = /\.(png|jpe?g|gif|webp|avif|bmp|svg|ico|mp3|wav|ogg|opus|flac|m4a|aac|mp4|m4v|webm|mov|mkv)$/i;

/** Answers the page in a webview from its first question on. Call what it returns when the page is hidden for good or gone. */
export function answer(webview: vscode.Webview, program: Promise<Omit<Program, "shell">>, shell: Shell): () => void {
	let leave = () => {};
	const port = { send: (message: unknown) => void webview.postMessage(message), receive: async (_: ToProgram) => {} };
	webview.onDidReceiveMessage(async (message: ToProgram) => {
		try {
			const parts = await program;
			// A page's first question: it is new here, and what an earlier one had open is no longer looked at.
			if (message.of === "shell" && message.call === "begin") {
				leave();
				leave = serve({ ...parts, shell }, port);
			}
			await port.receive(message);
		} catch (error) {
			const why = error instanceof Error ? error.message : error;
			port.send({ answer: message.ask, error: `Arbor could not start: ${why}` });
		}
	});
	return () => leave();
}

/** The page. Nothing from the internet gets in, and no code but Arbor's own runs. `script` runs before the page's. */
export function html(webview: vscode.Webview, folder: vscode.Uri, script: string): string {
	const file = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(folder, "dist", name));
	const nonce = randomBytes(16).toString("base64");
	const own = webview.cspSource;
	const policy = [
		"default-src 'none'", `script-src 'nonce-${nonce}'`, `style-src ${own}`, `font-src ${own}`,
		`img-src ${own} data: blob:`, `media-src ${own} blob:`,
	].join("; ");
	return `<!DOCTYPE html>
<html lang="en">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="${file("page.css")}">
<body>
<script nonce="${nonce}">${script}</script>
<script nonce="${nonce}" src="${file("page.js")}"></script>
</body>`;
}

export const begunAt = ({ extension }: vscode.ExtensionContext, place: Place, kept: unknown): Begun =>
	({ where: "vscode", version: String(extension.packageJSON.version), place, kept, folders: openFolders() });

/** What a page asks of VS Code wherever it stands. `shown`: the session that it shows, or none. */
export function shellOf(
	webview: vscode.Webview, program: Promise<Omit<Program, "shell">>, shown: () => string | null,
): Omit<Shell, keyof Spelling | "begin" | "shows" | "keep" | "brought" | "openPlace"> {
	const pick = async (options: vscode.OpenDialogOptions) =>
		((await vscode.window.showOpenDialog(options)) ?? []).map(({ fsPath }) => fsPath);
	const strange = async (path: string, session = shown()) => isStrange(path, await program, session, openFolders());
	/** What the user pressed may lead to another computer, once they have seen to which. */
	const mayOpen = async (path: string, session?: string) => {
		if (!(await strange(path, session))) return true;
		const detail = "Windows may sign in there with your name. Open it only if you know that computer.";
		return (await vscode.window.showWarningMessage(`${path} is on another computer.`, { modal: true, detail }, "Open")) === "Open";
	};
	return {
		news: async () => NEWS, guide: async () => GUIDE,
		openFile: async (path, line) => {
			if (!(await mayOpen(path))) return;
			const what = await stat(path).catch(() => null);
			if (!what) throw new Error(`There is no ${path}.`);
			if (what.isDirectory()) return void (await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(path)));
			const at = line === null ? undefined : new vscode.Position(Math.max(0, line - 1), 0);
			const options = { viewColumn: beside(), selection: at && new vscode.Range(at, at) };
			await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(path), options);
		},
		showFile: async (path) => {
			if (await mayOpen(path)) await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(path));
		},
		openChange: async (session, name) => {
			// The page has it as it is shown: from the session's folder on.
			const { folder = "" } = (await (await program).backend.sessions()).find(({ id }) => id === session) ?? {};
			const path = resolve(folder, name);
			if (!(await mayOpen(path, session))) return;
			const side = (side: "before" | "after") =>
				vscode.Uri.file(path).with({ scheme: BEFORE, query: JSON.stringify({ session, path, side }) });
			// The file itself on the right, so that it can be edited there.
			const after = existsSync(path) ? vscode.Uri.file(path) : side("after");
			const title = `${vscode.workspace.asRelativePath(path)} (before and after)`;
			await vscode.commands.executeCommand("vscode.diff", side("before"), after, title, { viewColumn: beside() });
		},
		openLink,
		pickFolder: async () =>
			(await pick({ canSelectFolders: true, canSelectFiles: false, openLabel: "Work Here" }))[0] ?? null,
		pickFiles: () => pick({ canSelectMany: true, openLabel: "Add" }),
		fileUrl: async (path) => {
			if (!MEDIA.test(path)) throw new Error("Only pictures, sound and video are shown here.");
			// The page asks by itself for every picture that a chat names.
			if (await strange(path)) throw new Error("This file is on another computer: it is only opened by a click.");
			return String(webview.asWebviewUri(vscode.Uri.file(path)));
		},
		saveChat: async (session, as) => {
			const { name, text } = await (await program).backend.chatFile(session, as);
			const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? homedir();
			const defaultUri = vscode.Uri.file(join(folder, name));
			const to = await vscode.window.showSaveDialog({ title: "Save the Chat", defaultUri, filters: { [{ markdown: "Markdown", html: "HTML", text: "Text" }[as]]: [name.split(".").at(-1)!] } });
			if (!to) return null;
			await writeWhole(to.fsPath, text).catch((error) => {
				throw new Error(`The chat could not be saved: ${error.message}`, { cause: error });
			});
			// The page doesn't wait until it is read.
			void vscode.window.showInformationMessage(`The chat is saved in ${to.fsPath}.`, "Open").then((picked) =>
				picked && vscode.commands.executeCommand("vscode.open", to, { viewColumn: beside() }),
			);
			return null;
		},
	};
}

export async function openLink(url: string): Promise<void> {
	if (url !== MAIL && (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol))) throw new Error("Only http and https links are opened.");
	// As text: VS Code writes the signs of a `Uri` anew, which breaks the addresses of sign-ins.
	await vscode.commands.executeCommand("vscode.open", url);
}

const openFolders = () => (vscode.workspace.workspaceFolders ?? []).map(({ uri }) => uri.fsPath);

/** VS Code puts something of its own before the name. */
export const isOurs = ({ input }: vscode.Tab) => input instanceof vscode.TabInputWebview && input.viewType.endsWith(TAB);

/** Where a file opens so that it doesn't cover the chat that names it: in a group that shows no page of ours, else in a new one. */
function beside(): vscode.ViewColumn {
	return vscode.window.tabGroups.all.find(({ activeTab }) => !activeTab || !isOurs(activeTab))?.viewColumn ?? vscode.ViewColumn.Beside;
}

/**
 * A page shows the pictures of any folder a session works in or a user picks from, and VS Code asks for the folders before
 * the page is loaded. It can only show them: the page's policy lets it send nothing out.
 */
export function everywhere(): vscode.Uri[] {
	if (process.platform !== "win32") return [vscode.Uri.file("/")];
	return [..."abcdefghijklmnopqrstuvwxyz"].map((letter) => vscode.Uri.file(`${letter}:/`));
}
