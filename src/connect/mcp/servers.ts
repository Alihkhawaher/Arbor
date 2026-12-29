/**
 * All MCP servers: `mcp.json` in Arbor's folder, in the usual form, and beside it what is kept of each, above all its list of
 * tools. With it a chat has the same tools before a server is up, and a server starts when it is first called.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Check, Host, McpServer, McpServers, Need, SessionInfo, Tool, ToolContext, ToolResult } from "../../api";
import { clip, type Fields, isFields, JsonFile, say, textOf, toldOf, writeWhole } from "../util";
import { NotNow, type Seals, type VaultStore } from "../vault/store";
import { isOpenName } from "../vault/tools";
import { type McpTool, ServerError } from "./client";
import { entryOf, faultOf, identity, isOn, namesIn, placeOf, stowed } from "./entry";
import { soundsFinal, toolName, vaultPlace } from "./names";
import { isLimit, isOffered, levelOf, rowOf, SERVICES, serviceOf, slim, type Service } from "./search";
import { Server } from "./server";

const FRESH = 24 * 3600_000; // An older list of tools is asked for again before the server is needed.
export const FREE = "approvals.mcp";

/** Raised when what is kept changes its form. Lists of tools from before 2 are no good and are asked for again. */
const FORM = 3;

/** What is kept of a server. */
interface Kept {
	form?: number;
	identity: string; at: number; tools: McpTool[];
	place?: string; // The address that the names in `may` were typed in for; see `placeOf`.
	/**
	 * Names in the vault that this entry may read: what was typed into it, and what the user saved. Not for another address or
	 * program.
	 */
	may: string[];
	had?: string[]; // Those that it might read for the same address, before it was changed in the file. A save gives them back.
	/**
	 * How often the user had a tool ask again: a lasting yes counts for one round. "": when the rounds began, if not with the
	 * first.
	 */
	round: Record<string, number>;
	yes?: string; // A `Yes`, sealed: whoever writes a row into the file can't write this beside it.
	/**
	 * Seals over what the server said and over what the user's side is. Apart, as the window of an older Arbor may still write a
	 * list of tools and knows no seal: that costs the list, and no key.
	 */
	list?: string; own?: string;
}

/** The user's yes to a server: to what it is, to the tools that run without a question, and whether it is on. */
interface Yes { is: string; quiet: unknown[]; on?: boolean }

/** So long after the first start of an Arbor that asks for a yes, what comes from the Arbor before has the user's. */
const MOVING = 15 * 60_000;
/**
 * Beside the servers, none of which can have this name: the seal over the servers of the Arbor before, as they were at the first
 * start.
 */
const BEFORE = "/before";
const BROUGHT = "/brought"; // So too: which services for the web search Arbor has put into the file, so that one taken out stays out.
const PAUSE = 10 * 60_000; // As long nobody is sent to a service that has refused.

export class Servers implements McpServers {
	private readonly file: JsonFile;
	private readonly kept: JsonFile;
	private readonly running = new Map<string, Server>();
	private host: Host | null = null;
	private tidying: Promise<void> = Promise.resolve();
	private readonly leaving = new AbortController();
	private seals: Seals | null = null; // Null as long as the vault wasn't open.
	private readonly known = new WeakMap<Kept, Kept>(); // See `trusted`.
	private unread = "It wasn't looked at yet."; // Why the vault can't be used; empty when it can.
	private began = 0; // When the first Arbor started that asks for a yes.
	private made = false; // The file, by this program.
	private readonly refused = new Map<Service, number>(); // When it last refused a search or a page.
	private readonly told = new Set<string>(); // Servers of which a chat said that they wait.

	constructor(
		private readonly folder: string, private readonly vault: VaultStore,
		private readonly openLink: (url: string) => Promise<void>,
		private readonly before = "", // The settings of the Arbor before this one. Whoever moves its data saves its servers.
	) {
		this.file = new JsonFile(join(folder, "mcp.json"));
		this.kept = new JsonFile(join(folder, "mcp-kept.json"));
	}

	start(host: Host): void {
		this.host = host;
		void this.wake();
	}

	/** A picture or a sound that a tool gave stays as long as its session. */
	sessionGone(session: string): void {
		rmSync(join(this.folder, "mcp-files", session), { recursive: true, force: true });
	}

