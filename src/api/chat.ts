/**
 * What a chat is made of, and how it changes while it runs.
 *
 * A chat is a list of items, each with a number that grows and is never used again. The engine numbers every change of a chat
 * (`rev`, one more each time), so whoever follows it sees when one is missing. There is one way to catch up, for a page that
 * missed something, was hidden or lost its connection: throw the chat away and `Backend.open` it again, which gives its end
 * only. A streamed piece is a change of some 100 bytes and touches one item, however long the chat is.
 */

import type { Live } from "./models";
import type { Private } from "./privacy";
import type { Place } from "./program";
import type { Origin, SessionInfo } from "./session";
import type { SecretUse } from "./vault";
import type { ToolKind } from "./tools";

type ItemBase = { id: number; at: number };
/** The user's message, or one from elsewhere: the page draws the two apart by `from`. */
export type MessageItem = ItemBase & { type: "message"; from: Origin; text: string; files: string[] };
/** The model's words, in Markdown. */
export type TextItem = ItemBase & { type: "text"; text: string };
/** `took`: how long the model thought, in ms; null while it does. */
export type ThinkingItem = ItemBase & { type: "thinking"; text: string; took: number | null };
/** The older part of the chat was replaced by a summary for the model: tokens before and after. The items stay. `way`: it was taken out, and `summary` is Arbor's note. */
export type CompactedItem = ItemBase & { type: "compacted"; before: number; after: number; summary: string; way?: "slide" };
/**
 * What the user should know: another try, a model changed, the turn stopped or failed. `undo`: it tells of a restore, or of one taken back,
 * and `undoRestore` can take that back while the session rests, also after new messages; false once there was another one. `provider`: the turn failed because of this one's server or settings; it may be
 * deleted by now. `session`: it tells of that one, and leads there.
 */
export type NoteItem = ItemBase & { type: "note"; level: "info" | "error"; text: string; undo?: boolean; provider?: string; session?: string;
	/** The call it tells of, in the chat of `session`, else in this one; and the change's id in the history. Missing: it tells of several, or of none. */
	item?: number; change?: string;
};
/** One call of a tool, from its first letter to its result. */
export type ToolItem = ItemBase & {
	type: "tool"; tool: string; kind: ToolKind; state: ToolState;
	title: string; // One line, e.g. "Edit src/main.ts" or "npm test". While it is being written: the tool's name.
	detail: string; detailKind: DetailKind; // What the row opens to, and what the user says yes to.
	written: number; // How many characters of the call the model has written so far.
	ask: Ask | null;
	output: string; // While it runs, what it says on the way (its end, see `OUTPUT_KEPT`); then its result.
	files: string[]; // Pictures, sound, video or pages it made or read, to show in the row.
	show?: Show;
	session: string | null; // The session it started or wrote to: the row leads there.
	took: number | null; // How long it ran, without the wait for the user, in ms.
	cut: boolean; // `detail` or `output` is longer than what is here: `Backend.item` has all of it.
	/**
	 * Where it sends something, as Arbor sees it before it runs: a part of a command may not have got that far. It is there from when the call
	 * begins to run. Missing: Arbor saw nothing leave, which doesn't mean that nothing did.
	 */
	to?: string[];
	left?: true; // A command that still ran when its call ended. What runs now: `SessionInfo.jobs`.
	/** Of a "refused" one. "guard": Arbor itself, without a question. "nobody": there was nobody to ask, as with `arbor -p`. */
	refusedBy?: "user" | "plan" | "hook" | "guard" | "nobody";
};
/** The agent shows something to the user: the row's files, large, under this caption. `url`: they are the picture of this page or HTML file, which a press opens. */
export interface Show { caption: string; url?: string }
export type Item = MessageItem | TextItem | ThinkingItem | CompactedItem | NoteItem | ToolItem;

/** "writing": the model still writes the call. "waits": see `ask`. "refused": see `refusedBy`; nothing of it ran. */
export type ToolState = "writing" | "waits" | "running" | "done" | "failed" | "refused" | "stopped";
/** "diff": in unified form. */
export type DetailKind = "text" | "command" | "diff";

