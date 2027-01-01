/** Between the engine and the model servers. `src/models` does `Models` for every provider; the engine knows only this. */

export type ModelRef = { provider: string; model: string }; // `provider` is a `Provider.id`.

/** How much a model thinks before it answers. "default": nothing is said about it, the server does what it does. */
export type Thinking = "default" | "off" | "low" | "medium" | "high" | "max";

/** One line of the table of providers. */
export interface KnownProvider {
	id: string; // e.g. "openrouter"; "custom" is any server of the user's own.
	name: string; about: string; // `about`: one short line.
	local: boolean; // It runs on the user's own computers.
	keyPage: string; // The page where a key is made; empty when there is none.
	plan?: string; // The `id` of the one that goes with a subscription instead of a key. That one is offered beside this one, not in a list.
	fields: ProviderField[]; // What the settings screen asks for, in this order: address, key, region, format, ...
}

export interface ProviderField {
	/** Its name in `Provider.values`, or in the vault (`providerSecret`). The address is always "url", a single key "key". */
	key: string;
	label: string; help: string; default: string; required: boolean;
	secret: boolean; // Typed in a password box and kept in the vault only.
	choices: string[]; // To choose from; empty: any text.
}

/** Who is signed in to the program of a subscription. It is for the user's eyes only: it is kept nowhere and told to no model. */
export type Account = { name: string; program: string; about: string }; // `name`: empty when the program doesn't say who. `about`: in words for a form.

/** The accounts of subscriptions, by `KnownProvider.id`: the one that the program has on this computer, and sign-ins of Arbor's own beside it. */
export interface Accounts {
	of(known: string, account?: string): Promise<Account | null>; // `Provider.account`. Asks the program, which takes a second. Null: nobody is signed in with a plan. Fails when the program is missing.
	/** The user signs in, in the browser; then `provider`, a new one or one that is there, is saved with it, whether or not a page still waits. One that waits for the same is cancelled, and each ends by itself after ten minutes. */
	start(provider: Provider): Promise<SignIn>;
	done(account: string): Promise<Provider>; // When it is saved. Fails when nothing came of it, and then nothing is left.
	cancel(account: string): Promise<void>; // Not once it is saved.
}
export type SignIn = { account: string; page: string }; // `page`: to be opened in the browser. Empty: the program does that itself.

/** A provider the user set up. The same known one can be there twice, with two keys. */
export interface Provider {
	id: string; // Letters, digits, ".", "_" and "-", as it is part of a name in the vault. Empty: it is new, the engine makes one.
	name: string;
	known: string; // `KnownProvider.id`
	values: Record<string, string>; // The fields that aren't secret.
	secrets: string[]; // The names of the secret ones that have a value in the vault.
	account?: string; // Of a subscription with a sign-in of Arbor's own: the name that Arbor gave it. Without: the one of this computer.
}

/** Where a provider's secret field is in the vault. */
export const providerSecret = (provider: string, field: string) => `provider/${provider}/${field}`;

/** A provider with the values of its secret fields: only for `Models` and for tools that use the same server. */
export type Server = { provider: Provider; secrets: Record<string, string> };

/** What a model can do: the server's word first, then a small table of ours. */
export interface ModelInfo {
	id: string;
	name: string; // The name people know it by; its id when there is none.
	context: number; maxOutput: number; // Tokens; 0 when nobody says.
	takes: ("image" | "audio" | "video" | "pdf")[]; // What it takes beside text.
	tools: boolean; // It can call tools.
	/** The levels it knows, besides "default"; empty when it doesn't think or leaves no choice. "off" and "high" alone: on or off. */
	thinking: Thinking[];
	words?: Partial<Record<Thinking, string>>; // The server's own words for them, where they aren't the usual ones. Only for `Models`.
	price: { prompt: number; cached: number; written: number } | null; // US dollars for a million tokens; null when unknown.
}

/** The numbers of one request; 0 where nobody knows. */
export interface Usage {
	model: ModelRef; at: number;
	prompt: number; cached: number; written: number; // Tokens: the whole prompt, what of it the cache gave, the answer with its thinking.
	readSpeed: number; writeSpeed: number; measured: boolean; // Tokens a second, by the server's own clock, or `measured` here.
	firstPiece: number; time: number; // From sending to the first piece, and to the end, in ms.
	drafted: number; draftsKept: number; // Tokens the server guessed ahead, and how many of them it kept.
	cost: number | null; // US dollars; null when no price is known.
}

/** A request while it runs. */
export interface Live {
	/** "waiting": sent, and the server says nothing yet. "reading": it reads the prompt. */
	phase: "waiting" | "reading" | "thinking" | "writing";
	read: number; toRead: number; // Tokens of the prompt: read so far (the cache's count as read), and all; 0 when nobody says.
	cached: number; written: number;
	speed: number; // Tokens a second in this phase, over the last seconds.
	time: number; // Since it was sent, in ms.
}