	/**
	 * Makes the file the first time, with the services for the web search, and puts one that a new Arbor brings into a file that is there,
	 * once. Exa was always there: who has none took it out, here or in the Arbor before, and gets Firecrawl alone.
	 */
	private begin(): void {
		const { [BROUGHT]: known } = this.kept.read(), { there } = this.file;
		const has: unknown[] = Array.isArray(known) ? known : [], names = Object.keys(SERVICES) as (keyof typeof SERVICES)[];
		if (there && names.every((name) => has.includes(name))) return;
		const hasExa = !there && !this.hashBefore();
		try {
			// One of the Arbor before, which has yet to come over, keeps its name.
			const known = [...Object.entries(this.rows()), ...(there ? [] : this.rowsBefore())];
			const fresh = names.filter((name) => (name === "exa" ? hasExa : !there || !has.includes(name))
				&& !known.some(([other, row]) => other === name || serviceOf(row) === SERVICES[name]));
			if (!there || fresh.length) this.write((rows) => void Object.assign(rows, Object.fromEntries(fresh.map((name) => [name, rowOf(SERVICES[name])]))));
			this.kept.change((all) => void (all[BROUGHT] = names));
		} catch (error) {
			if (!there) throw error; // Else the servers that are there go on, and it is tried again.
		}
		if (!there) this.made = true;
	}

	private rows(): Record<string, Fields> {
		const { mcpServers } = this.file.read();
		return Object.fromEntries(
			Object.entries(isFields(mcpServers) ? mcpServers : {}).filter((row): row is [string, Fields] => isFields(row[1]))
		);
	}

	/**
	 * What is kept of a server, as far as Arbor wrote it. A list of tools that it didn't write is none, and is asked for again;
	 * without the user's side it may read no secret, and no lasting yes from before counts. As long as the vault isn't open nobody
	 * can tell: a chat gets the same tools, but none passes for one that only reads.
	 */
	private trusted(name: string): Kept | undefined {
		const { [name]: kept } = this.kept.read() as Record<string, Kept | undefined>;
		if (!kept?.identity) return undefined;
		const { seals } = this;
		const there = this.known.get(kept);
		if (there) return there;
		const fits = (part: "list" | "own") => seals?.open(`mcp ${part} ${name}`, textOf(kept[part])) === digest(kept, part);
		const known: Kept = {
			...kept, ...(fits("own") ? {} : { place: undefined, may: [], had: [], round: { "": Date.now() } }),
			...(fits("list") ? {} : { at: 0, tools: [] }),
		};
		if (seals) this.known.set(kept, known);
		else if (Array.isArray(kept.tools))
			known.tools = kept.tools.map((tool) => ({ ...tool, reads: false, destroys: false, said: false }));
		return known;
	}

	private sealed(name: string, kept: Kept): Kept {
		if (!this.seals) return kept;
		const seal = (part: "list" | "own") => this.seals!.seal(`mcp ${part} ${name}`, digest(kept, part));
		return { ...kept, list: seal("list"), own: seal("own") };
	}

	private keptOf(name: string, row: Fields): Kept {
		const kept = this.trusted(name);
		const now = identity(row);
		if (!kept || !isKept(kept, row)) {
			const had = kept?.place === placeOf(row) ? [...new Set([...kept.may, ...(kept.had ?? [])])] : [];
			return { identity: now, at: 0, tools: [], may: [], had, round: kept?.round ?? { "": Date.now() }, yes: kept?.yes };
		}
		return { ...kept, identity: now, ...((kept.form ?? 0) < 2 ? { at: 0, tools: [] } : {}) };
	}

	private keep(name: string, row: Fields, change: Partial<Kept>): void {
		this.kept.change((all) => {
			all[name] = this.sealed(name, { ...this.keptOf(name, row), form: FORM, place: placeOf(row), ...change });
		});
	}

	/** The names of those that are on, at once: whether they answer is another matter. */
	on(): string[] {
		return Object.entries(this.rows()).filter(([, row]) => isOn(row)).map(([name]) => name);
	}

	/** Brings what runs in line with the file, which another program or the user may have changed. */
	private async look(): Promise<void> {
		this.begin();
		await (this.tidying = this.tidying.then(async () => {
			this.seals ??= await this.vault.seals();
			if (!this.began) await this.first();
			await this.tidy().catch(() => {}); // Then they stand there for now.
		}).then(() => void (this.unread = ""), (error) => void (this.unread = say(error))));
		const rows = this.rows();
		for (const [name, server] of this.running) {
			const row = rows[name];
			if (row && isOn(row) && same(row, server.row)) continue;
			this.running.delete(name);
			void server.stop();
		}
	}

