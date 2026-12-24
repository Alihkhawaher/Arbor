/** A session as this page holds it: its items, kept up to date by the program's events, and the rows they are shown in. */

import { applyChange, type Chat, type Event, type Item, type Live, type NoteItem, type ToolItem } from "../../api";
import { arbor, say } from "../program";
import { useEffect, useMemo, useStore } from "../view";
import { holderOf } from "./pieces";

/** One row: an item, or several reads in a row. */
export interface Shown {
	key: string;
	items: Item[];
	/** The trunk begins, or ends, here. */
	first: boolean;
	last: boolean;
	/** It may still get longer. */
	grows: boolean;
	/** The oldest question that is open: the keys are for it. */
	asks: boolean;
	/** The failure at the end of the chat. */
	fails: boolean;
}

export const waiting = (item: Item): item is ToolItem => item.type === "tool" && item.state === "waits" && item.ask !== null;
/** Why the last turn failed, when nothing but notes came after it: from there it can go on. */
export function failureOf(items: readonly Item[]): NoteItem | undefined {
	const last = items.findLast((item) => item.type !== "note" || item.level === "error");
	return last?.type === "note" ? last : undefined;
}
const isRead = (item: Item) => item.type === "tool" && item.kind === "read" && item.state === "done" && !item.files.length;
/** What stands on the trunk; a message stands between two of them. */
const isStep = (item: Item | undefined) => item !== undefined && item.type !== "message";

/**
 * The rows for these items. A row that says the same as before is the same object, so it isn't drawn again. `keys`: whether the
 * keys are for the question now.
 */
export function rowsOf(items: readonly Item[], working: boolean, before: Map<string, Shown>, keys = true): Shown[] {
	const rows: Shown[] = [];
	const asking = items.find(waiting);
	const failure = failureOf(items);
	for (let at = 0; at < items.length; at++) {
		const from = at;
		if (isRead(items[at])) while (at + 1 < items.length && isRead(items[at + 1])) at++;
		const own = items.slice(from, at + 1);
		const grows = working && at === items.length - 1;
		const row: Shown = {
			// Older reads may join a row at its beginning: it stays the same row, where the reader sees it.
			key: String(own.find(({ id }) => before.has(String(id)))?.id ?? own[0].id),
			items: own,
			first: isStep(own[0]) && !isStep(items[from - 1]),
			last: isStep(own[0]) && !isStep(items[at + 1]) && !grows,
			grows,
			asks: keys && own[0] === asking,
			fails: own[0] === failure,
		};
		const old = before.get(row.key);
		const same =
			old && old.first === row.first && old.last === row.last && old.grows === grows && old.asks === row.asks && old.fails === row.fails &&
			old.items.length === own.length && old.items.every((item, index) => item === own[index]);
		rows.push(same ? old : row);
	}
	return rows;
}

/** So many parts of the chat are fetched for one press on a quotation. */
const PARTS = 4;

export class Followed {
	chat: Chat | null = null;
	live: Live | null = null;
	/** Rows that the user opened or closed, by their keys. */
	readonly opened = new Map<string, boolean>();
	private early: Extract<Event, { type: "chat" }>[] | null = null;
	private fetching: Promise<void> | null = null;
	private drawn = 0;
	private readonly draws = new Set<() => void>();
	private rows = new Map<string, Shown>();

	constructor(readonly session: string) {}

	readonly subscribe = (draw: () => void) => {
		this.draws.add(draw);
		return () => void this.draws.delete(draw);
	};
	readonly version = () => this.drawn;
	private draw(): void {
		this.drawn++;
		for (const draw of [...this.draws]) draw();
	}

	start(): () => void {
		const leave = arbor.listen((event) => {
			if (!("session" in event) || event.session !== this.session) return;
			if (event.type === "live") this.live = event.live;
			else if (event.type !== "chat") return;
			else if (this.early) return void this.early.push(event);
			// A change is missing: from the start again.
			else if (this.chat && !applyChange(this.chat, event.rev, event.change)) return void this.open(true);
			this.draw();
		});
		void this.open(false);
		return () => {
			leave();
			void arbor.backend.close(this.session).catch(() => {});
		};
	}

	private async open(again: boolean): Promise<void> {
		// What comes while the question is on its way counts after the answer.
		this.early = [];
		try {
			const chat = await arbor.backend.open(this.session);
			// Each `open` counts, so this one takes the place of the one before.
			if (again) void arbor.backend.close(this.session).catch(() => {});
			const early = this.early;
			this.early = null;
			this.chat = chat;
			if (!early.every((event) => applyChange(chat, event.rev, event.change))) return void this.open(true);
			this.draw();
		} catch (error) {
			this.early = null;
			say(error);
		}
	}

	/** The part before what is here, when there is one. */
	older = (): Promise<void> => (this.fetching ??= this.fetch().finally(() => (this.fetching = null)));
	private async fetch(): Promise<void> {
		const { chat } = this;
		if (!chat?.more || !chat.items.length) return;
		try {
			const { items, more } = await arbor.backend.older(this.session, chat.items[0].id);
			chat.items.unshift(...items);
			chat.more = more;
			this.draw();
		} catch (error) {
			say(error);
		}
	}

	/**
	 * The row that a piece of text was taken from, before the message that quotes it. It is opened. What isn't here yet is fetched, but only
	 * a few parts at once, as the text may never have been in the chat. False: there is more further up.
	 */
	async holder(quote: string, before: number): Promise<string | false | undefined> {
		for (let parts = 0; ; parts++) {
			const items = this.chat?.items ?? [];
			const found = holderOf(items.filter(({ id }) => id < before), quote);
			if (found) {
				await new Promise(requestAnimationFrame);
				const key = [...this.rows.values()].find((row) => row.items.some(({ id }) => id === found.id))?.key;
				if (key && found.type !== "message" && found.type !== "text") this.fold(key, true);
				return key;
			}
			if (parts === PARTS && this.chat?.more) return false;
			const [first] = items;
			await this.older();
			if (this.chat?.items[0] === first) return;
		}
	}

	/** The whole of an item that was too long to send. */
	async whole(id: number): Promise<void> {
		try {
			const item = await arbor.backend.item(this.session, id);
			const at = this.chat?.items.findIndex((each) => each.id === id) ?? -1;
			if (this.chat && at >= 0) this.chat.items[at] = item.type === "tool" ? { ...item, cut: false } : item;
			this.draw();
		} catch (error) {
			say(error);
		}
	}

	fold(key: string, open: boolean): void {
		this.opened.set(key, open);
		// The row is drawn anew, as its object is a new one.
		const row = this.rows.get(key);
		if (row) this.rows.set(key, { ...row });
		this.draw();
	}

	shown(working: boolean, keys: boolean): Shown[] {
		const rows = rowsOf(this.chat?.items ?? [], working, this.rows, keys);
		this.rows = new Map(rows.map((row) => [row.key, row]));
		return rows;
	}
}

/** Follows a session as long as it is shown. */
export function useFollowed(session: string): Followed {
	const followed = useMemo(() => new Followed(session), [session]);
	useEffect(() => followed.start(), [followed]);
	useStore(followed.subscribe, followed.version);
	return followed;
}
