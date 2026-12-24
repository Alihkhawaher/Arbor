/** One MCP server: started when it is needed, started again when it is gone, with what it said on the way. */

import type { McpServer, ToolContext } from "../../api";
import { clip, type Fields, hideInSchema, hider, pieceHider, say } from "../util";
import { Client, type McpTool, ServerError, type Wire } from "./client";
import { type Entry, entryOf, faultOf, filled } from "./entry";
import { NotNow } from "../vault/store";
import { SignIn } from "./signin";
import { openProgram } from "./stdio";
import { Forgotten, openOldSite, openSite, OtherForm, SignInNeeded, type Site } from "./web";

const LOG = 100_000;
const REST = 5000; // After a failed start the next one waits: a model may call ten tools at once.

/** Who starts it, for a key that asks each time: a call, which can ask; the user's own press, which is a yes; or nobody (null). */
export type Starter = ToolContext | "user" | null;

export interface Around {
	secret(name: string, by: Starter): Promise<string | null>;
	keepSignIn(value: string | null): Promise<void>;
	readSignIn(): Promise<string | null>;
	openLink(url: string): Promise<void>;
	tools(tools: McpTool[]): void; // What it offers now.
	changed(): void; // Its state.
}

export class Server {
	state: McpServer["state"] = "off";
	problem = "";
	log = "";
	private client: Client | null = null;
	private before: Client[] = []; // Calls may still run on these.
	private opening: Promise<Client> | null = null;
	private opener: Starter = null;
	private failed = 0;
	private why = ""; // It failed.
	private challenge = "";
	private signIn: SignIn | null = null;
	private secrets: string[] = [];
	private readonly gone = new AbortController();

	constructor(readonly name: string, readonly row: Fields, private readonly around: Around) {}

	private readonly hide = (text: string) => hider(this.secrets)(text);

	private note = (text: string) => {
		this.log = (this.log + this.hide(text)).slice(-LOG);
	};

	private be(state: McpServer["state"], problem = ""): void {
		this.state = state;
		this.problem = this.hide(problem);
		this.around.changed();
	}

	/** It couldn't be reached, and that is no news for the user. */
	get isAway(): boolean {
		return this.state === "off" && this.failed > 0;
	}

	/** An open way to the server: the one there is, or a new one. `quiet`: when it fails, only the log says so. */
	ready(by: Starter = null, quiet = false): Promise<Client> {
		if (this.client && !this.client.closed) return Promise.resolve(this.client);
		if (this.gone.signal.aborted) return Promise.reject(new Error("The server was changed or removed meanwhile."));
		if (Date.now() - this.failed < REST) return Promise.reject(new Error(this.why));
		// What nobody asked for stops at a key that asks each time. Somebody is there now.
		if (this.opening && by && !this.opener)
			return this.opening.catch((error) => (error instanceof NotNow ? this.ready(by, quiet) : Promise.reject(error)));
		if (this.opening) return this.opening;
		this.opener = by;
		return (this.opening = this.open(by, quiet).finally(() => (this.opening = null)));
	}

	private async open(by: Starter, quiet: boolean): Promise<Client> {
		this.be("starting");
		this.note(`\n[${new Date().toISOString()}] Starting.\n`);
		try {
			const { row, secrets } = await filled(this.row, (name) => this.around.secret(name, by));
			this.secrets = secrets;
			const fault = faultOf(row, secrets.length > 0);
			if (fault) throw new Error(fault);
			const entry = entryOf(row);
			const client = await (entry.program ? this.openProgram(entry) : this.openSite(entry));
			this.client = client;
			await this.fetchTools(client);
			this.failed = 0;
			this.be("ready");
			return client;
		} catch (error) {
			void this.client?.close();
			this.client = null;
			const why = this.hide(say(error));
			this.note(`${why}\n`);
			if (error instanceof SignInNeeded) {
				this.challenge = error.challenge;
				this.be("signIn", why);
				throw error;
			}
			if (error instanceof NotNow) {
				this.be("rests");
				throw error;
			}
			this.failed = Date.now();
			// A program that ends at once has said why on its error output, if anywhere.
			const said = this.row.url ? "" : this.log.split("Starting.\n").at(-1)?.trim().split("\n").slice(-12, -1).join("\n");
			this.why = clip(said ? `${why}\n${said}` : why, 2000);
			this.be(quiet ? "off" : "failed", quiet ? "" : this.why);
			throw new Error(this.why);
		}
	}

