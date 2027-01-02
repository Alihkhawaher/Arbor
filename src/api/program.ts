/**
 * All that a screen can ask or do: the same for a page in VS Code, one in a browser (both over `channel.ts`) and the command
 * line. Every method answers with plain data, or fails with an `Error` whose message is for the user, in plain words.
 */

import type { Changed } from "./changed";
import type { Answer, Chat, Event, Item } from "./chat";
import type { FileChange, Files, History } from "./files";
import type { Accounts, KnownProvider, ModelInfo, ModelMessage, Provider, Usage } from "./models";
import type { News, Notices } from "./notices";
import type { Privacy } from "./privacy";
import type { Setting, SettingValue } from "./settings";
import type { Asking, ContextUse, Message, NewSession, Origin, Project, SessionChange, SessionInfo, Total } from "./session";
import type { Stayed } from "./tools";
import type { Vault, VaultSync } from "./vault";

export interface Program {
	listen(hear: (event: Event) => void): () => void; // Until the function it returns is called.
	backend: Backend; history: History; // `src/engine`
	accounts: Accounts; // `src/models`
	shell: Shell; // `src/vscode` and `src/cli`, each its own; one for each page.
	workspace: Workspace; files: Files; privacy: Privacy; // `src/tools`
	mcp: McpServers; // `src/connect`
	vault: Vault; vaultSync: VaultSync; connectors: Connectors; media: Media; // `src/connect`
	memory: Memory; browser: Browser; schedules: Schedules; notices: Notices; // `src/extras`
}

/** What going back would do, told before anything is done. */
export interface Rewind {
	back: Changed[]; // The files that go back, and what that does to each. "gone": the session made it, and it goes away.
	stays: Stayed[];
	beyond: string[]; // What no copy takes back, each in the user's words: "Pushed to github.com/a/b", "Started the session “Tests”".
	why: string; // Not empty: no file can go back, and this says why. The chat can.
}

/** Of a chat's file. HTML is one file that loads nothing. */
export type ChatForm = "markdown" | "html" | "text";
export interface Backend {
	sessions(): Promise<SessionInfo[]>; // All of them, without reading any conversation.
	create(session: NewSession): Promise<SessionInfo>;
	change(session: string, change: SessionChange): Promise<void>;
	remove(session: string): Promise<void>; // Into Arbor's `trash`, with its sub sessions. The page asks before.

	open(session: string): Promise<Chat>; // Its last 200 items at most. From this call on its changes come as events.
	close(session: string): Promise<void>; // Once for each `open`: the page shows it no more, so its changes needn't come. Its work goes on.
	older(session: string, before: number, to?: number): Promise<{ items: Item[]; more: boolean }>; // 200 at most, the oldest first; with `to` all from that item on.
	item(session: string, item: number): Promise<Item>; // One item whole, where `ToolItem.cut` says that there is more.

	send(session: string, message: Message): Promise<void>; // Begins a turn, or waits in `SessionInfo.queued`.
	unqueue(session: string, id: string): Promise<Message | null>; // Null when it has gone in already.
	/**
	 * From Plan to Act on a finished plan: the switch is the user's yes to it, so the work begins, with this message, which may be
	 * empty. False when no plan waits: then only the mode has changed and the message stays with the page.
	 */
	carryOut(session: string, message: Message): Promise<boolean>;
	stop(session: string): Promise<void>; // At once; what is there stays, and the session can go on.
	again(session: string): Promise<void>; // Goes on with a turn that failed, from where the chat stands.
	stopJob(session: string, job: string): Promise<void>;
	allowJob(session: string, job: string, whole: string): Promise<void>; // The user's yes to what `Job.waits` showed as `whole`. Fails when it is another by now.
	answer(session: string, item: number, answer: Answer): Promise<void>; // To `ToolItem.ask`. One that comes too late fails.
	compact(session: string): Promise<void>;
	sendNow(session: string): Promise<void>; // All that waits in `queued` goes in at once: what the turn does is broken off, and the same turn goes on with them.
	rewind(session: string, item: number | null): Promise<Rewind>; // Looks what `restore` would do, or without an item `undoRestore`, and changes nothing.
	/**
	 * Only while it rests. The page offers chat and files, or only the chat. Gives the files that stayed as they are; the chat names them. `seen`: what
	 * the user said yes to; when more would stay by now, it fails and nothing has changed.
	 */
	restore(session: string, item: number, what: { files: boolean; chat: boolean }, seen?: Rewind): Promise<string[]>;
	undoRestore(session: string): Promise<string[]>; // Takes the last `restore` back, also after new messages, which leave the chat then. It can be taken back in turn.
	/**
	 * The whole chat to keep outside of Arbor, as it is now, the same in each form; `name`: for its file, one that every system takes. Without
	 * the system prompt and what the model thought, and with no secret that the chat doesn't show either.
	 */
	chatFile(session: string, as: ChatForm): Promise<{ name: string; text: string }>;
	projects(): Promise<Project[]>;
	saveProject(project: Project): Promise<Project>;
	removeProject(id: string): Promise<void>; // Its sessions stay, outside any project.

