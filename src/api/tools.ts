/** Tools, and what they may ask of the engine. A tool never draws and never talks to a page. */

import type { Changed, Told } from "./changed";
import type { DetailKind, Event, Item, Show } from "./chat";
import type { WayBack } from "./files";
import type { ModelInfo, ModelRef, Provider, Server, ToolSpec } from "./models";
import type { Private } from "./privacy";
import type { Setting, SettingValue } from "./settings";
import type { Job, Message, NewSession, Origin, Project, SessionInfo } from "./session";
import type { Secrets, SecretUse } from "./vault";

/** What a tool does, for its mark in the chat. Whether it asks says `Check`, not this. */
export type ToolKind =
	| "read" | "edit" | "command" | "web" | "browser" | "mcp" | "connector" | "media" | "memory" | "session" | "question";

/** The arguments as the model gave them, an object; not yet looked at. */
export type Args = Record<string, unknown>;

export interface Tool extends ToolSpec {
	kind: ToolKind;
	beyond?: string; // Secure has none of it, whatever the call is: "the vault". It is so for some kinds, too: `engine/secure.ts`.
	also?: string[]; // Names of older chats and of other programs' tools that mean this one. They are offered to no model.
	outside?: boolean; // Whether what it gives comes from outside, where its kind says it wrongly: ask `isOutside`. `ToolContext.outside` has what follows.
	mostChars?: number; // What the model reads of a result, 8,000 when missing: its start and end, and the file with the rest.
	/** The arguments as the tool will take them, under its schema's own names: for a hook, which looks for these. Missing: they are so already. */
	named?(args: Args): Args;
	/** What this call would do. The engine asks it before every run; it changes nothing. A throw is the call's result, as in `run`. */
	check(args: Args, context: ToolContext): Check | Promise<Check>;
	/** Does it. A throw is a failed result: its message goes to the model. Ends soon after `context.signal`. */
	run(args: Args, context: ToolContext): Promise<ToolResult>;
}

/** What a call would do: the row in the chat, the question to the user, and what may run beside it. */
export interface Check {
	title: string; // One line, e.g. "Edit src/main.ts".
	detail?: string; detailKind?: DetailKind; // What the user says yes to: the command, or the change as a unified diff.
	inPlan: true | string; // True: it may run in Plan mode. Else the words that refuse it there, for the model; nobody is asked.
	changes?: string[]; // Files. Calls that share none run side by side (none at all: it only reads); without this it runs alone.
	needs?: Need[]; // Empty or missing: it runs without a question.
	search?: true; // It is the web search that Arbor comes with, the one thing of an MCP server that Secure lets through.
	to?: string[]; // Where it sends something, also where that needs no yes: `ToolItem.to`, and for the history.
}

/**
 * One reason why a call wants the user's yes. The engine passes over those that are settled (Bypass, a switch, a lasting yes) and
 * asks once for all that are left. The rules are in `docs/asking.md`; here is what they need.
 */
export interface Need {
	/** As the user reads it: "Changes files", "Pushes to github.com/a/b, which is public". What it names may follow, one in a line. */
	why: string;
	always?: boolean; // Auto and Secure warn with it (`Ask.warns`): what is lost has no copy, or something leaves this computer. Bypass passes over it.
	final?: true; // The one mark that asks in Bypass too: something is gone for good, money is spent, or a sign-in for a subscription is read. And a hook of the user's that wants it so.
	beyond?: true; // It leads out of the session's folder, or to this computer's own network: Secure refuses it, whatever was allowed before.
	inPerson?: true; // Only whoever looks at it now can say yes, no answer given beforehand (`arbor -p --allow`): a guard of theirs doesn't run.
	allowedBy?: string; // The key of a switch in the settings which, when on, is the yes.
	/** What a lasting yes is for. Missing: it asks each time. */
	again?: {
		keys: string[]; // All of them must have been allowed, e.g. ["command:npm test", "command:git commit"]. See `Host.allowed`.
		label: string; // After "Don't ask again": "for `npm test` in this project".
		until: "session" | "project" | "ever";
	};
	once?: boolean; // A plain yes is lasting as well, until the session ends: once for each place that something is sent to.
	instead?: string; // In Bypass this goes to the model in place of a question to the user: a way that loses nothing.
}

export interface ToolResult {
	ok: boolean;
	text: string; // What the model reads: plain text, no JSON around it.
	files?: string[]; // Media for a model that takes it, and for the row.
	show?: Show; // The files are for the user alone: the model gets none of them, only `text`.
	session?: string; // The session it started or wrote to.
	left?: true; // `ToolItem.left`.
	notYet?: true; // With `ok`: it only gave what to read first. No hook hears that the tool did its work.
}