	/** After a start. In an Arbor that has only now begun to ask and to seal, what stands there is taken as the user's. */
	private async first(): Promise<void> {
		const kept = this.kept.read() as Record<string, Kept>;
		const old = Object.entries(this.rows()).filter(([name, row]) => kept[name]?.at && isKept(kept[name], row));
		await this.vault.once("mcp lists", async () => this.trust());
		await this.tidy().catch(() => {}); // It may change what they are.
		const began = await this.vault.once("mcp", async () => {
			for (const [name] of old) this.keep(name, this.rows()[name], { yes: this.yes(name, this.rows()[name]) });
		});
		if (this.made && Date.now() - began < MOVING) this.kept.change((all) => this.markBefore(all));
		this.began = began;
	}

	/** Seals all that is kept, as it is. A yes from before didn't say whether the server is on. */
	private trust(): void {
		this.kept.change((all) => {
			for (const [name, kept] of Object.entries(all as Record<string, Kept>))
				if (isFields(kept)) all[name] = this.sealed(name, kept);
			this.markBefore(all);
		});
		for (const [name, row] of Object.entries(this.rows())) {
			const free = this.yesOf(name, row)?.quiet;
			if (free) this.keep(name, row, { yes: this.yes(name, row, free) });
		}
	}

	private markBefore(all: Fields): void {
		const now = this.hashBefore();
		if (now) all[BEFORE] = { seal: this.seals!.seal("mcp before", now) };
	}

	/** Whether the servers of the Arbor before are still those of the first start, so that nobody has put one there since. */
	private isAsBefore(): boolean {
		const { [BEFORE]: mark } = this.kept.read();
		const then = isFields(mark) && this.seals?.open("mcp before", textOf(mark.seal));
		return !!then && then === this.hashBefore();
	}

	private filesBefore = () => (existsSync(this.before) ? readdirSync(this.before).filter((name) => name.endsWith("_mcp_settings.json")) : []);

	private rowsBefore(): [string, Fields][] {
		return this.filesBefore().flatMap((name) => {
			const { mcpServers } = new JsonFile(join(this.before, name)).read();
			return isFields(mcpServers) ? Object.entries(mcpServers).filter((row): row is [string, Fields] => isFields(row[1])) : [];
		});
	}

	/** Of the servers that the Arbor before had, as they stand in its settings. Empty when it had none. */
	private hashBefore(): string {
		return this.filesBefore().map((name) => {
			try {
				return createHash("sha256").update(readFileSync(join(this.before, name))).digest("hex");
			} catch {
				return `not read at ${Date.now()}`; // Then it isn't known to be the same.
			}
		}).join(" ");
	}

	private yes(name: string, row: Fields, free = quiet(row), on = isOn(row)): string {
		if (!this.seals) throw new Error(this.unread);
		return this.seals.seal(`mcp ${name}`, JSON.stringify({ is: identity(row), quiet: free, on } satisfies Yes));
	}

	/** The user's yes to just this server under this name, whether it is on or off. */
	private yesOf(name: string, row: Fields): Yes | null {
		const { [name]: kept } = this.kept.read() as Record<string, Kept>;
		const text = this.seals?.open(`mcp ${name}`, textOf(kept?.yes));
		const yes = text ? JSON.parse(text) as Yes : null;
		return yes?.is === identity(row) ? yes : null;
	}

	/** The yes to it as it stands there: one that the user switched off has none to being on. */
	private yesTo(name: string, row: Fields): Yes | null {
		if (serviceOf(row)) return { is: identity(row), quiet: quiet(row) };
		const yes = this.yesOf(name, row);
		return yes?.on || !isOn(row) ? yes : null;
	}

	/** Why it may not be started now, nor asked anything; empty when it may. */
	private waits(name: string, row: Fields): string {
		if (this.yesTo(name, row)) return "";
		return this.unread
			? "Arbor can't open its vault, where it looks up what you allowed. Until it can, no MCP server starts but "
			+ `the web search that Arbor comes with. After that they go on by themselves. The reason: ${this.unread}`
			: `The MCP server ${name} is new, or was changed in the file mcp.json. It starts when you say so: Settings, MCP `
				+ `servers.`;
	}

	/** The tools that the user lets run without a question. What only the file says about it doesn't count. */
	private quiet(name: string, row: Fields): unknown[] {
		const yes = this.yesTo(name, row)?.quiet ?? [];
		return quiet(row).filter((tool) => yes.includes(tool));
	}

