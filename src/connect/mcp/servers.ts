/**
 * All MCP servers: `mcp.json` in Arbor's folder, in the usual form, and beside it what is kept of each, above all its list of
 * tools. With it a chat has the same tools before a server is up, and a server starts when it is first called.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Check, Host, McpServer, McpServers, Need, SessionInfo, Tool, ToolContext, ToolResult } from "../../api";
import { type Fields, isFields, JsonFile, say, textOf, writeWhole } from "../util";
import type { VaultStore } from "../vault/store";
import { isOpenName } from "../vault/tools";
import type { McpTool } from "./client";
import { faultOf, identity, isOn, namesIn, placeOf, stowed } from "./entry";
import { soundsFinal, toolName, vaultPlace } from "./names";
import { Server } from "./server";

/** What Arbor comes with: the web search of Exa, which needs no key. */
export const FIRST = {
	exa: { type: "streamableHttp", url: "https://mcp.exa.ai/mcp", autoApprove: ["web_search_exa", "web_fetch_exa"] },
};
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
	round: Record<string, number>; // How often the user had a tool ask again: a lasting yes counts for one round.
	yes?: string; // A `Yes`, sealed: whoever writes a row into the file can't write this beside it.
}

/** The user's yes to a server: to what it is, and to the tools that run without a question. */
interface Yes { is: string; quiet: unknown[] }

/** So long after the first start of an Arbor that asks for a yes, what comes from the Arbor before has the user's. */
const MOVING = 15 * 60_000;

export class Servers implements McpServers {
	private readonly file: JsonFile;
	private readonly kept: JsonFile;
	private readonly running = new Map<string, Server>();
	private host: Host | null = null;
	private tidying: Promise<void> = Promise.resolve();
	private readonly leaving = new AbortController();
	private readonly yeses = new Map<string, { sealed: string; yes: Yes | null }>();
	private unread = "They weren't looked at yet."; // Why the yeses aren't known; empty when they are.
	private began = 0; // When the first Arbor started that asks for a yes.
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

	/** Makes the file the first time. Who had an Arbor before gets their own Exa from there, or none when they took it out. */
	private begin(): void {
		if (this.file.there) return;
		const had = existsSync(this.before) && readdirSync(this.before).some((name) => name.endsWith("_mcp_settings.json"));
		this.file.change((file) => void (file.mcpServers = had ? {} : FIRST));
	}

	private rows(): Record<string, Fields> {
		const { mcpServers } = this.file.read();
		return Object.fromEntries(
			Object.entries(isFields(mcpServers) ? mcpServers : {}).filter((row): row is [string, Fields] => isFields(row[1]))
		);
	}

	private keptOf(name: string, row: Fields): Kept {
		const { [name]: kept } = this.kept.read() as Record<string, Kept>;
		const now = identity(row);
		if (!isKept(kept, row)) {
			const had = kept?.place === placeOf(row) ? [...new Set([...kept.may, ...(kept.had ?? [])])] : [];
			return { identity: now, at: 0, tools: [], may: [], had, round: kept?.round ?? {}, yes: kept?.yes };
		}
		return { ...kept, identity: now, ...((kept.form ?? 0) < 2 ? { at: 0, tools: [] } : {}) };
	}