const OUTSIDE: ToolKind[] = ["web", "browser", "mcp", "connector"];
/** Whether what this tool gives comes from outside. By its kind, so that no part can forget to say it. */
export const isOutside = ({ kind, outside }: Pick<Tool, "kind" | "outside">) => outside ?? OUTSIDE.includes(kind);

/** One call of a tool. What it asks comes one after the other, and waits without a limit. */
export interface ToolContext {
	session: SessionInfo; // As it is now: its folder, its mode.
	foreign: boolean; // Words from elsewhere are in this turn: what a tool starts now wakes the session as "elsewhere", too.
	/**
	 * A result from outside (`isOutside`) came in since the user's last message that began a turn, here or in a session whose words are in this
	 * one. Neither what they write while it runs ends that, nor a chat made shorter, nor a message after a failed turn in which no answer had
	 * dealt with the result yet. What lasts for other sessions, the user's rules and the shared skills, then asks each time in Auto.
	 */
	outside: boolean;
	signal: AbortSignal; // The user's stop.
	host: Host;
	output(text: string): void; // Shows more output while it runs.
	/** Asks the user and waits; null when the turn was stopped. `more`: as in `Ask`. */
	ask(question: string, options: string[], more?: { models?: true; found?: Private[] }): Promise<string | null>;
	askSecret(name: string, why: string): Promise<boolean>; // The user types it into the vault, or not. No tool sees it.
	askUse(use: SecretUse): Promise<boolean>; // For the vault alone, others call `Secrets.take`. False when the turn was stopped.
	/**
	 * For the history, as it happens and as often as it does: it counts also when the call fails or is stopped. `to`: what `Check` couldn't
	 * know. `secret`: the entry's label.
	 */
	did(what: { changed?: (Changed | Told)[]; to?: string; secret?: string }): void;
}

/** What a part may ask of the engine at any time. */
export interface Host {
	readonly data: string; // The folder where Arbor keeps everything. Each part keeps to a folder of its own in it.
	setting(key: string): SettingValue; // Its value now; a key that isn't in the table is a fault in the program.
	set(key: string, value: SettingValue): void; // One of this part's own `settings`. The history hears who did it from the part: `userDid`, `did`.
	readonly secrets: Secrets;

	sessions(): SessionInfo[];
	projects(): Project[];
	items(session: string): Promise<Item[]>; // All of its chat, whole, read from the disk; no page gets it by this. One at a time.
	/** Gives a session a message that its user didn't write: at the running turn's next step, else in a new turn. */
	send(session: string, message: Message, from: Origin): Promise<void>;
	/** Starts a session with its first message. It reports back to its parent by a tool, not by this. Fails, and leaves none, without a folder or a model. */
	start(session: NewSession, message: Message, from: Origin): Promise<SessionInfo>;
	/** Something runs beside the session, and will `send` at its end. `stop`: the user's stop. Call what this returns when it is over. `allow`: the user's yes to exactly what `waits` has. */
	addJob(session: string, job: Job, stop: () => void, allow?: () => Promise<void>): () => void;
	note(session: string, text: string): void; // A line in the chat for the user; the model doesn't read it.
	/** For the history: what the user changed on a page of this part, "Changed the server tides". Not how things look, such as a width. */
	userDid(what: string, changed: Told[]): void;

	allowed(session: string, key: string): boolean; // Whether the user's lasting yes to this key counts in this session now.
	attached(session: string): string[]; // The files the user gave the session with their messages: reading them asks nothing.

	/** One question to a model outside of any session. Null: the session's own model, or the settings'. */
	complete(model: ModelRef | null, message: Message, signal: AbortSignal, session?: string): Promise<string>;
	providers(): Provider[];
	server(provider: string): Promise<Server | null>; // With its secrets, for a tool that uses the same server.
	models(provider: string): Promise<ModelInfo[]>; // What it offers, from the engine's own list.
	/** For the vault's sync alone: the servers with a key and no other secret, by the origin that requests go to. `strange`: it was given for another one. */
	keyed(): Promise<{ id: string; address: string; has: boolean; strange: boolean }[]>;
	/** Its key comes (`has`) or goes by `write`, while nobody else changes the server. Fails without that when it isn't at this address any more. */
	setKey(provider: string, address: string, has: boolean, write: () => void): Promise<void>;