	/** Before a turn. A chat of the user's own says once which servers wait. */
	async ready({ id, parent }: SessionInfo): Promise<void> {
		// The turn doesn't wait longer for a vault that opens slowly.
		await Promise.race([this.look().catch(() => {}), new Promise((done) => setTimeout(done, 1500).unref())]);
		if (parent || this.unread) return;
		for (const [name, row] of Object.entries(this.rows())) {
			const why = isOn(row) && !faultOf(row) && this.waits(name, row);
			const one = `${identity(row)} ${name}`;
			if (!why || this.told.has(one)) continue;
			this.told.add(one);
			this.host?.note(id, `${why}\n\n\`${briefly(row)}\``);
		}
	}

	/** Puts secrets that somebody typed into the file into the vault. */
	private async tidy(): Promise<void> {
		for (const [name, row] of Object.entries(this.rows())) {
			const next = await this.stow(name, row);
			// At once: later nobody could tell whether its folder or environment is still the one from before.
			const { [name]: kept } = this.kept.read() as Record<string, Kept>;
			if (kept && kept.form !== FORM) this.keep(name, next, {});
		}
	}

	private async stow(name: string, row: Fields): Promise<Fields> {
		const secrets: [string, string][] = [];
		const next = stowed(name, row, (at, value) => void secrets.push([at, value]));
		if (next === row) return row;
		// First, so that nobody reads the new ones for the address from before, which may have had them under the same names.
		this.keep(name, next, {});
		for (const [at, value] of secrets) await this.vault.change(at, value, "the MCP settings", `For the MCP server ${name}`);
		const { may } = this.keptOf(name, next); // Without the new secrets it is what it was: one in `args` was only typed in anew.
		if (this.rows()[name]) this.write((rows) => void (rows[name] = next));
		this.keep(name, next, { may: [...new Set([...may, ...secrets.map(([at]) => at)])] });
		return next;
	}

	private write(change: (rows: Record<string, Fields>) => void): void {
		this.file.change((file) => {
			const rows = isFields(file.mcpServers) ? file.mcpServers as Record<string, Fields> : {};
			change(rows);
			file.mcpServers = rows;
		});
	}

	/** Nobody waits for it. What goes wrong, such as a full disk, is said to whoever opens the page of the servers. */
	private readonly wake = () => this.startNew().catch(() => {});

	/** Starts what has no list of tools yet, or an old one. `saved`: the one that the user has just saved, which is their yes to its keys. */
	private async startNew(saved?: string): Promise<void> {
		await this.look();
		for (const [name, row] of Object.entries(this.rows())) {
			const service = serviceOf(row);
			if (!isOn(row) || faultOf(row) || this.waits(name, row) || (service && this.level() === "off")) continue;
			const state = this.running.get(name)?.state;
			if (state === "signIn" || (state === "rests" && name !== saved)) continue;
			const { at } = this.keptOf(name, row);
			// Nobody has asked for the servers that Arbor comes with: without a network a new user sees no error.
			const quiet = !at && !!service;
			if (Date.now() - at > FRESH) void this.server(name, row).ready(name === saved ? "user" : null, quiet).catch(() => {});
		}
	}

	/** Every way to a server goes through here. */
	private server(name: string, row: Fields): Server {
		const why = this.waits(name, row);
		if (why) throw new Error(why);
		const there = this.running.get(name);
		if (there && same(there.row, row)) return there;
		void there?.stop();
		const place = vaultPlace(name);
		const who = `the MCP server ${name}`;
		const server = new Server(name, row, {
			secret: async (secret, by) => {
				const check = () => {
					if (!this.keptOf(name, row).may.includes(secret))
						throw new Error(
							`Its entry names "${secret}" in the vault, which isn't its own or was given for another address. `
								+ `Save the `
								+ "entry once in Settings, MCP servers, to allow that. For another address the key has to be typed "
								+ `in again.`
						);
				};
				check();
				const context = by === "user" ? null : by;
				const asks = by !== "user" && await this.vault.asks(secret);
				if (asks && !context) throw new NotNow(`"${secret}" in the vault asks each time.`);
				const value = asks ? (await this.vault.take(context!, { name: secret, fields: ["value"], who, at: null })).value
					: await this.vault.get(secret, who, context?.session.id, by === "user");
				check(); // The entry may have got another address meanwhile, and this may be the key for that one.
				return value;
			},
			readSignIn: () => this.vault.get(`${place}/sign-in`, who),
			keepSignIn: (value) => this.vault.change(`${place}/sign-in`, value, who, `Sign-in for the MCP server ${name}`),
			openLink: this.openLink,
			tools: (tools) => {
				if (this.running.get(name) === server) this.keep(name, row, { tools, at: Date.now() });
				this.changed();
			},
			changed: () => this.changed(),
		});
		this.running.set(name, server);
		return server;
	}

