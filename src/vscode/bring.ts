/** What the user hands to a session from the editor, the explorer, the problems and the terminal. */

import { extname } from "node:path";
import * as vscode from "vscode";
import type { Message } from "../api";

/** Fences that no text can end by its own backticks. */
function quoted(text: string, language: string): string {
	const longest = Math.max(2, ...[...text.matchAll(/`{3,}/g)].map(([ticks]) => ticks.length));
	const fence = "`".repeat(longest + 1);
	return `${fence}${language}\n${text.replace(/\r\n/g, "\n").replace(/\n$/, "")}\n${fence}`;
}

const place = (uri: vscode.Uri, { start, end }: vscode.Range) => {
	// A selection of whole lines ends at the start of the line after them.
	const last = end.character === 0 && end.line > start.line ? end.line : end.line + 1;
	return `${uri.fsPath}:${start.line + 1}${last > start.line + 1 ? `-${last}` : ""}`;
};

/** The selected text with its place; the file when nothing is selected. */
export function ofEditor({ document, selection }: vscode.TextEditor): Message {
	if (selection.isEmpty) return { text: "", files: [document.uri.fsPath] };
	const code = quoted(document.getText(selection), extname(document.fileName).slice(1));
	return { text: `${place(document.uri, selection)}\n${code}\n`, files: [] };
}

/** VS Code's own copying is the only way to a terminal's text; what the user had copied is put back. */
export async function ofTerminal(): Promise<Message> {
	const before = await vscode.env.clipboard.readText();
	await vscode.commands.executeCommand("workbench.action.terminal.copySelection");
	const text = await vscode.env.clipboard.readText();
	await vscode.env.clipboard.writeText(before);
	if (!text.trim()) throw new Error("Nothing is selected in the terminal.");
	return { text: `From the terminal:\n${quoted(text, "")}\n`, files: [] };
}

/** "Fix with Arbor" in the light bulb of a problem. */
export const fixes: vscode.CodeActionProvider = {
	provideCodeActions(document, _range, { diagnostics }) {
		if (!diagnostics.length) return [];
		const action = new vscode.CodeAction("Fix with Arbor", vscode.CodeActionKind.QuickFix);
		action.diagnostics = [...diagnostics];
		action.command = { command: "arbor.bring", title: action.title, arguments: [ofProblems(document, diagnostics)] };
		return [action];
	},
};

function ofProblems(document: vscode.TextDocument, problems: readonly vscode.Diagnostic[]): Message {
	const lines = problems.map(({ message, source, range }) => {
		const line = document.lineAt(range.start.line).text.trim();
		return `- ${place(document.uri, range)}${source ? ` (${source})` : ""}: ${message}\n  The line: ${line}`;
	});
	return { text: `Fix ${problems.length === 1 ? "this problem" : "these problems"}:\n${lines.join("\n")}\n`, files: [] };
}