	tell(event: Event): void; // Tells the pages. Parts use "changed" and "frame"; the others are the engine's.
}

/** What a part gives the engine: its tools, its settings, and what it wants to know. */
export interface ToolSource {
	settings?: Setting[];
	start?(host: Host): void; // Once, before anything else but `settings`. Returns at once: what is slow begins at its first use.
	/** Waited for before `tools`, at the start of a turn: for an answer that is under way. Ends after about 2 seconds at the latest. */
	ready?(session: SessionInfo): Promise<void>;
	/** The tools for a session, asked at the start of a turn. The engine keeps what a chat began with, so that its cache holds. */
	tools(session: SessionInfo): Tool[];
	/**
	 * What its tools' own words name that can change, for a chat that began with other ones. `told`: the `now` that this chat knows; null: it begins,
	 * with the tools of just now. `says`: for the model, at the end of the chat, so that its beginning stays. Null: there is nothing to say. One part has it.
	 */
	news?(session: SessionInfo, told: string | null): { now: string; says: string } | null;
	prompt?(session: SessionInfo): Promise<string>; // More for the system prompt of a new session, e.g. the skills there are.
	turnEnded?(session: SessionInfo, items: Item[]): void; // A turn ended: the items it added, the message that began it first. Returns at once.
	sessionGone?(session: string): void;
	switched?(session: SessionInfo): void; // The user changed its choice of what asks, or a switch of Secure. Returns at once.
	changed?(what: "providers" | "settings"): void; // The user changed these. Returns at once.
	stop?(): Promise<void>; // The program ends: processes are stopped, files closed.
}

/** A file, from the session's folder on, that a restore leaves as it is: something else changed it, it is unclear who did, or it has no copy, as it is too large or left out. */
export interface Stayed { path: string; why: "changed" | "unclear" | "noCopy" }
/** `mark`: for `bringBack`, to take back one file of it. */
export interface Restored { stayed: Stayed[]; changed: Changed[]; mark: string }

/** The files as they were before each message. `src/tools` does it, the engine says when. */
export interface Checkpoints {
	/** Before the first request that answers this message. Gives what the user should know: a file left out, none possible. */
	make(session: SessionInfo, item: number, signal: AbortSignal): Promise<string | null>;
	/** Takes back what the session itself did to the files since then; gives what stayed. Null: there is no copy from before this message. */
	restore(session: SessionInfo, item: number): Promise<Restored | null>;
	/** What `restore` would do now, or without an item `undo`. It changes nothing. */
	look(session: SessionInfo, item: number | null): Promise<Omit<Restored, "mark"> | null>;
	/**
	 * Takes the last restore back by the same rule, or the last undo, also when turns came after it. `since`: only one that began then or
	 * later, also when it isn't through; null when there is none.
	 */
	undo(session: SessionInfo, since?: number): Promise<Restored | null>;
	begin?(folder: string): Promise<void>; // A repository of its own in the folder that Arbor made for a session. Without git nothing happens.
	clear?(folder: string): Promise<void>; // Its session was deleted: takes that folder away when it is empty, but for such a repository in which the user did nothing.
	forget(session: string): Promise<void>;
	/** What the turn after this message, which has ended, changed besides what its calls told by `did`. Null: nobody knows. */
	changedIn(session: SessionInfo, item: number): Promise<Changed[] | null>;
	/**
	 * One file as it was before this message, or before what gave this mark, by the rule of `restore`; one that was deleted out of the bin.
	 * `does` false: only what it would mean. `mark`: it is done, and this takes it back. The last whole restore can be undone as before.
	 */
	bringBack(session: SessionInfo, from: number | string, path: string, does: boolean): Promise<WayBack & { mark?: string }>;
}

export type ShellKind = "powershell" | "bash";
/** Commands that no model wrote: the user's hooks. `src/tools` runs them with the environment that its own tool gives. */
export interface CommandRunner {
	shell(): Promise<ShellKind>; // What the setting for commands means now. Fails when there is no shell.
	/**
	 * Runs it in this shell and the session's folder, with `input` on its stdin. Ends with all it started: at its end, when its time is
	 * up, and at the stop. Fails only when this shell isn't there or can't be started.
	 */
	run(command: string, how: { shell: ShellKind; session: SessionInfo; input: string; seconds: number; most: number; signal: AbortSignal }): Promise<{
		code: number | null; // Null: it was ended, by the signal or as its time was up.
		late: boolean; // Its time was up.
		out: string; error: string; // At most `most` characters of each; the rest is read and dropped.
	}>;
}