	private readonly changed = () => this.host?.tell({ type: "changed", what: "mcp" });

	private readonly level = () => levelOf(this.host ? (key) => this.host!.setting(key) : undefined);

	/** What of its tools a chat may have. */
	private toolsOf(name: string, row: Fields): McpTool[] {
		const { tools } = this.keptOf(name, row), service = serviceOf(row);
		return service ? tools.filter((tool) => isOffered(this.level(), service, tool.name)).map(slim) : tools;
	}

	/** Every tool of every server that is on, from the kept lists, with its name for a model. */
	private offered(): { called: string; name: string; row: Fields; tool: McpTool }[] {
		const taken = new Set<string>();
		// As long as the vault isn't open, what is kept is offered: a call looks once more.
		const on = Object.entries(this.rows()).filter(([name, row]) => isOn(row) && (this.unread || !this.waits(name, row)));
		return on.flatMap(([name, row]) => this.toolsOf(name, row).map((tool) => {
			const called = toolName(name, tool.name, (one) => taken.has(one));
			taken.add(called);
			return { called, name, row, tool };
		}));
	}

	tools(_session: SessionInfo): Tool[] {
		void this.wake();
		return this.offered().map(({ called, name, tool }) => this.tool(called, name, tool));
	}

	/**
	 * Whether it runs without a question. `foreign`: words from elsewhere want it, for which `autoApprove` is no word of the user's. What
	 * they have switched back to asking by hand asks, whatever it is.
	 */
	private isFree(name: string, row: Fields, tool: Pick<McpTool, "name" | "reads">, foreign = false): boolean {
		const isNamed = this.quiet(name, row).includes(tool.name);
		const { [name]: kept } = this.kept.read() as Record<string, Kept | undefined>; // As it stands: it can only ask more.
		if (!isNamed && kept?.round?.[tool.name]) return false;
		return tool.reads || !!serviceOf(row) || (isNamed && !foreign);
	}

	private asks(name: string, row: Fields, tool: McpTool): boolean {
		if (this.isFree(name, row, tool)) return false;
		const key = this.key(name, row, tool.name);
		return !this.host?.sessions().some(({ id }) => this.host?.allowed(id, key));
	}

	private key(name: string, row: Fields, tool: string): string {
		const { "": since, [tool]: round } = this.keptOf(name, row).round;
		// With what the server is: a yes doesn't pass to another one that gets the same name.
		return `mcp:${name}@${identity(row)}/${tool}${[since, round].map((one) => (one ? `#${one}` : "")).join("")}`;
	}

	private tool(called: string, name: string, tool: McpTool): Tool {
		const title = tool.title || tool.name;
		const { properties } = tool.schema;
		return {
			name: called, about: tool.about || title,
			schema: isFields(properties) ? tool.schema : { ...tool.schema, properties: {} }, kind: "mcp",
			check: async (args, { foreign }): Promise<Check> => {
				await this.look();
				const row = this.rows()[name];
				// What the server says of it by now, and not what the chat began with. When it says nothing any more, it always
				// asks.
				const now = row && this.keptOf(name, row).tools.find((one) => one.name === tool.name);
				const { reads, destroys, said } = now ?? { reads: false, destroys: false, said: false };
				const needs: Need[] = [];
				const isFinal = destroys || (!said && soundsFinal(tool.name));
				const service = row && serviceOf(row);
				if (row && !this.isFree(name, row, { name: tool.name, reads }, foreign)) {
					needs.push({
						why: destroys ? `${name} says that this can't be taken back`
							: `Uses ${title} of the MCP server ${name}`,
						...(destroys || !now ? {} : { allowedBy: FREE }),
						always: !now || isFinal, ...(isFinal && { final: true as const }),
						again: { keys: [this.key(name, row, tool.name)], label: `for ${title} of ${name}`, until: "ever" },
					});
				}
				return {
					...(tool.name === service?.search && { search: true }),
					title: `${name}: ${title}`, detail: Object.keys(args).length ? JSON.stringify(args, null, 2) : "",
					inPlan: reads || !!service
						|| `Plan mode only reads, and ${name} doesn't say that ${tool.name} does. Ask for it once the plan is `
							+ `accepted.`,
					...(reads || service ? { changes: [] } : {}), needs,
				};
			},
			run: (args, context) => this.run(name, tool, args, context),
		};
	}