	knownProviders(here?: boolean): Promise<KnownProvider[]>; // `here`: for a form, with what was found on this computer, which takes a moment.
	providers(): Promise<Provider[]>;
	saveProvider(provider: Provider, secrets: Record<string, string>): Promise<Provider>; // Only secrets to change; empty: removed.
	removeProvider(id: string): Promise<void>;
	models(provider: string, fresh: boolean): Promise<ModelInfo[]>; // `fresh`: asks the server now.
	stats(session: string): Promise<Usage[]>; // Every request of a session, oldest first.
	context(session: string): Promise<ContextUse>;
	totals(since: number): Promise<Total[]>; // Sums over all sessions, a line for each day and model since this time.
	settings(): Promise<{ table: Setting[]; values: Record<string, SettingValue> }>; // Every part's, in the order to show them.
	/** Null: back to what it is by default. `was`: what the page began with; when it is another by now, this fails and changes nothing. */
	set(key: string, value: SettingValue | null, was?: SettingValue): Promise<void>;
	/** The lasting answers of "Don't ask again" that outlive a session, to take back. `folder` is null when it counts everywhere. */
	allowed(): Promise<{ key: string; label: string; folder: string | null }[]>;
	forbid(key: string, folder: string | null): Promise<void>;
	keepFile(name: string, base64: string): Promise<string>; // Bytes that were pasted or dropped. Gives a path for `Message.files`.
	/** Tasks that come with Arbor and fit this computer, its example too. `recorded`: there is a finished one to look at. */
	templates(): Promise<{ id: string; title: string; about: string; recorded: boolean }[]>;
	/** Its folder anew (the last one before is kept aside), its project, and a session in Auto that begins. `look`: the recorded one, no model needed. */
	useTemplate(id: string, look: boolean): Promise<SessionInfo>;
}

/** What a page shows. */
export type Place =
	/** `under`: for a new session, given to `create` with its first message. Never how it asks: no place may change that. `item`: to show first. */
	| { page: "chat"; session: string | null; under?: Pick<NewSession, "parent" | "project" | "folder">; item?: number }
	| { page: "stats"; session: string | null }
	| { page: "settings"; at: string }
	| { page: "vault"; name?: string } // This entry, or a new one of this name when there is none.
	| { page: "memory" | "connectors" | "schedules" }
	| { page: "history"; session?: string } // Of this session, or of all.
	| { page: "notices" | "news" | "guide" } // All notifications; what each version brought; how Arbor is used.
	| { page: "sessions" } // The side bar as a page: VS Code's own, or a narrow browser's.
	| { page: "files"; folder: string | null } // Null: the folder that is open.
	| { page: "privacy"; folder: string } // What is private in this project's repository.
	| { page: "browser"; id: string | null; session?: string }; // `session`: beside its chat, with its page.

/** `kept`: what the page gave to `keep` before it was loaded again. `front`: as the event of that name, for VS Code's side bar only. */
export interface Begun { where: "vscode" | "browser"; version: string; place: Place; kept: unknown; folders: string[]; front?: Place | null }
/** What VS Code may write into a page, to draw before anything has answered. What `begin`, `sessions` and `projects` give afterwards counts. */
export interface First { begun: Begun; sessions: SessionInfo[]; projects: Project[] }

