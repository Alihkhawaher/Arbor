/**
 * Sessions and projects. Everything here that goes to a page is plain JSON: no dates, no bytes, no `undefined` in lists. Times
 * are milliseconds since 1970, paths absolute, sizes of text characters, counts of a model tokens.
 */

import type { Ask } from "./chat";
import type { ModelRef, Thinking, Usage } from "./models";

/** The engine works it out. "waitsForOthers": it rests, and a sub session, a command left running or a timer will wake it. */
export type State = "idle" | "working" | "waitsForYou" | "waitsForOthers" | "failed";
/** In Plan nothing is changed, whatever is allowed. */
export type Mode = "plan" | "act";
/**
 * Whether tools ask first. Only the user changes it, on the page: no tool, setting, file or link can. Bypass stays over a
 * restart, sealed, for the sessions that the user themself put into it. What still asks in Bypass: `Need.final`. Secure asks as Auto does, stays over
 * a restart, and refuses what leads out of the session's folder: `Need.beyond`, and all that `engine/secure.ts` names.
 */
export type Asking = "auto" | "bypass" | "secure";

const ORDER: Asking[] = ["secure", "auto", "bypass"];
/** Whether a session with the first may start one with the second, or write to it: one that may do as much or less, never more. The one that started it always hears from it. */
export const covers = (own: Asking, other: Asking): boolean => ORDER.indexOf(own) >= ORDER.indexOf(other);

/** Who a message, or a session, is from. The engine knows it; it is never read from a text. */
export type Origin =
	| { by: "user" }
	/** Another session: what it wrote, its report at its end, or the task it gave when it started this one. */
	| { by: "session"; session: string }
	| { by: "itself" } // The session's own timer, or a command it left running.
	/** `Schedule`: the user's own words, so what they allowed for good counts, but nobody looks on. It begins a session. */
	| { by: "schedule"; id: string; name: string }
	| { by: "elsewhere"; name: string }; // Outside: its turn asks as if the user had never said "Don't ask again".

/** What the user can change of a session at any time, also while it works: it counts from the next request or call on. */
export interface SessionChange {
	title?: string; project?: string | null;
	/** The session's own, all seven: changing one changes no other session and no default. */
	model?: ModelRef; thinking?: Thinking; mode?: Mode; asking?: Asking; limit?: number | null; stays?: number | null; whenFull?: SessionInfo["whenFull"];
	web?: boolean; browser?: boolean; // The two switches of Secure: "Web search" and "Browser".
	/** Takes back `SessionInfo.commands`. To give it there is only the user's answer to a question. */
	commands?: false;
}

/** The engine fills in what is missing: the parent's, then the project's, then the settings'. */
export interface NewSession extends Omit<SessionChange, "commands"> {
	/** Without one, a project and a parent it gets a folder of its own in the user's folder for new sessions (`OWN.folder`), named after `first`, the first message. */
	folder?: string; first?: string; parent?: string;
	/**
	 * Counts only from the page, and from a schedule that has it from there. A session that another starts has its parent's, or a lower one that is
	 * asked for (`covers`); a higher one fails.
	 */
	asking?: Asking;
}

export interface SessionInfo {
	id: string; title: string; folder: string; project: string | null; state: State;
	origin: Origin; // Who started it.
	parent: string | null; // The session it is a sub session of.
	model: ModelRef | null; // Null: none is set up yet.
	thinking: Thinking; mode: Mode; asking: Asking;
	/**
	 * The user's Bypass from before a start isn't read yet, or the vault couldn't be opened for it. `asking` is "auto" as long: that is not the
	 * user's choice, so nobody shows it as one. A call that would ask waits for the reading.
	 */
	keptBypass?: "reading" | "failed";
	web: boolean; browser: boolean; // In Secure: whether it may use the search that Arbor comes with, and open pages of the internet. Elsewhere they say nothing.
	limit: number | null; // Its own, in tokens, for when the older part is put away; null: the settings' share. What counts: `ContextUse.compactAt`.
	stays: number | null; // Its own, in tokens: how much of the chat's end stays word for word then; null: the settings' (`OWN.stays`). What counts: `ContextUse.stays`.
	whenFull: "summary" | "slide"; // How that part is put away: the model writes a summary of it, or it is taken out and can be looked up.
	/**
	 * The user said "Don't ask again" for any command here, until this Arbor ends; false in another window, and in a session that this one
	 * starts. What is `Need.always` asks all the same, and so does a turn with words from elsewhere.
	 */
	commands: boolean;
	created: number; updated: number; // The second: its last message.
	usage: Usage | null; // Of its last request to a model.
	now: Now | null; // Null while it rests, or when another window has it.
	turn?: number; // How long its last turn took, in ms, without the time in which it waited for the user. Missing: not known.
	ended?: number; // When that turn was over; the two are set together.
	jobs: Job[]; // What runs beside it and wakes it at its end.
	queued: { id: string; text: string; by?: Origin["by"] }[]; // Messages that wait for the running turn's next step. `by`: whose, when not the user's.
	adviser?: true; // A stronger model that was asked for advice: it has no tools, no rules and no folder of the user's, only what was written to it.
	recorded: boolean; // It came with Arbor (`Backend.templates`): to look at, not to go on with.
}

/**
 * What a session does or wants right now, for a list of many: the question that waits longest, else the call that began first; one that is
 * over at once isn't told. How many wait or work says `state`, as nobody knows this of another window's sessions.
 */
export interface Now {
	asks: Ask["type"] | null; // Null: it works.
	title: string; // One line, 200 characters at most: the call's; of a question its words, of the vault's own the entry's label. Empty: no call runs.
	since: number; // The question's beginning, or the call's, or the turn's.
}

export interface Job {
	id: string; kind: "command" | "timer";
	title: string; // The command's line, the timer's note.
	since: number; until: number | null; // The second: when a timer goes off.
	log: string | null; // The file with a command's output.
	/** A timer whose file Arbor didn't write, or that was changed since: nothing of it runs before the user allows it. `whole`: all that it would do. */
	waits?: { why: string; whole: string };
}

/** A name and a working folder; its sessions are listed under it. An empty id: it is new. */
export type Project = { id: string; name: string; folder: string };

export interface Message {
	text: string;
	files: string[]; // Pictures, sound and video go to a model that takes them; any other file as a line with its path.
}

/** What fills a session's context, in tokens: counted by the engine, then scaled to the server's own count of the last request. */
export interface ContextUse {
	window: number; // The model's; 0 when unknown.
	compactAt: number; // Where the conversation is made shorter by itself, before the next request; 0 when unknown.
	least: number; // A limit below it counts as this one; 0: the window is too small for one of its own.
	stays: number; mostStays: number; // How much stays word for word when it is made shorter, and the most that can; 0 when unknown.
	parts: Record<"system" | "rules" | "tools" | "user" | "answers" | "results" | "media" | "summary", number>;
}

/** The sums of one model on one day ("2026-12-31", by this computer's clock). */
export type Total = { day: string; requests: number } & Pick<Usage, "model" | "prompt" | "cached" | "written" | "time" | "cost">;
