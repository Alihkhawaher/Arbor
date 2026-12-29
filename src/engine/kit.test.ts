/** An engine with a made-up model, tools and pages, for the tests of this folder. */

import { expect } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
	applyChange,
	type Chat,
	type Check,
	type Checkpoints,
	type Engine,
	type Event,
	type Host,
	type Item,
	type NewSession,
	type Secrets,
	type SessionInfo,
	type Tool,
	type ToolContext,
	type ToolItem,
} from "../api";
import { type MadeUpModels, madeUpModels, madeUpSecrets, MODEL, PROVIDER, tempFolder } from "../testing";
import { type EngineParts, openEngine } from "./index";
import type { Source } from "./engine";
import { patience } from "./servers";

Object.assign(patience, { first: 2, longest: 5, loads: 2, stop: 60 });

/** How long a test waits at most; more where real programs run, which a busy computer starts slowly. */
export const limit = { ms: 3_000 };
export const until = async (what: () => unknown, ms = limit.ms) => {
	for (const end = Date.now() + ms; !(await what()); ) {
		if (Date.now() > end) throw new Error(`It didn't come: ${what}`);
		await new Promise((done) => setTimeout(done, 2));
	}
};
export const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export const fails = async (work: Promise<unknown>, words: string) => {
	const message = await work.then(() => "It worked.", (error: Error) => error.message);
	expect(message).toContain(words);
};

/** A tool that does nothing unless it is told what. */
export function tool(
	name: string,
	fields: Partial<Omit<Tool, "check">> & { check?: Partial<Check> | Tool["check"] } = {},
): Tool & { ran: Record<string, unknown>[] } {
	const ran: Record<string, unknown>[] = [];
	const { check, run, ...others } = fields;
	return {
		name, about: `Does ${name}.`, schema: { type: "object", properties: { path: { type: "string" } } }, kind: "read", ran,
		check: typeof check === "function" ? check : () => ({ title: name, inPlan: true, changes: [], ...check }),
		async run(args, context) {
			ran.push(args);
			return run ? run(args, context) : { ok: true, text: `${name} is done` };
		},
		...others,
	};
}

const BACK = { stayed: [], changed: [], mark: "" };

export interface Kit {
	engine: Engine; backend: Engine["backend"]; models: MadeUpModels; events: Event[]; data: string; folder: string; host: Host;
	vault: Map<string, string>;
	/** What was asked of the checkpoints. */
	copies: string[];
	ended: { id: string; items: Item[] }[];
	start(message?: string, session?: NewSession): Promise<string>;
	info(id: string): Promise<SessionInfo>;
	rests(id: string): Promise<SessionInfo>;
	/** A page that has this chat open and knows only what the events say. */
	page(id: string): Promise<Chat>;
	/** Its rows in short. */
	rows(id: string): Promise<string[]>;
	tools(id: string): Promise<ToolItem[]>;
	/** The first call that waits for the user. */
	waits(id: string): Promise<ToolItem>;
}

const open: Kit[] = [];

/**
 * Closes what a test opened, and looks whether every page has what is on the disk. Each file with tests has to give it to
 * `afterEach` itself: from here it would count only for the first file that loads this one.
 */
export async function end() {
	for (const { engine } of open.splice(0)) await engine.close();
}