/** For the message box, where the window around a page checks no spelling. */
export interface Spelling {
	misspelled(words: string[]): Promise<string[] | null>; // Those that are wrong. Null: nobody here can say, so don't ask again.
	meant(word: string): Promise<string[]>; // What may be meant by a wrong one, the likeliest first, 5 at most.
	/** At the user's click only. `lasts`: into the system's own dictionary, which other programs ask, too; else until the program ends. */
	spellsRight(word: string, lasts: boolean): Promise<void>;
}
/** A browser does it by itself. */
export const noSpelling: Spelling = { misspelled: async () => null, meant: async () => [], spellsRight: async () => {} };

/** The one address for mail that `openLink` opens. None that a model or a page names. */
export const MAIL = "mailto:info@technlov.com";

/** What is around a page: VS Code's window, or the program behind a browser. */
export interface Shell extends Spelling {
	begin(): Promise<Begun>; // A page's first question.
	shows(place: Place): Promise<void>; // The page shows this now: its tab takes the name and the mark, and comes back to it.
	keep(state: unknown): Promise<void>; // A few KB of the page's own, e.g. a message that is not sent yet.
	openPlace(place: Place): Promise<void>; // In a tab: the one that shows it already, else a new one.
	openFile(path: string, line: number | null): Promise<void>; // In VS Code's editor, else with the system's program.
	/** Chosen in the system's own explorer. On another computer, here and with `openFile`: VS Code asks first, a browser refuses. */
	showFile(path: string): Promise<void>;
	openChange(session: string, path: string): Promise<void>; // Before and after, side by side.
	openLink(url: string): Promise<void>; // http and https only, and `MAIL`.
	pickFolder(): Promise<string | null>;
	pickFiles(): Promise<string[]>;
	brought(): Promise<Message | null>; // For the message box: what the user sent here from the editor, once. "changed" tells of it.
	fileUrl(path: string): Promise<string>; // An address from which this page can load a picture, sound or video of the disk.
	/** Saves `Backend.chatFile`, whole or not at all. VS Code asks where to and says that it is done: null. A browser downloads it from the address this gives. */
	saveChat(session: string, as: ChatForm): Promise<string | null>;
	news(): Promise<News[]>; // The newest version first.
	guide(): Promise<string>; // Markdown, out of the package: it needs no model.
}

/** The files a session works on. */
/** `folder` may be empty, for a session that has none yet: nothing is looked up then in the folder that Arbor itself runs in. */
export interface Workspace {
	find(folder: string, words: string, most: number): Promise<string[]>; // For "@" in a message; the best first.
	exist(folder: string, paths: string[]): Promise<(string | null)[]>; // For links in an answer: the whole path, or null.
	skills(folder: string): Promise<{ name: string; about: string }[]>; // What "/" offers in a message.
	changes(session: string): Promise<FileChange[]>;
	change(session: string, path: string): Promise<{ before: string | null; after: string | null }>; // One of them, whole.
}

/** `makes`: what such a session has a tool for, "picture" and "video" among them, as far as it is known. No server is asked for it. */
export interface Media { makes(session: Pick<SessionInfo, "model" | "asking">): Promise<string[]> }

export interface McpServer {
	name: string;
	/** Its entry in the settings file: `command`, `args`, `env`, or `url`, `headers`. Secrets are names in the vault, never values. */
	config: Record<string, unknown>;
	/**
	 * "waits": it is new, or was changed in the file, and nothing of it starts before the user saved it as `config` has it. "rests": it starts
	 * when it is needed, as a key of it asks each time; there the user's own `restart` or `signIn` is the yes for that start.
	 */
	on: boolean; state: "off" | "waits" | "rests" | "starting" | "ready" | "failed" | "signIn";
	problem: string; // Why it failed, or waits.
	/** `reads`, `destroys`: the server's own word. `asks`: false after the user's "Don't ask again". */
	tools: { name: string; about: string; reads: boolean; destroys: boolean; asks: boolean }[];
}

