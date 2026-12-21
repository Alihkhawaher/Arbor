// Fork: opening a file from the chat at the line it names.
import * as vscode from "vscode"
import { arePathsEqual } from "@/utils/path"

/** Puts the cursor on a line (one-based) of the file that has just been opened. */
export function goToLine(filePath: string, line: number): void {
	const editor = vscode.window.activeTextEditor
	if (!editor || !arePathsEqual(editor.document.uri.fsPath, filePath)) {
		return
	}
	const at = new vscode.Position(Math.min(line, editor.document.lineCount) - 1, 0)
	editor.selection = new vscode.Selection(at, at)
	editor.revealRange(new vscode.Range(at, at), vscode.TextEditorRevealType.InCenterIfOutsideViewport)
}
