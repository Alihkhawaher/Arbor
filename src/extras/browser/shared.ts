/**
 * The user's sites with ads and their own rules, alike here and in the Windows app. What each side has now is held against what both had when
 * they last met, so that nothing taken away on one side comes back from the other. What the app has is written down here each time: when it is
 * gone, that counts, and not what was here long ago.
 */

import { join } from "node:path";
import { type BrowserRule, type Host, OWN } from "../../api";
import { readText, remove, writeWhole } from "../disk";
import { letIn } from "./ads";
import { type App, PATIENT, type Shared } from "./app";
import type { OwnRules } from "./own";

interface Met { sites: string[]; rules: string[] }
const NEVER: Met = { sites: [], rules: [] };
export const byOf = (by: BrowserRule["by"]) => (by === "model" ? "agent" : "user");

export class Alike {
	private readonly file: string;
	/** One after the other: an older answer never counts over a newer one. */
	private turn: Promise<unknown> = Promise.resolve();

	constructor(private readonly folder: string, private readonly own: OwnRules, private readonly host: () => Host | null) {
		this.file = join(folder, "windows-app.json");
	}

	/** Null: they never met. */
	private get met(): Met | null {
		try {
			return JSON.parse(readText(this.file) ?? "");
		} catch {
			return null;
		}
	}

	/** There is no app. The next one, which may be a new one with nothing in it, gets all that is here. */
	forget(): void {
		if (this.met) remove(this.file);
	}

	/** Tells the app what was changed here since they last met, and takes over what it has. True: something here is another now. */
	meet = (app: App, has?: Shared): Promise<boolean> => this.next(async (host) => {
		let there = { sites: [], rules: [], ...(has ?? (await this.ask(app, "look", {}))) };
		const { sites, rules } = this.met ?? NEVER;
		const mine = { sites: letIn(host.setting).map(({ name }) => name), rules: this.own.list().reverse() };
		const tell = async (what: string, more: object) => void (there = { ...there, ...(await this.ask(app, what, more).catch((error) => {
			// What it can't follow stays here, and does nothing there.
			if (error instanceof Silent) throw error;
		})) });
		for (const page of mine.sites) if (!sites.includes(page) && !there.sites.includes(page)) await tell("let in", { page, is: true });
		for (const page of sites) if (!mine.sites.includes(page) && there.sites.includes(page)) await tell("let in", { page, is: false });
		const knows = (text: string) => there.rules.some(({ rule }) => rule === text);
		for (const { text, by, site } of mine.rules) if (!rules.includes(text) && !knows(text)) await tell("add", { rule: text, by: byOf(by), site });
		for (const rule of rules) if (!mine.rules.some(({ text }) => text === rule) && knows(rule)) await tell("take", { rule });
		return this.take(host, there);
	});

	/** One change, in the app and here. Fails with what is wrong with it; null: the app is silent, and nothing was changed. */
	change = (app: App, what: string, more: object): Promise<true | null> => this.next(async (host) => {
		const now = await this.ask(app, what, more).catch((error) => {
			if (error instanceof Silent) return null;
			throw error;
		});
		if (now) this.take(host, now);
		return now && true;
	});

	private next<T>(work: (host: Host) => Promise<T>): Promise<T> {
		const made = this.turn.then(() => work(this.host() as Host));
		this.turn = made.catch(() => {});
		return made;
	}

	/** The answer has the sites, the rules or both. */
	private async ask(app: App, what: string, more: object): Promise<Partial<Shared>> {
		const answer = await app.ask(what, more, PATIENT);
		if (!answer) throw new Silent();
		if (answer.error) throw new Error(answer.error);
		return answer;
	}

	/** What the app has now counts here too. What it never had, as it couldn't follow it, stays. True: something here is another now. */
	private take(host: Host, { sites, rules }: Partial<Shared>): boolean {
		if (!this.met) this.save(host);
		const met = { ...(this.met ?? NEVER) };
		let other = false;
		if (rules) {
			const mine = this.own.list().map(({ text }) => text), has = new Set(rules.map(({ rule }) => rule));
			const gone = mine.filter((text) => met.rules.includes(text) && !has.has(text)), come = rules.filter(({ rule }) => !mine.includes(rule));
			for (const text of gone) this.own.remove(text);
			for (const { rule, by, site } of come) this.own.put(rule, by === "agent" ? "model" : "user", site);
			met.rules = [...has];
			other = gone.length + come.length > 0;
		}
		if (sites) {
			const mine = letIn(host.setting);
			const stay = mine.filter(({ name }) => sites.includes(name) || !met.sites.includes(name)), come = sites.filter((site) => !mine.some(({ name }) => name === site));
			met.sites = sites;
			if (stay.length !== mine.length || come.length) {
				other = true;
				host.set(OWN.ads, [...stay.map(({ entry }) => entry), ...come]);
			}
		}
		const text = JSON.stringify(met);
		if (text !== readText(this.file)) writeWhole(this.file, text);
		return other;
	}

	/** As all was before the app had a say, for whoever wants to go back. */
	private save(host: Host): void {
		const file = join(this.folder, "before-windows-app.txt");
		if (readText(file) === null) writeWhole(file, `! Sites with ads: ${(host.setting(OWN.ads) as string[]).join(" ")}\n${this.own.text}`);
	}
}

class Silent extends Error {}
