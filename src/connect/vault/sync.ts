/**
 * The sync of the vault with the Windows app, at the user's click. This side tells what is there, by marks that say equal from different and
 * by what stands open, and then does what the user said yes to over there. It compares nothing and asks nothing, but it goes by its own list:
 * nothing is given or taken that didn't stand in it. The two talk over the standard input and output of the installed program, one JSON object
 * a line. Values are in memory only while they are on their way, and no error has one in it.
 */

import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { type Host, providerSecret, SECRET_FIELDS, type SecretKind, type Told, type VaultSync } from "../../api";
import { windowsApp } from "../../net";
import { clip, type Fields, isFields, plainEnvironment, say, textOf, toldOf } from "../util";
import { type Entry, fieldsAfter, KINDS, openOf, ownerOf } from "./entries";
import type { Kept, Raw, VaultStore } from "./store";

const WHO = "the Windows app, by a sync";
const CHANGED = "It changed meanwhile. Sync again.";
const ODD = "The Windows app said something that this Arbor doesn't understand. Are both up to date?";
const LONGEST = 4 * 2 ** 20; // Of a line. What this side sends stays below 4,000,000, however the other one counts.
const FULL = 3_500_000; // Of the entries in one line.
/** Until it says its first word, for which it may have to start, and then all in all. It ends by itself a little before. */
const PATIENCE = { first: 60_000, all: 610_000 };
const TOLD = 10 * 60_000;

type State = Awaited<ReturnType<VaultSync["state"]>>;
type Server = Awaited<ReturnType<Host["keyed"]>>[number];
/** Only a test gives another one: whoever could name it would get the secrets. */
export type App = () => Promise<{ file: string; cwd: string; args?: string[] } | string>;

/** Tells whether two entries are the same without what is in them. Both programs make it in just this way. */
export function markOf(salt: string, { kind, fields }: Pick<Entry, "kind" | "fields">): string {
	const kept = Object.keys(fields).filter((field) => fields[field]).sort().map((field) => [field, fields[field]]);
	return createHmac("sha256", Buffer.from(salt, "hex")).update(JSON.stringify([kind, kept])).digest("hex");
}

/** Whether it is the user's own. Of all others the other side doesn't even hear the name. */
const mayGo = (name: string) => /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(name) && ownerOf(name) === "user" && !/(^|\/)sign-in$/.test(name);
const odd = (): never => {
	throw new Error(ODD);
};
const listIn = <T>(value: unknown, isOne: (one: unknown) => one is T): T[] => (value === undefined ? [] : Array.isArray(value) && value.every(isOne) ? value : odd());
const isText = (value: unknown): value is string => typeof value === "string";

/** Each whole line. One that breaks off is none. */
async function* linesOf(bytes: AsyncIterable<Buffer>): AsyncGenerator<Fields, null> {
	let begun: Buffer[] = [];
	let size = 0;
	for await (const chunk of bytes) {
		let from = 0;
		for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, from)) {
			const line = Buffer.concat([...begun, chunk.subarray(from, end)]);
			[begun, size, from] = [[], 0, end + 1];
			let value: unknown;
			try {
				value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line));
			} catch {} // What it says of a broken one has a piece of the line in it.
			yield isFields(value) ? value : odd();
		}
		begun.push(chunk.subarray(from));
		size += chunk.length - from;
		if (size > LONGEST) odd();
	}
	return null;
}

/** What one sync knows. */
class Work {
	/** Each entry as the other side was told of it, without its values. */
	private readonly listed = new Map<string, { state: string; label: string }>();
	private readonly unreadable: string[] = [];
	private servers: Server[] = [];
	readonly failed: { label: string; why: string }[] = [];
	readonly did: Told[] = [];

	/** `rest`: before each entry, so that the program goes on beside it; fails once the sync is over. */
	constructor(private readonly raw: Raw, private readonly host: Host, private readonly salt: string, private readonly rest: () => Promise<unknown>) {}

	private state = (entry: Kept | null) => (entry ? JSON.stringify([markOf(this.salt, entry), entry.label, entry.ask]) : "");
	private serverOf = (name: string) => this.servers.find(({ id }) => name === providerSecret(id, "key"));

	async list(): Promise<object> {
		this.servers = await this.host.keyed();
		const entries: object[] = [];
		for (const name of this.raw.names()) {
			const server = this.serverOf(name);
			if (!mayGo(name) && !server?.has) continue;
			try {
				const entry = server?.strange ? null : this.raw.read(name);
				// Half an emoji: the other side can't read it, and mending it would change a password.
				if (!entry || !Object.values(entry.fields).every((value) => value.isWellFormed())) throw new Error();
				const { label, kind, ask, changed } = entry;
				this.listed.set(name, { state: this.state(entry), label });
				entries.push({ name, label, kind, open: openOf(entry), ask, changed, mark: markOf(this.salt, entry) });
			} catch {
				this.unreadable.push(name);
			}
		}
		return { do: "list", entries, servers: this.servers.map(({ id, address }) => ({ id, address })), unreadable: this.unreadable };
	}