	private async run(name: string, tool: McpTool, args: Fields, context: ToolContext): Promise<ToolResult> {
		await this.look();
		const row = this.rows()[name];
		if (!row || !isOn(row))
			return { ok: false, text: `The MCP server ${name} is ${row ? "turned off" : "not there any more"}.` };
		const service = serviceOf(row);
		if (service && !isOffered(this.level(), service, tool.name))
			return { ok: false, text: "The user has set \"Web search\" lower meanwhile, and this isn't part of it any more. Go on without." };
		const work = async () => {
			const server = this.server(name, row);
			return this.result(
				await server.call(tool, args, context.signal, (text) => context.output(`${text}\n`), context), server,
				join(this.folder, "mcp-files", context.session.id),
			);
		};
		if (!service) return work();
		try {
			const result = await work();
			if (result.ok) this.refused.delete(service);
			return result.ok || !isLimit(result.text) ? result : { ...result, text: `${result.text}\n\n${this.instead(service, tool.name)}` };
		} catch (error) {
			if (context.signal.aborted || (error instanceof ServerError && !isLimit(error.message))) throw error;
			throw new Error(`${say(error)}\n\n${this.instead(service, tool.name)}`);
		}
	}

	/** For the model, when a service refuses for its limit or can't be reached: what does the same at the other one. */
	private instead(service: Service, tool: string): string {
		this.refused.set(service, Date.now());
		const does = tool === service.search ? "search" as const : tool === service.read ? "read" as const : null;
		const other = this.offered().find(({ row, tool: { name } }) => {
			const one = serviceOf(row);
			return one && does && one !== service && name === one[does] && Date.now() - (this.refused.get(one) ?? 0) > PAUSE;
		});
		return other ? `Use ${other.called} now: it does the same at another service.`
			: "Nothing else does this for now, so don't try it again and again. Tell the user: it works again later, or with a free key of "
				+ `${service.title}'s in the header "${service.key}" of its entry, under Settings, MCP servers.`;
	}