export interface McpServers {
	list(): Promise<McpServer[]>;
	/** The user's yes to it. `was`: its name before, if changed. `moved`: from the Arbor before, which is a yes only at the first start. */
	save(name: string, config: Record<string, unknown>, was: string | null, moved?: boolean): Promise<void>;
	remove(name: string): Promise<void>;
	setOn(name: string, on: boolean): Promise<void>;
	setAsks(name: string, tool: string, asks: boolean): Promise<void>;
	restart(name: string): Promise<void>;
	signIn(name: string): Promise<void>; // Opens the server's own page for it.
	log(name: string): Promise<string>;
}

export interface Connector {
	name: string; about: string; folder: string; on: boolean;
	/** `guard`: what holds a dangerous one back, in words; empty when nothing does. */
	actions: { name: string; about: string; kind: "read" | "write" | "destructive"; guard: string }[];
	missing: string[]; // Names of secrets it needs and the vault hasn't.
	gaps: string[]; // What it lacks by the rules for connectors.
}

export type Connectors = { list(): Promise<Connector[]>; setOn(name: string, on: boolean): Promise<void> };

/** A message of the user's that begins a new session at its times. It has a project or a folder; the engine fills in what else is missing. */
export interface Schedule extends Pick<NewSession, "project" | "folder" | "model" | "thinking" | "mode"> {
	/** Bypass is the user's choice on the page alone. Whatever else changes a schedule, a model's tool among it, puts it back to Auto. */
	asking?: Asking;
	id: string; // Empty: it is new.
	name: string; on: boolean; message: Message;
	/** By this computer's clock: the five fields of cron, e.g. "0 8 * * 1-5", or once at this time: then it is off afterwards. */
	when: string | number;
}

export interface ScheduleInfo extends Schedule {
	words: string; // When, as the user reads it: "Monday to Friday at 08:00".
	next: number | null; // Null: it is off, or its only time is over.
	fellBack?: true; // It was in Bypass until something other than the page changed it.
	waits: string; // Not empty: Arbor didn't write its file, or it was changed since. This says why; it is off until the user saves it.
	/**
	 * What came of its last times, the newest first, 10 at most. "passed": the session of the time before, this one, still worked or
	 * waited for the user. "failed": none began, and `why` says it: no model is set up, the folder is gone. It stays on.
	 */
	past: { at: number; what: "began" | "passed" | "failed"; session: string | null; why: string }[];
}

/** They go off only while an Arbor runs that stays (VS Code, `arbor web`), and each time in one of them only. */
export interface Schedules {
	list(): Promise<ScheduleInfo[]>; // By name.
	/**
	 * Takes the place of the one with this id; an id that isn't there (letters and digits) makes a new one with it. Fails without a name, a
	 * message, or a project or folder, and with times that can't be read; one that is on must have a time to come.
	 */
	save(schedule: Schedule): Promise<ScheduleInfo>;
	remove(id: string): Promise<void>; // The sessions it began stay.
	run(id: string): Promise<SessionInfo>; // Now, also when it is off or its last session still works. Its times stay as they are.
	/** For what is being typed: in words, and the next three times. Fails with what is wrong with it. */
	read(when: Schedule["when"]): Promise<{ words: string; next: number[] }>;
}

/** An entry of the session memory. */
export interface Memo {
	id: number; session: string;
	title: string; // The session's name, also when the session itself is gone.
	at: number; kind: "user" | "message" | "answer" | "tool" | "network"; // "message": words from another session, a timer or outside.
	text: string; cut: boolean; // `cut`: there is more of it, `Memory.read`.
}

/** Search in all sessions. Lists come in pages; `next` leads to the one after, null at the end. */
export interface Memory {
	counts(): Promise<{ sessions: number; entries: number; bytes: number; waiting: number }>;
	/** No words: the newest first. */
	search(about: { words: string; session?: string; project?: string }, from: string | null): Promise<{ found: Memo[]; next: string | null }>;
	read(id: number): Promise<Memo>;
	forget(session: string): Promise<void>;
	/** What the older Arbor's memory has of sessions that are gone. Null: nothing that isn't here, or the memory is off. `taking`: it is being brought over now. */
	old(): Promise<{ sessions: number; entries: number; taking: boolean } | null>;
	/** Brings that over, at the user's word only; it ends when all is here. The old file is only read. Asked again meanwhile, it is the same work. */
	takeOld(): Promise<void>;
}