	/** The rest counts when one fails. */
	async take(told: Fields): Promise<object> {
		const failed = new Map<string, string>();
		const marks = new Map<string, string>();
		const entries: object[] = [];
		let size = 0;
		const tryTo = async (name: string, label: string | undefined, work: () => Promise<void> | void) => {
			await this.rest();
			try {
				await work();
			} catch (error) {
				const why = say(error);
				failed.set(name, why);
				this.failed.push({ label: clip(this.listed.get(name)?.label ?? label ?? name, 120), why });
			}
		};
		const [give, remove] = [listIn(told.give, isText), listIn(told.remove, isText)];
		const put = listIn(told.put, (one): one is Fields & { name: string } => isFields(one) && isText(one.name));
		for (const name of give) await tryTo(name, undefined, async () => {
			const server = this.known(name) && this.serverOf(name);
			const now = server && (await this.host.keyed()).find(({ id }) => id === server.id);
			if (server && (now?.address !== server.address || now.strange)) throw new Error(CHANGED);
			const { label, kind, fields, ask } = this.same(name)!;
			const entry = { name, label, kind, fields, ask };
			const more = Buffer.byteLength(JSON.stringify(entry));
			if (size + more > FULL) throw new Error("It is too large for a sync.");
			size += more;
			entries.push(entry);
			this.raw.gave(name);
		});
		try {
			for (const one of put) await tryTo(one.name, textOf(one.label) || undefined, async () => {
				await this.write(one.name, this.entryIn(one));
				marks.set(one.name, markOf(this.salt, this.raw.read(one.name)!));
			});
			for (const name of remove) await tryTo(name, undefined, () => this.write(name, this.known(name) && null));
		} finally {
			if (put.length || remove.length) this.raw.done();
		}
		return { do: "took", id: told.id, entries, marks: Object.fromEntries(marks), failed: Object.fromEntries(failed) };
	}

	private known(name: string): true {
		if (this.listed.has(name)) return true;
		throw new Error("It didn't stand in the list of this sync.");
	}

	/** As it is now, which is how it was listed; null when it wasn't there. */
	private same(name: string): Kept | null {
		const now = this.raw.read(name);
		if (this.state(now) !== (this.listed.get(name)?.state ?? "")) throw new Error(CHANGED);
		return now;
	}

	/** Goes through what an entry goes through that the user types in. */
	private entryIn({ name, label, kind, fields, ask }: Fields & { name: string }): Entry {
		const server = this.serverOf(name);
		if (!server && !mayGo(name)) throw new Error("Arbor keeps no entry of the user's under this name.");
		if (this.unreadable.includes(name)) throw new Error("There is one of this name that can't be opened.");
		if (!isText(kind) || !Object.hasOwn(SECRET_FIELDS, kind) || (server && kind !== "key")) throw new Error("It is of a kind that can't be kept here.");
		if (!isFields(fields) || !Object.values(fields).every(isText)) throw new Error("Its fields can't be read.");
		const given = fields as Record<string, string>;
		const kept = fieldsAfter(kind as SecretKind, {}, server ? { value: (given.value ?? "").trim() } : given);
		// Without a word on it a card asks, as any new one does.
		const asks = server || kind === "note" || typeof ask !== "boolean" ? undefined : ask;
		return { kind: kind as SecretKind, label: textOf(label).trim() || name, fields: kept, ...(asks !== undefined && { ask: asks }) };
	}

	private async write(name: string, entry: Entry | null): Promise<void> {
		let before: Kept | null = null;
		const write = () => this.raw.alone(() => {
			before = this.same(name);
			if (before && entry && before.kind !== entry.kind) throw new Error(`Here it is ${KINDS[before.kind]}.`);
			this.raw.write(name, entry && (before?.ask ? { ...entry, ask: true } : entry)); // The switch is never turned off from there.
		});
		const server = this.serverOf(name);
		if (server) await this.host.setKey(server.id, server.address, !!entry, write);
		else write();
		const label = entry?.label ?? this.listed.get(name)?.label ?? name;
		this.did.push(toldOf("setting", label, !entry ? "gone" : before ? "changed" : "new"));
		if (entry) this.listed.set(name, { state: this.state(this.raw.read(name)), label });
		else this.listed.delete(name);
	}
}

/** Under the vault's heading nobody knows what "this" is. */
const asked = (why: string): string => why.replace(/^This /, "A sync ");

export class Sync implements VaultSync {
	private host: Host | null = null;
	private now: State["now"] = null;
	private last: State["last"] = null;
	private stop: (why: string) => void = () => {};
	private runs: Promise<void> = Promise.resolve();