/** A tool as a model is told of it. Its text must not change within a session: a server's cache begins with it. */
export interface ToolSpec {
	name: string; about: string;
	schema: Record<string, unknown>; // JSON Schema of the arguments, an object.
}

/** The same conversation gives the same bytes, whatever is added at its end, as servers keep the start of a request. */
export interface ModelRequest {
	model: ModelInfo; system: string; tools: ToolSpec[]; messages: ModelMessage[];
	thinking: Thinking;
	maxOutput: number | null; // Null: as much as the model gives.
	session: string; // The session's id, for servers that keep a cache by name.
	folder?: string; // The session's folder, for a program that answers: it runs there.
}

/** `files` are media on the disk that don't change any more. `Models` reads them; for what the model doesn't take it puts a line. */
export type ModelMessage =
	| { role: "user"; text: string; files: string[] }
	| { role: "model"; answer: ModelAnswer }
	/** The results of all calls of the answer before it, in the calls' order. */
	| { role: "results"; results: { id: string; name: string; ok: boolean; text: string; files: string[] }[] };

/** A whole answer. The engine keeps it as it is and sends it back so. */
export interface ModelAnswer {
	text: string; thinking: string;
	calls: { id: string; name: string; args: string }[]; // `args` as the model wrote them; the engine reads and repairs them.
	/** What must go back unchanged (signed thinking) to the same format; another one leaves it out. */
	sealed: { format: string; data: unknown } | null;
	/** "calls": it wants their results. "length": cut at the longest answer. "refused": by the model or the provider's filter. */
	end: "done" | "calls" | "length" | "refused";
	usage: Usage;
}

/** What comes while a model answers. */
export type Piece =
	| { type: "text" | "thinking"; text: string }
	| { type: "call"; id: string; name: string } // A call begins; its `id` is the one it will have in the answer.
	| { type: "args"; id: string; text: string }
	| { type: "live"; live: Live } // Whenever the server says something about it or a piece comes; the engine thins them out.
	/** The server refused a level of thinking. `now`: what was asked for instead; `left`: what the model has. `text` is for the user. */
	| { type: "level"; now: Thinking; left: Thinking[]; text: string };

/** Both calls fail with a `ModelError`. */
export interface Models {
	readonly known: readonly KnownProvider[]; knownHere?(): Promise<KnownProvider[]>; // Every provider Arbor knows, the local ones first. `knownHere` looks which programs are here, too.
	accounts?: Omit<Accounts, "start"> & { start(provider: Provider, save: (account: string) => Promise<Provider>): Promise<SignIn> };
	take?(account: string, known: string): boolean; // A provider is saved with this new sign-in. False: there is none.
	forget?(account: string, known: string): Promise<void>; // No provider has it any more: signs out there, and its folder goes.
	/** Where requests to it go, "https://api.example". Null: it is no server, or its address is missing or wrong. */
	origin(provider: Provider): string | null;
	list(server: Server, signal: AbortSignal): Promise<ModelInfo[]>; // What a server offers now.
	/** One request. It doesn't try again: the engine does. */
	send(server: Server, request: ModelRequest, signal: AbortSignal, piece: (piece: Piece) => void): Promise<ModelAnswer>;
	close?(): void | Promise<void>; // Arbor ends.
}

export type FailKind =
	| "stopped" // By the `AbortSignal`.
	| "lost" // Not reached, or the connection broke: worth another try.
	| "busy" // Too many requests, a fault of the server, a model that loads: worth another try after `wait`.
	| "key" // No key, a wrong one, or no right to this model.
	| "tooLong" // The conversation has too many tokens for the model: the engine makes it shorter and tries again.
	| "credit" // The account is out of credit.
	| "refused"; // Anything else the server refuses.

/**
 * `message` is for the user, in plain words, with what the server said; never with a key. `wait`: how long the server says to
 * wait, in ms, 0 when it doesn't. `begun`: pieces were given already. `loads`: a "busy" one that is there and still loads its
 * model: nothing is wrong, and asking every 2 seconds is right for as long as it says so, be it minutes. A page gets it over the
 * channel, too. `files`: a "refused" one because of a file or the request's size: which of the request's files it may be. One
 * alone is the one; of several the likeliest comes first. `usage`: what the server had counted until then, as that is paid for.
 */
export class ModelError extends Error {
	constructor(
		readonly kind: FailKind, message: string, readonly wait = 0, readonly begun = false, readonly loads = false,
		readonly files: readonly string[] = [], readonly usage: Usage | null = null,
	) {
		super(message);
		this.name = "ModelError";
	}
}