	private keep(name: string, row: Fields, change: Partial<Kept>): void {
		this.kept.change((all) => {
			all[name] = { ...this.keptOf(name, row), form: FORM, place: placeOf(row), ...change };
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
			const kept = this.kept.read() as Record<string, Kept>;
			const old = Object.entries(this.rows()).filter(([name, row]) => kept[name]?.at && isKept(kept[name], row));
			await this.tidy().catch(() => {}); // Then they stand there for now.
			await this.learn(old.map(([name]) => name)).then(() => (this.unread = ""), (error) => (this.unread = say(error)));
		}).catch(() => {}));
		const rows = this.rows();
		for (const [name, server] of this.running) {
			const row = rows[name];
			if (row && isOn(row) && same(row, server.row)) continue;
			this.running.delete(name);
			void server.stop();
		}
	}

	/** Reads the user's yeses. `old`: what ran before Arbor asked for one has it already. */
	private async learn(old: string[]): Promise<void> {
		this.began ||= await this.vault.once("mcp", async () => {
			for (const name of old) this.keep(name, this.rows()[name], { yes: await this.seal(name, this.rows()[name]) });
		});
		const kept = this.kept.read() as Record<string, Kept>;
		for (const name of Object.keys(this.rows())) {
			const sealed = textOf(kept[name]?.yes);
			if (this.yeses.get(name)?.sealed === sealed) continue;
			const yes = sealed && await this.vault.unsealed(`mcp ${name}`, sealed);
			this.yeses.set(name, { sealed, yes: yes ? JSON.parse(yes) as Yes : null });
		}
	}

	private seal(name: string, row: Fields): Promise<string> {
		return this.vault.sealed(`mcp ${name}`, JSON.stringify({ is: identity(row), quiet: quiet(row) } satisfies Yes));
	}

	/** The user's yes to just this server under this name. The one that Arbor comes with needs none. */
	private yesTo(name: string, row: Fields): Yes | null {
		const now = identity(row);
		const yes = this.yeses.get(name)?.yes;
		if (yes?.is === now) return yes;
		return now === identity(FIRST.exa) ? { is: now, quiet: FIRST.exa.autoApprove } : null;
	}

	/** Why it may not be started now, nor asked anything; empty when it may. */
	private waits(name: string, row: Fields): string {
		if (this.yesTo(name, row)) return "";
		return this.unread ? `Whether you allowed it can't be read: ${this.unread}`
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
			this.host?.note(id, why);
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

	/** Starts what has no list of tools yet, or an old one. */
	private async startNew(): Promise<void> {
		await this.look();
		for (const [name, row] of Object.entries(this.rows())) {
			if (!isOn(row) || faultOf(row) || this.waits(name, row) || this.running.get(name)?.state === "signIn") continue;
			const { at } = this.keptOf(name, row);
			// Nobody has asked for the server that Arbor comes with: without a network a new user sees no error.
			const quiet = !at && name in FIRST && identity(row) === identity(FIRST.exa);
			if (Date.now() - at > FRESH) void this.server(name, row).ready(null, quiet).catch(() => {});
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
			secret: async (secret, session) => {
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
				const value = await this.vault.get(secret, who, session);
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

	/** For a chat: every tool of every server that is on, from the kept lists. */
	tools(_session: SessionInfo): Tool[] {
		void this.wake();
		const taken = new Set<string>();
		// As long as the yeses aren't known, what is kept is offered: a call looks once more.
		const on = Object.entries(this.rows()).filter(([name, row]) => isOn(row) && (this.unread || !this.waits(name, row)));
		return on.flatMap(([name, row]) => this.keptOf(name, row).tools.map((tool) => {
			const called = toolName(name, tool.name, (one) => taken.has(one));
			taken.add(called);
			return this.tool(called, name, tool);
		}));
	}

	private asks(name: string, row: Fields, tool: McpTool): boolean {
		if (tool.reads || this.quiet(name, row).includes(tool.name)) return false;
		const key = this.key(name, row, tool.name);
		return !this.host?.sessions().some(({ id }) => this.host?.allowed(id, key));
	}

	private key(name: string, row: Fields, tool: string): string {
		const round = this.keptOf(name, row).round[tool] ?? 0;
		// With what the server is: a yes doesn't pass to another one that gets the same name.
		return `mcp:${name}@${identity(row)}/${tool}${round ? `#${round}` : ""}`;
	}

	private tool(called: string, name: string, tool: McpTool): Tool {
		const title = tool.title || tool.name;
		const { properties } = tool.schema;
		return {
			name: called, about: tool.about || title,
			schema: isFields(properties) ? tool.schema : { ...tool.schema, properties: {} }, kind: "mcp",
			check: (args, { foreign }): Check => {
				const row = this.rows()[name];
				const needs: Need[] = [];
				// `autoApprove` is the user's word for what they ask themselves. It isn't one for what words from elsewhere want.
				if (row && !tool.reads && (foreign || !this.quiet(name, row).includes(tool.name))) {
					needs.push({
						why: tool.destroys ? `${name} says that this can't be taken back`
							: `Uses ${title} of the MCP server ${name}`,
						...(tool.destroys ? {} : { allowedBy: FREE }),
						always: tool.destroys || (!tool.said && soundsFinal(tool.name)),
						again: { keys: [this.key(name, row, tool.name)], label: `for ${title} of ${name}`, until: "ever" },
					});
				}
				return {
					title: `${name}: ${title}`, detail: Object.keys(args).length ? JSON.stringify(args, null, 2) : "",
					inPlan: tool.reads
						|| `Plan mode only reads, and ${name} doesn't say that ${tool.name} does. Ask for it once the plan is `
							+ `accepted.`,
					...(tool.reads ? { changes: [] } : {}), needs,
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
		const server = this.server(name, row);
		return this.result(
			await server.call(tool, args, context.signal, (text) => context.output(`${text}\n`), context.session.id), server,
			join(this.folder, "mcp-files", context.session.id),
		);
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
			const { tools } = this.keptOf(name, row);
			const fault = faultOf(row);
			const on = isOn(row);
			const waits = this.waits(name, row);
			const { autoApprove: _auto, alwaysAllow: _always, ...rest } = row;
			const free = this.quiet(name, row);
			return {
				// As the user gives their yes by saving this, it has nothing in it that the page doesn't show.
				name, config: waits ? row : { ...rest, ...(free.length ? { autoApprove: free } : {}) }, on,
				state: !on ? "off"
					: fault || (waits && this.unread) ? "failed"
					: waits ? "waits"
					: server && (server.state !== "off" || server.isAway) ? server.state
					: tools.length ? "ready"
					: "starting",
				problem: fault || (on && (waits || server?.problem)) || "",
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
		if (clean !== was && this.rows()[clean]) throw new Error(`There is a server named ${clean} already.`);
		// A key belongs to the address that it was typed in for. Names without an owner are the user's, for whatever they like.
		const { [was ?? clean]: kept } = this.kept.read() as Record<string, Kept | undefined>;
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
						to + secret.slice(from.length), await this.vault.get(secret, "the MCP settings"), "the MCP settings",
						`For the MCP server ${clean}`,
					);
			}
			row = JSON.parse(JSON.stringify(row).replaceAll(`\${vault:${from}`, `\${vault:${to}`));
		}
		row = await this.stow(clean, row);
		const yes = moved && Date.now() - this.began > MOVING ? undefined : await this.seal(clean, row);
		this.write((rows) => {
			const all = Object.entries(rows);
			const at = all.findIndex(([one]) => one === (was ?? clean));
			all.splice(at < 0 ? all.length : at, at < 0 ? 0 : 1, [clean, row]);
			for (const one of Object.keys(rows)) delete rows[one];
			Object.assign(rows, Object.fromEntries(all));
		});
		// At once: until then the row has no yes. A list of tools from before the yes may be anybody's.
		const fresh = this.waits(clean, row) ? { at: 0, tools: [] } : {};
		this.keep(clean, row, { may: namesIn(row), had: [], yes, ...fresh });
		if (was && was !== clean) await this.forget(was);
		const place = `${vaultPlace(clean)}/`;
		for (const secret of await this.vault.names()) {
			if (secret.startsWith(place) && secret !== `${place}sign-in` && !namesIn(row).includes(secret))
				await this.vault.change(secret, null, "the MCP settings");
		}
		this.changed();
		void this.wake();
	}

	async remove(name: string): Promise<void> {
		this.write((rows) => void delete rows[name]);
		await this.look();
		await this.forget(name);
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
		this.one(name);
		this.write((rows) => {
			const { enabled: _enabled, disabled: _disabled, ...row } = rows[name];
			rows[name] = on ? row : { ...row, disabled: true };
		});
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
		const yes = await this.seal(name, row);
		this.write((rows) => void (rows[name] = row));
		const { round } = this.keptOf(name, row);
		this.keep(name, row, { yes, ...(asks ? { round: { ...round, [tool]: (round[tool] ?? 0) + 1 } } : {}) });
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