	constructor(private readonly vault: VaultStore, private readonly version = "", private readonly app: App = () => windowsApp(), private readonly patience = PATIENCE) {}

	begin(host: Host): void {
		this.host = host;
	}

	state = async (): Promise<State> => {
		const app = await this.app();
		return { can: !isText(app), why: isText(app) ? asked(app) : "", now: this.now, last: this.last };
	};

	start = async (): Promise<void> => {
		if (!this.host || this.now) throw new Error("A sync is running already.");
		this.last = null;
		this.set({ step: "starts", number: "" });
		this.runs = this.run(this.host);
	};

	cancel = async (): Promise<void> => this.stop("");
	seen = async (says: string): Promise<void> => void (this.last?.says === says && (this.last = null));

	/** Arbor ends. */
	async close(): Promise<void> {
		this.stop("");
		await this.runs;
	}

	private set(now: State["now"], last = this.last): void {
		[this.now, this.last] = [now, last];
		this.host?.tell({ type: "changed", what: "vault" });
	}

	/** Never fails: what came of it is in `last`. */
	private async run(host: Host): Promise<void> {
		let work: Work | null = null;
		let last: State["last"];
		const over = new Promise<never>((_, fail) => (this.stop = (why) => fail(new Error(why))));
		over.catch(() => {});
		try {
			const says = await this.talk(host, over, (begun) => (work = begun));
			last = { says, bad: false, failed: [] };
		} catch (error) {
			const why = say(error);
			const did = (work as Work | null)?.did.length ? "What was synced before stays so." : "";
			last = why || did ? { says: [why || "The sync was cancelled.", did].filter(Boolean).join(" "), bad: !!why, failed: [] } : null;
		}
		const { did = [], failed = [] } = (work as Work | null) ?? {};
		if (last) last.failed = failed;
		if (did.length) host.userDid("Synced the vault with the Windows app", did);
		this.stop = () => {};
		this.set(null, last);
		setTimeout(() => this.last === last && last && this.set(this.now, null), TOLD).unref();
	}

	/** Gives what the other side says at the end. `over` fails when the user or the time ends it. */
	private async talk(host: Host, over: Promise<never>, began: (work: Work) => void): Promise<string> {
		// First of all: without the vault there is no list, and nothing is started.
		const raw = await Promise.race([over, this.vault.raw(WHO)]);
		const app = await Promise.race([over, this.app()]);
		if (isText(app)) throw new Error(asked(app));
		const child = spawn(app.file, [...(app.args ?? []), "--vault-sync"], { cwd: app.cwd, env: plainEnvironment(), windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
		child.on("error", () => this.stop("The Windows app couldn't be started."));
		child.stdin.on("error", () => {}); // It is gone: its output ends as well.
		let timer = setTimeout(() => this.stop("The Windows app didn't answer."), this.patience.first);
		try {
			const lines = linesOf(child.stdout);
			const next = async (): Promise<Fields> => (await Promise.race([over, lines.next()])).value
				?? Promise.reject(new Error("The Windows app was gone before the sync was done."));
			const send = (what: object) => {
				// In a label or a reason half an emoji may be mended. A field never has one: see `list`.
				const line = Buffer.from(`${JSON.stringify(what, (_, value) => (isText(value) ? value.toWellFormed() : value))}\n`);
				if (line.length > 4_000_000) throw new Error("There is too much in the vault for a sync.");
				child.stdin.write(line);
			};
			/** Its last word, or null for any other. */
			const endOf = ({ do: does, says, error }: Fields) => {
				if (does !== "end") return null;
				if (error) throw new Error(clip(textOf(error), 500) || ODD);
				return clip(textOf(says), 500) || "The sync is done.";
			};
			send({ do: "hello", version: 1, arbor: this.version });
			const first = await next();
			const refused = endOf(first);
			if (refused) return refused;
			const number = textOf(first.number);
			const salt = textOf(first.salt);
			if (first.do !== "number" || first.version !== 1 || !/^\d{4,8}$/.test(number) || !/^[\da-f]{64}$/i.test(salt)) odd();
			clearTimeout(timer);
			timer = setTimeout(() => this.stop("The sync took longer than ten minutes, so it was ended."), this.patience.all);
			const work = new Work(raw, host, salt, () => Promise.race([over, new Promise((done) => setImmediate(done))]));
			began(work);
			send(await Promise.race([over, work.list()]));
			for (;;) {
				this.set({ step: "asks", number });
				const told = await next();
				const end = endOf(told);
				if (end) return end;
				if (told.do !== "take") odd();
				this.set({ step: "works", number });
				send(await work.take(told));
			}
		} finally {
			clearTimeout(timer);
			child.stdin.destroy();
			child.stdout.destroy();
			child.kill(); // It alone: the app with the window, which it may have started, stays open.
		}
	}
}