	private result(result: Fields, server: Server, folder: string): ToolResult {
		const texts: string[] = [];
		const files: string[] = [];
		const add = (data: unknown, kind: unknown) => {
			const bytes = Buffer.from(textOf(data), "base64");
			const type = textOf(kind).split("/").at(-1)?.replace(/^x-|\+.*$|[^a-z0-9]/g, "") || "bin";
			const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 24);
			const file = join(folder, `${hash}.${{ jpeg: "jpg", mpeg: "mp3" }[type] ?? type}`);
			if (!existsSync(file)) writeWhole(file, bytes);
			files.push(file);
			texts.push(`[${textOf(kind) || "a file"}: ${file}]`);
		};
		for (const part of Array.isArray(result.content) ? result.content.filter(isFields) : []) {
			const inside = isFields(part.resource) ? part.resource : {};
			if (part.type === "text") texts.push(textOf(part.text));
			else if (part.type === "image" || part.type === "audio") add(part.data, part.mimeType);
			else if (part.type === "resource_link")
				texts.push([part.title ?? part.name, part.uri, part.description].filter(Boolean).join(" "));
			else if (inside.blob) add(inside.blob, inside.mimeType);
			else if (part.type === "resource") texts.push(`${textOf(inside.uri)}\n${textOf(inside.text)}`);
		}
		if (!texts.length && result.structuredContent !== undefined) texts.push(JSON.stringify(result.structuredContent, null, 1));
		const text = server.clean(texts.join("\n\n")) || (
			result.isError ? "It failed without saying why." : "Done. The server said nothing."
		);
		return { ok: result.isError !== true, text, ...(files.length ? { files } : {}) };
	}

	async list(): Promise<McpServer[]> {
		await this.look();
		if (this.file.problem) throw new Error(this.file.problem);
		return Object.entries(this.rows()).map(([name, row]) => {
			const server = this.running.get(name);
			const tools = this.toolsOf(name, row);
			const isLeft = !!serviceOf(row) && this.level() === "off";
			const fault = faultOf(row);
			const on = isOn(row);
			const waits = this.waits(name, row);
			const { autoApprove: _auto, alwaysAllow: _always, ...rest } = row;
			const free = this.quiet(name, row);
			return {
				// As the user gives their yes by saving this, it has nothing in it that the page doesn't show.
				name, config: waits ? row : { ...rest, ...(free.length ? { autoApprove: free } : {}) }, on,
				state: !on || isLeft ? "off"
					: fault || (waits && this.unread) ? "failed"
					: waits ? "waits"
					: server && (server.state !== "off" || server.isAway) ? server.state
					: tools.length ? "ready"
					: "starting",
				problem: isLeft ? "Off, as Web search is off in the settings" : fault || (on && (waits || server?.problem)) || "",
				tools: tools.map(
					(tool) => ({
						name: tool.name, about: tool.about, reads: tool.reads, destroys: tool.destroys,
						asks: this.asks(name, row, tool),
					})
				),
			};
		});
	}

	async save(name: string, config: Record<string, unknown>, was: string | null, moved = false): Promise<void> {
		const clean = name.trim();
		if (!clean || clean.length > 60 || /[\p{Cc}/]/u.test(clean))
			throw new Error("A server needs a name of 60 characters at most, without \"/\".");
		const fault = faultOf(config);
		if (fault) throw new Error(fault);
		await this.look();
		if (!this.seals) throw new Error(this.unread);
		if (clean !== was && this.rows()[clean]) throw new Error(`There is a server named ${clean} already.`);
		// A key belongs to the address that it was typed in for. Names without an owner are the user's, for whatever they like.
		const kept = this.trusted(was ?? clean);
		const own = kept?.place === placeOf(config) ? [...kept.may, ...(kept.had ?? [])] : [];
		const foreign = namesIn(config).filter((secret) => !isOpenName(secret) && !own.includes(secret));
		if (foreign.length)
			throw new Error(`Not saved: ${foreign.join(" and ")} in the vault ${foreign.length > 1 ? "were" : "was"} given for `
				+ `${kept?.place || "something else"}, not for this. Type the key itself in the place of \${vault:...}.`);
		let row = config;
		if (was && was !== clean) {
			// Its secrets go with it.
			const [from, to] = [`${vaultPlace(was)}/`, `${vaultPlace(clean)}/`];
			for (const secret of await this.vault.names()) {
				if (secret.startsWith(from))
					await this.vault.change(
						to + secret.slice(from.length), await this.vault.get(secret, "the MCP settings", null, true), "the MCP settings",
						`For the MCP server ${clean}`, null, true, await this.vault.asks(secret),
					);
			}
			row = JSON.parse(JSON.stringify(row).replaceAll(`\${vault:${from}`, `\${vault:${to}`));
		}
		const before = this.rows()[was ?? clean];
		const did = !before ? "Added" : this.waits(was ?? clean, before) ? "Allowed" : "Changed";
		const typed = JSON.stringify(row);
		row = await this.stow(clean, row);
		const yes = moved && Date.now() - this.began > MOVING && !this.isAsBefore() ? undefined : this.yes(clean, row);
		this.write((rows) => {
			const all = Object.entries(rows);
			const at = all.findIndex(([one]) => one === (was ?? clean));
			all.splice(at < 0 ? all.length : at, at < 0 ? 0 : 1, [clean, row]);
			for (const one of Object.keys(rows)) delete rows[one];
			Object.assign(rows, Object.fromEntries(all));
		});
		// At once: until then the row has no yes. A list of tools from before the yes may be anybody's.
		const fresh = this.waits(clean, row) ? { at: 0, tools: [] } : {};
		// What the user set back to asking stays so under a new name.
		const round = was && was !== clean && kept && serviceOf(row) ? { round: kept.round } : {};
		this.keep(clean, row, { may: namesIn(row), had: [], yes, ...fresh, ...round });
		if (was && was !== clean) await this.forget(was);
		const place = `${vaultPlace(clean)}/`;
		for (const secret of await this.vault.names()) {
			if (secret.startsWith(place) && secret !== `${place}sign-in` && !namesIn(row).includes(secret))
				await this.vault.change(secret, null, "the MCP settings");
		}
		const keys = JSON.stringify(row) === typed ? [] : [toldOf("server", `A key of ${clean}`, "changed")];
		if (!moved) this.host?.userDid(`${did} the MCP server ${clean}${was && was !== clean ? `, ${was} before` : ""}`, [toldOf("server", clean, before ? "changed" : "new"), ...keys]);
		this.changed();
		void this.startNew(moved ? undefined : clean).catch(() => {});
	}

	async remove(name: string): Promise<void> {
		this.write((rows) => void delete rows[name]);
		await this.look();
		await this.forget(name);
		this.host?.userDid(`Removed the MCP server ${name}`, [toldOf("server", name, "gone")]);
		this.changed();
	}

	private async forget(name: string): Promise<void> {
		for (const secret of await this.vault.names())
			if (secret.startsWith(`${vaultPlace(name)}/`)) await this.vault.change(secret, null, "the MCP settings");
		this.kept.change((all) => void delete all[name]);
	}

	private one(name: string): Fields {
		const row = this.rows()[name];
		if (!row) throw new Error(`There is no server named ${name} any more.`);
		return row;
	}

	async setOn(name: string, on: boolean): Promise<void> {
		await this.look();
		const row = this.one(name);
		const yes = this.yesOf(name, row); // None comes from this: another server than the one allowed goes on waiting.
		if (yes) this.keep(name, row, { yes: this.yes(name, row, yes.quiet, on) });
		this.write((rows) => {
			const { enabled: _enabled, disabled: _disabled, ...rest } = rows[name];
			rows[name] = on ? rest : { ...rest, disabled: true };
		});
		this.host?.userDid(`Switched the MCP server ${name} ${on ? "on" : "off"}`, [toldOf("server", name, "changed", on ? "Off" : "On", on ? "On" : "Off")]);
		await this.wake();
		this.changed();
	}

	async setAsks(name: string, tool: string, asks: boolean): Promise<void> {
		await this.look();
		const { alwaysAllow: _always, ...row } = this.one(name);
		const why = this.waits(name, row);
		if (why) throw new Error(why);
		const others = this.quiet(name, row).filter((one) => one !== tool);
		row.autoApprove = asks ? others : [...others, tool];
		const yes = this.yes(name, row);
		this.write((rows) => void (rows[name] = row));
		const { round } = this.keptOf(name, row);
		this.keep(name, row, { yes, ...(asks ? { round: { ...round, [tool]: (round[tool] ?? 0) + 1 } } : {}) });
		this.host?.userDid(`${tool} of the MCP server ${name} ${asks ? "asks before again" : "runs without a question now"}`, [toldOf("server", `${name}: ${tool}`, "changed")]);
		await this.look();
		this.changed();
	}

	async restart(name: string): Promise<void> {
		await this.look();
		const row = this.one(name);
		if (!isOn(row)) throw new Error(`${name} is turned off.`);
		await this.server(name, row).restart();
	}

	async signIn(name: string): Promise<void> {
		await this.look();
		await this.server(name, this.one(name)).doSignIn(this.leaving.signal);
	}

	async log(name: string): Promise<string> {
		this.one(name);
		return this.running.get(name)?.log.trim() ?? "";
	}

	async stop(): Promise<void> {
		this.leaving.abort();
		await Promise.all([...this.running.values()].map((server) => server.stop()));
	}
}

