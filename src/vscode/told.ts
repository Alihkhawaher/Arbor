/** What the user hears of the move from the old Arbor: one message, with names, and a way to try again. */

import * as vscode from "vscode";
import type { Moved, Rest } from "./move";

const AGAIN = "Try Again";
const ALL = "Show All";
/** More names than these stand in the list only. */
const NAMES = 4;

export async function tell(run: () => Promise<Moved>, asked = false): Promise<void> {
	const result = await run();
	if (!asked && !result.news) return;
	const { failed, left } = result;
	const buttons = [...(failed.length || result.busy ? [AGAIN] : []), ...(failed.length || left.length ? [ALL] : [])];
	const show = failed.length ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
	const picked = await show(messageOf(result), ...buttons);
	if (picked === AGAIN) return tell(run, true);
	if (picked !== ALL) return;
	const content = listOf(result);
	await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: "markdown", content }));
}

function messageOf({ moved, failed, left, busy }: Moved): string {
	if (busy) return "Another window of Arbor is moving it right now.";
	const words = moved.length ? [`Arbor moved ${joined(moved)} over from the version before. The old files are still there.`] : [];
	if (failed.length) words.push(`Not moved yet: ${joined(short(failed))}. Arbor tries again at its next start.`);
	if (left.length) words.push(`This version has no place for: ${joined(short(left))}.`);
	return words.join(" ") || "Everything from the version before is here.";
}

function short(all: Rest[]): string[] {
	const names = all.slice(0, NAMES).map(({ what }) => what);
	return all.length > NAMES ? [...names, `${all.length - NAMES} more`] : names;
}

const joined = (all: string[]) => (all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all.join());

function listOf({ failed, left }: Moved): string {
	const part = (title: string, all: Rest[]) =>
		all.length ? `## ${title}\n\n${all.map(({ what, why }) => `- ${what}: ${why}`).join("\n")}\n` : "";
	return [
		"# From the Arbor before this one\n", part("Not moved yet; Arbor tries again at its next start", failed),
		part("Without a place in this version", left),
	].filter(Boolean).join("\n");
}