export async function kit(
	turns: Parameters<typeof madeUpModels>[0] = [], tools: Tool[] = [],
	more: Partial<Omit<EngineParts, "checkpoints" | "secrets">> & { checkpoints?: Partial<Checkpoints>; secrets?: Partial<Secrets>; source?: Partial<Source>; models?: MadeUpModels; context?: number } = {},
): Promise<Kit> {
	const { source, context, checkpoints: copied, secrets, ...parts } = more;
	const data = parts.data ?? join(tempFolder(), "data");
	mkdirSync(data, { recursive: true });
	const models = more.models ?? madeUpModels(turns);
	if (context !== undefined) models.list = async () => [{ ...MODEL, context }];
	const vault = new Map<string, string>();
	const copies: string[] = [];
	const ended: Kit["ended"] = [];
	const checkpoints: Checkpoints = {
		make: async (_, item) => (copies.push(`make ${item}`), null),
		restore: async (_, item) => (copies.push(`restore ${item}`), BACK),
		undo: async () => (copies.push("undo"), BACK),
		look: async () => BACK,
		forget: async (id) => void copies.push(`forget ${id}`),
		changedIn: async () => null,
		bringBack: async () => ({ can: false, says: "", change: "" }),
		...copied,
	};
	let host: Host | undefined;
	const engine = await openEngine({
		data, models, checkpoints,
		secrets: { ...madeUpSecrets(vault), ...secrets },
		sources: [
			{
				tools: () => tools,
				turnEnded: ({ id }, items) => void ended.push({ id, items }),
				...source,
				start: (given) => ((host = given), source?.start?.(given)),
			},
		],
		...parts,
	});
	const { backend } = engine;
	const events: Event[] = [];
	const pages: { chat: Chat; missed: boolean }[] = [];
	engine.listen((event) => {
		const plain = JSON.parse(JSON.stringify(event)) as Event;
		events.push(plain);
		if (plain.type !== "chat") return;
		for (const page of pages)
			if (page.chat.session === plain.session && !applyChange(page.chat, plain.rev, plain.change)) page.missed = true;
	});
	const close = engine.close.bind(engine);
	let closed = false;
	engine.close = async () => {
		if (closed) return;
		closed = true;
		await close();
		// A page knows nothing of what another engine does with its chat after this one is closed.
		for (const { chat, missed } of pages) {
			const known = (await backend.sessions()).some(({ id }) => id === chat.session);
			if (!known || missed) continue;
			const { items } = await backend.open(chat.session);
			expect(chat.items.slice(-items.length)).toEqual(items);
			expect(chat.items.map(({ id }) => id)).toEqual(chat.items.map(({ id }) => id).toSorted((a, b) => a - b));
		}
	};
	const folder = tempFolder();
	if (!(await backend.providers()).length) {
		await backend.saveProvider({ ...PROVIDER, id: "" }, {});
		await backend.models(PROVIDER.id, true);
	}
	const info = async (id: string) => {
		const found = (await backend.sessions()).find((one) => one.id === id);
		if (!found) throw new Error(`No session ${id}`);
		return found;
	};
	const made: Kit = {
		engine, backend, models, events, data, folder, vault, copies, ended, info, host: host as unknown as Host,
		async start(message, session = {}) {
			const { id } = await backend.create({ folder, ...session });
			await made.page(id);
			if (message) await backend.send(id, { text: message, files: [] });
			return id;
		},
		async rests(id) {
			await until(async () => ["idle", "failed"].includes((await info(id)).state));
			return info(id);
		},
		async page(id) {
			const chat = JSON.parse(JSON.stringify(await backend.open(id))) as Chat;
			pages.push({ chat, missed: false });
			return chat;
		},
		async rows(id) {
			return (await backend.open(id)).items.map((item) => {
				if (item.type === "tool") return `${item.tool} ${item.state}: ${item.output}`;
				return `${item.type}: ${item.type === "compacted" ? item.summary : item.text}`;
			});
		},
		tools: async (id) => (await backend.open(id)).items.filter((item) => item.type === "tool"),
		async waits(id) {
			let found: ToolItem | undefined;
			await until(async () => (found = (await made.tools(id)).find(({ state }) => state === "waits")));
			return found as ToolItem;
		},
	};
	open.push(made);
	return made;
}

/** Never settles, until the stop. */
export const forever = ({ signal }: ToolContext) =>
	new Promise<never>((_, fail) => signal.addEventListener("abort", () => fail(new Error("stopped")), { once: true }));
export const yes = { type: "approval", yes: true, again: false, words: "" } as const;
export const always = { ...yes, again: true } as const;