/** What a call waits for. It is answered with `Backend.answer`. */
export type Ask =
	/** `why`: the reasons (`Need.why`). `again`: what "Don't ask again" is for; null: there is no such button. `inPerson`: as in `Need`. */
	| { type: "approval"; why: string[]; again: string | null; inPerson?: true
		warns?: true // One of the reasons is `Need.always` or `final`: a plain Enter is no yes to it, on a page and in the terminal.
		commands?: true } // "Don't ask again" is here for any command of the session (`SessionInfo.commands`): what that means has to stand there.
	/** The user can always type an answer, also where there are options. `models`: one of the user's models is meant, the options are "provider/model": the screen shows its list of them.
	 * `found`: private things that would become public. Each can be opened, and called fine by itself (`Privacy.fine`). */
	| { type: "question"; question: string; options: string[]; models?: true; found?: Private[] }
	/** A password box. What is typed goes to the vault under this name: no chat, model or tool ever has it. */
	| { type: "secret"; name: string; why: string }
	/**
	 * The vault's own question before one use of an entry (`Secrets.take`). Only the user's answer to this very one is a yes: Bypass, a
	 * setting, a hook and a lasting yes don't reach it. It stands only here, never on the disk: `Host.items` hasn't got it.
	 */
	| ({ type: "use" } & SecretUse);

export type Answer =
	/** `words` of a no go to the model as the reason. `nobody`: the no isn't the user's, as nobody could be asked. */
	| { type: "approval"; yes: boolean; again: boolean; words: string; nobody?: true }
	| { type: "question"; text: string }
	| { type: "secret"; value: string | null } // Null: the user won't give it.
	| { type: "use"; yes: boolean }; // For this one time.

type Fields<T> = T extends Item ? Partial<Omit<T, "id" | "type">> : never;
export type Change =
	| { type: "add"; item: Item }
	/** More at the end of an item's text or output. The engine gathers pieces for some 30 ms, so a quick model sends no flood. */
	| { type: "more"; id: number; text: string }
	| { type: "set"; id: number; fields: Fields<Item> }
	| { type: "cut"; from: number }; // The item with this number and all after it are gone: the chat was taken back to before it.

/** What the program tells its pages. Only "chat" is counted; a missed one of the others is made good by the next, or by asking again. */
export type Event =
	| { type: "chat"; session: string; rev: number; change: Change } // Goes only to the pages that have this session open.
	/** How the request to the model goes, at most five times a second; null when it is over. */
	| { type: "live"; session: string; live: Live | null }
	| { type: "session"; info: SessionInfo } // A session is new, or something of it changed: its state, name, model, numbers.
	| { type: "sessionGone"; session: string }
	/** Ask again for what you show of it. */
	| { type: "changed"; what: "projects" | "settings" | "providers" | "mcp" | "vault" | "connectors" | "memory" | "browser" | "schedules" | "history" | "notices" | "brought" }
	| { type: "front"; place: Place | null } // VS Code's side bar only: what the tab in front shows now, null when it is none of Arbor's. First: `Begun.front`.
	/** One line that comes up in a corner and goes by itself, and never takes the keyboard. What it says stands in the session's chat, too. */
	| { type: "notice"; session: string; text: string; item?: number; change?: string } // The last two as in `NoteItem`.
	| { type: "frame"; page: string }; // `Browser.frame` has a newer picture of this page.

/** What a page holds of a chat: its end, and what it has fetched before that. */
export interface Chat {
	session: string; rev: number; items: Item[];
	more: boolean; // There are older ones: `Backend.older`.
}

/** A row of a tool holds at least this much of the end of its output while it runs, and at most twice as much. */
export const OUTPUT_KEPT = 20_000;

/** Where an item is in the list, by its number; -1 when it isn't there. It begins at the end, where it nearly always is. */
export function findItem(items: readonly Item[], id: number): number {
	let low = 0;
	let high = items.length - 1;
	for (let at = high; low <= high; at = (low + high) >> 1) {
		const found = items[at].id;
		if (found === id) return at;
		if (found < id) low = at + 1;
		else high = at - 1;
	}
	return -1;
}

/**
 * Brings a chat up to date, in place: the list stays the same one, a changed item is a new object. False when a change before
 * this one is missing: open the chat again. A change that is in the chat already is passed over.
 */
export function applyChange(chat: Chat, rev: number, change: Change): boolean {
	if (rev <= chat.rev) return true;
	if (rev !== chat.rev + 1) return false;
	chat.rev = rev;
	const { items } = chat;
	if (change.type === "add") {
		items.push(change.item);
		return true;
	}
	if (change.type === "cut") {
		const from = items.findIndex((item) => item.id >= change.from);
		if (from >= 0) items.length = from;
		return true;
	}
	const at = findItem(items, change.id);
	// Not there: an older item that this chat hasn't fetched.
	const item = items[at];
	if (!item) return true;
	if (change.type === "set") {
		items[at] = { ...item, ...change.fields } as Item;
	} else if (item.type === "tool") {
		const output = item.output + change.text;
		const long = output.length > 2 * OUTPUT_KEPT;
		items[at] = { ...item, output: long ? output.slice(-OUTPUT_KEPT) : output, cut: item.cut || long };
	} else if ("text" in item) {
		items[at] = { ...item, text: item.text + change.text };
	}
	return true;
}