/** A page of the browser: one for each session that uses it, and the user's own. */
export interface BrowserPage {
	id: string; session: string | null; url: string; title: string;
	loading: boolean; back: boolean; forward: boolean;
	incognito?: true; // Of a session in Secure: it has no sign-ins of the other pages, leads to the internet only, and nothing of it is kept.
	/** What was left out of it, by network, the most first, and whether this site's ads are let in. Missing: nothing is left out here, as on pages of this computer. */
	ads?: { count: number; by: { name: string; count: number }[]; shown: boolean };
	sound?: boolean; // Whether it is heard: at first no page is. Missing: this one can't be.
	/** Who is at work on it now. The user's first click or key takes it, and counts; the model waits until they are done, and is told. Missing: nobody. */
	hand?: "user" | "model";
	/** A sign-in that the user typed and sent on this page, and the vault doesn't have so. `site`: its origin. `changed`: it has another password for this user. */
	offer?: { site: string; user: string; changed: boolean };
}

/** The user's hand on a page, in the page's own pixels. */
export type BrowserInput =
	/** `button` as in a page's MouseEvent, -1 for none. `keys`: Alt 1, Ctrl 2, Meta 4, Shift 8, added up. */
	| { type: "mouse"; what: "down" | "up" | "move"; x: number; y: number; button: number; clicks: number; keys: number }
	| { type: "wheel"; x: number; y: number; dx: number; dy: number }
	| { type: "key"; what: "down" | "up"; key: string; code: string; keys: number }
	| { type: "text"; text: string };

/** Beside the lists, and before them. In the lists' own way of writing: `||ads.example^` leaves out, `@@||cdn.example^` lets through, `shop.example##.banner` hides. */
export interface BrowserRule { id: string; text: string; by: "user" | "model"; at: number; site: string } // `site`: where it was added; empty: in the settings.

export interface Browser {
	pages(): Promise<BrowserPage[]>;
	open(url: string, session?: string): Promise<BrowserPage>; // `session`: it is that session's, as if its model had opened it; the page it has goes there.
	close(id: string): Promise<void>;
	go(id: string, to: { url: string } | "back" | "forward" | "reload" | "stop"): Promise<void>;
	input(id: string, input: BrowserInput): Promise<void>;
	size(id: string, width: number, height: number, scale: number): Promise<void>; // The size it is shown in.
	sound(id: string, on: boolean): Promise<void>; // For this page, until it closes.
	showAds(id: string, shown: boolean): Promise<void>; // For its site, for good (`OWN.ads`), and loads it again.
	rules(): Promise<BrowserRule[]>; // The newest first.
	addRule(text: string, site: string): Promise<BrowserRule>; // Fails with what is wrong with it.
	removeRule(id: string): Promise<void>;
	/** The user's answer to `BrowserPage.offer`: into the vault with it, or not now. "Never for this site" puts its origin into the setting "browser.neverKept", too. */
	offered(id: string, keep: boolean): Promise<void>;
	/** The newest picture when it is newer than `after`, else null: a slow page skips pictures. `jpeg` is base64. */
	frame(id: string, after: number): Promise<{ version: number; width: number; height: number; jpeg: string } | null>;
}

/** What an Arbor before version 5 left. It is only read. */
export interface OldArbor {
	folder: string; // The one above its `data`. It may be Arbor's own folder or another one.
	vaultKey?(): Promise<string | undefined>; // Only VS Code can read it.
}

/** What `src/engine` gives to whoever puts the program together (`src/vscode`, `src/cli`). */
export interface Engine {
	backend: Backend; history: History; listen: Program["listen"];
	/** Puts in a chat that was made elsewhere: the old Arbor's, or the example's. One with this id that is there stays as it is. */
	adopt(past: PastSession): Promise<void>;
	close(): Promise<void>; // Stops every turn and part, and waits until all is on the disk.
}

export interface PastSession {
	info: Pick<SessionInfo, "id" | "title" | "folder" | "created" | "updated" | "recorded"> & Partial<SessionInfo>;
	/** In order. `from` is for messages of the role "user"; missing: the user. */
	messages: { at: number; from?: Origin; message: ModelMessage }[];
}