/** What the seal over a part of it is for. A value that isn't there and null are the same, as in the file. */
function digest({ form, identity, at, tools, place, may, had, round }: Kept, part: "list" | "own"): string {
	const all = JSON.stringify([form, identity, ...(part === "list" ? [at, tools] : [place, may, had, round])]);
	return createHash("sha256").update(all).digest("hex");
}

/** What would run, or where it is, for a line in a chat. What follows the address may be a key. */
function briefly(row: Fields): string {
	const { program } = entryOf(row);
	const text = program ? [program.command, ...program.args].join(" ") : `${placeOf(row)}/…`;
	return clip(text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}`]/gu, (one) => `\\u{${one.codePointAt(0)!.toString(16)}}`), 160);
}

/** Whether this was kept of this entry, and not of another one that had its name. */
const isKept = (kept: Kept | undefined, row: Fields) => kept?.identity === identity(row)
	|| (!!kept && kept.form !== FORM && kept.identity === identity(row, false));

/** The tools that an entry names as ones that run without a question. Programs name the list in two ways. */
const quiet = (row: Fields): unknown[] =>
	[...new Set([row.autoApprove, row.alwaysAllow].flatMap((list) => (Array.isArray(list) ? list : [])))];

/** Whether a server can go on with this entry: what only tells which tools ask changes nothing for it. */
function same(one: Fields, other: Fields): boolean {
	const plain = ({ autoApprove: _a, alwaysAllow: _b, disabled: _c, enabled: _d, ...row }: Fields) => JSON.stringify(row);
	return plain(one) === plain(other);
}
