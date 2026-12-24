/** What the user hears of the move from the old Arbor: one message, with names, and ways to what they can do now. */

import * as vscode from "vscode";
import type { Moved, Rest } from "./move";

const AGAIN = "Try Again";
const ALL = "Show All";
const SCHEDULES = "Schedules";
/** More names than these stand in the list only. */
const NAMES = 4;

/** `open`: shows the page Schedules. */
export async function tell(run: () => Promise<Moved>, open: () => void, asked = false): Promise<void> {
	const result = await run();
	if (!asked && !result.news) return;
	const { failed, left, schedules } = result;
	const all = [...failed, ...left, ...schedules];
	const buttons = [
		...(failed.length || result.busy ? [AGAIN] : []), ...(schedules.length ? [SCHEDULES] : []), ...(all.length ? [ALL] : []),
	];
	const serious = failed.length || all.some(({ stopped }) => stopped);
	const show = serious ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
	const picked = await show(messageOf(result), ...buttons);
	if (picked === AGAIN) return tell(run, open, true);
	if (picked === SCHEDULES) return open();
	if (picked !== ALL) return;
	const content = listOf(result);
	await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: "markdown", content }));
}

function messageOf({ moved, schedules, notes, failed, left, busy }: Moved): string {
	if (busy) return "Another window of Arbor is moving it right now.";
	const words = moved.length ? [`Arbor moved ${joined(moved)} over from the version before. The old files are still there.`] : [];
	words.push(...notes);
	if (schedules.length) {
		words.push(
			"Every schedule is switched off now, as the old Arbor may still run and would start it too: "
				+ "switch on what you want on the page Schedules.",
		);
	}
	if (failed.length) words.push(`Not moved yet: ${joined(short(failed))}. Arbor tries again at its next start.`);
	// Nobody would miss these before the day they are needed.
	const stopped = left.filter((one) => one.stopped);
	if (stopped.length) {
		words.push(`These began sessions by themselves, and can't here: ${joined(short(stopped))}.`);
	}
	for (const { what, why } of left.filter(({ atOnce }) => atOnce)) words.push(`Left behind: ${what}. ${why}`);
	const rest = left.filter(({ stopped, atOnce }) => !stopped && !atOnce);
	if (rest.length) words.push(`Left behind: ${joined(short(rest))}.`);
	return words.join(" ") || "Everything from the version before is here.";
}

function short(all: Rest[]): string[] {
	const names = all.slice(0, NAMES).map(({ what }) => what);
	return all.length > NAMES ? [...names, `${all.length - NAMES} more`] : names;
}

const joined = (all: string[]) => (all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all.join());

function listOf({ schedules, notes, failed, left }: Moved): string {
	const part = (title: string, all: Rest[]) =>
		all.length ? `## ${title}\n\n${all.map(({ what, why }) => `- ${what}: ${why}`).join("\n")}\n` : "";
	return [
		"# From the Arbor before this one\n", notes.length && `${notes.join("\n")}\n`, part("Not moved yet; Arbor tries again at its next start", failed),
		part("Schedules, all switched off now", schedules), part("Left behind", left),
	].filter(Boolean).join("\n");
}