	private async openProgram(entry: Entry): Promise<Client> {
		const client = this.newClient();
		const pieces = pieceHider(() => this.secrets);
		await this.greet(client, openProgram(entry.program!, client.ends, this.note, (piece) => this.note(pieces(piece))));
		return client;
	}

	private async openSite(entry: Entry): Promise<Client> {
		const at = entry.site!;
		// A server whose key stands in its entry needs no sign-in.
		const hasKey = Object.keys(at.headers).some((name) => name.toLowerCase() === "authorization");
		this.signIn ??= this.newSignIn(at.url);
		const site: Site = {
			url: at.url, headers: at.headers, token: async () => {
				const token = hasKey ? null : await this.signIn!.token();
				if (token && !this.secrets.includes(token)) this.secrets.push(token);
				return token;
			},
		};
		if (at.form !== "old") {
			const client = this.newClient();
			try {
				await this.greet(client, openSite(site, client.ends));
				return client;
			} catch (error) {
				if (!(error instanceof OtherForm)) throw error;
				if (at.form === "new") throw new Error(error.message);
			}
		}
		const client = this.newClient();
		await this.greet(client, await openOldSite(site, client.ends, this.gone.signal));
		return client;
	}

	private async greet(client: Client, wire: Wire): Promise<void> {
		try {
			await client.open(wire, this.gone.signal);
		} catch (error) {
			await wire.close();
			throw error;
		}
	}

	private newClient(): Client {
		const client: Client = new Client(() => {
			void this.fetchTools(client).catch((error) => this.note(`The new list of tools didn't come: ${say(error)}\n`));
		});
		return client;
	}

	private newSignIn(url: string): SignIn {
		return new SignIn(url, { read: () => this.around.readSignIn(), write: (value) => this.around.keepSignIn(value) });
	}

	private async fetchTools(client: Client): Promise<void> {
		const tools = await client.tools(this.gone.signal);
		this.around.tools(tools.map((tool) => ({
			...tool, title: this.hide(tool.title), about: this.hide(tool.about),
			schema: hideInSchema(tool.schema, this.hide) as Fields,
		})));
	}

	/** Runs a tool. A server that has forgotten the connection didn't run it, so it is asked once more; so with an old token. */
	async call(tool: McpTool, args: Fields, signal: AbortSignal, more: (text: string) => void, context: ToolContext): Promise<Fields> {
		const { time } = entryOf(this.row);
		for (let again = false; ; again = true) {
			let client: Client | null = null;
			try {
				client = await this.ready(context);
				return await client.call(tool, args, time, signal, (text) => more(this.hide(text)));
			} catch (error) {
				const isOver = error instanceof Forgotten || error instanceof SignInNeeded;
				if (isOver && client) {
					// Of several calls at once the first one that is refused sees to it. The others may be running all the same.
					if (this.client === client) {
						if (error instanceof SignInNeeded) this.signIn?.expire();
						this.client = null;
						this.before = [...this.before.filter(({ closed }) => !closed), client];
						await client.retire();
					}
					if (!again) continue;
				}
				if (error instanceof SignInNeeded && this.state !== "signIn") {
					this.challenge = error.challenge;
					this.be("signIn", error.message);
				}
				const last = client?.closed && !this.row.url
					? `\nThe last it said:\n${this.log.trim().split("\n").slice(-12).join("\n")}`
					: "";
				if (client?.closed && !isOver && this.client === client) this.be("failed", client.closed);
				const words = this.hide(say(error));
				throw error instanceof ServerError ? new ServerError(error.code, words + last, null)
					: new Error(clip(words, 2000) + last);
			}
		}
	}

	async doSignIn(signal: AbortSignal): Promise<void> {
		const { row, secrets } = await filled(this.row, (name) => this.around.secret(name, "user"));
		this.secrets.push(...secrets);
		const { site, client } = entryOf(row);
		if (!site) throw new Error("This server is a program on this computer: there is nothing to sign in to.");
		this.signIn = this.newSignIn(site.url);
		await this.signIn.run(this.challenge, client, this.around.openLink, signal);
		await this.restart();
	}

	async restart(): Promise<void> {
		this.failed = 0;
		await this.close();
		this.client = null;
		await this.ready("user");
	}

	async stop(): Promise<void> {
		this.gone.abort();
		await this.opening?.catch(() => {});
		await this.close();
	}

	private async close(): Promise<void> {
		await Promise.all([this.client, ...this.before.splice(0)].map((client) => client?.close()));
	}

	clean(text: string): string {
		return this.hide(text);
	}
}
