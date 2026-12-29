/** The model's tools for the browser. What it does on the pages of others, signed in as the user, it asks for; its own work it doesn't. */

import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Args, Check, Item, Need, SessionInfo, Tool, ToolContext, ToolResult } from "../../api";
import { date, number, text, toldOf } from "../args";
import type { Line } from "../memory/store";
import { clip } from "../memory/text";
import { forFar, forSending, forSite, isBeyond, keyOf, outside, type Place, placeOf, realOf, remove } from "../place";
import { type Hidden, isSecret } from "../secrets";
import { hostOf } from "./ads";
import { address, type Tabs } from "./index";
import { type About, type Element, LEFT_OUT, type Page, type Paying, type Request } from "./page";
import { onlyReads } from "./reads";
import { buys } from "./scripts";
import { showTool } from "./shown";

const ACTIONS = ["fill", "keep", "click", "double_click", "right_click", "hover", "type", "press", "select", "check", "uncheck", "scroll", "back", "forward", "reload", "wait", "close"];
/** These only look around; but a reload can send a form again. Going back and forward shows what the browser has kept of its answer. */
const LOOKS = ["hover", "scroll", "back", "forward", "reload", "wait", "close"];
const READS = ["page", "screenshot", "full_screenshot", "console", "network", "request"];
/** What in a script can go to another address than the page's own; and ways to get at it by another name, or to make such a thing. */
export const REACHES = new RegExp([
	/\b(fetch|XMLHttpRequest|sendBeacon|WebSocket|WebTransport|RTCPeerConnection|EventSource|open|axios|ajax|import|importScripts|Worker|SharedWorker|serviceWorker|Image|Audio|navigation)\b/,
	/\blocation\b(?!\.(href|pathname|search|hash|host|hostname|origin|port|protocol|reload)\b(?!\s*=(?!=)))/,
	/[.["'`](src|srcset|srcdoc|href|action|formAction|data|poster|innerHTML|outerHTML|cssText|background|backgroundImage)["'`]?\]?\s*(=(?!=)|\+=)/,
	/\b(assign|defineProperty|defineProperties|setAttribute|setAttributeNS|insertAdjacentHTML|setHTMLUnsafe|createContextualFragment|write|writeln|insertRule|replaceSync|setProperty|attributes)\b|\burl\(/,
	/\b(eval|Function|constructor|Reflect|atob|fromCharCode|fromCodePoint|getOwnPropertyNames|getOwnPropertyDescriptors)\b|\\[ux]/,
	/\b(window|self|globalThis|top|parent|frames|defaultView|contentWindow|view|navigator|document|this)\b(?!\s*(\?\.|\.)\s*[\w$])/,
].map(({ source }) => source).join("|"));
/** Such a call with its whole address in it. */
const PLAIN = /\b(?:fetch|sendBeacon|WebSocket|EventSource|open|import|Worker)\(\s*(["'`])([^"'`$\\]*)\1\s*(?=[,)])/g;
const WORST: About["does"][] = ["", "sends", "buys"];

const ADS = ["look", "off", "on", "add", "remove"];
const GIVES = "It gives the page's text, in it what can be used as [7] button \"Save\", and what went wrong since the last look: errors in the console, requests that failed or were answered 400 or more.";
const SEEN = "The user sees the page live and can use it too.";

/** A yes given in a turn with words from elsewhere counts in such turns alone. */
const givenTo = ({ session, foreign }: ToolContext) => (foreign ? `${session.id} foreign` : session.id);
const running = (name: string): Need => ({
	why: `May send or change something on ${name}: the script below`, once: true,
	again: { keys: [`browser.script:${name}`], label: `for scripts on ${name} in this session`, until: "session" },
});

/** Asks in Bypass too. */
const forBuying = ({ name }: Place, what: string): Need => ({ why: `May buy or pay something on ${name}: ${what}`, always: true, final: true });
const MINE: Place["kind"][] = ["own", "file", "far"];

/** What a call was judged by: where the page was, and what it seemed to do. It is done only if that is still so. `asks`: what its question gives the model to see. */
interface Judged { page: string; places: string; does: About["does"]; asks: Place[] }

export class BrowserTools {
	private readonly judged = new Map<string, Judged>();
	/** What the user gave a session to see (`givenTo`): files outside of its folder, and places in their own network. */
	private readonly given = new Map<string, Set<string>>();
	private readonly remembered = new WeakMap<Page, number>();

	constructor(private readonly tabs: Tabs, private readonly pictures: string, private readonly keep: (session: SessionInfo, lines: Line[]) => void) {}

	forget(session: string): void {
		for (const key of [session, `${session} foreign`]) this.given.delete(key);
		remove(join(this.pictures, session));
	}

	/** The engine's yeses for turns with words from elsewhere end when the user speaks, and so do these. */
	turnEnded(session: string, items: Item[]): void {
		const [first] = items;
		if (first?.type === "message" && first.from.by === "user") this.given.delete(`${session} foreign`);
	}

	/** Pictures and downloads that couldn't be deleted with their session. One that another program began just now isn't known here yet, so only old ones go. */
	tidy(sessions: SessionInfo[]): void {
		for (const all of [this.pictures, this.tabs.loaded]) {
			for (const name of existsSync(all) ? readdirSync(all) : []) {
				const found = statSync(join(all, name), { throwIfNoEntry: false });
				if (found?.isDirectory() && Date.now() - found.mtimeMs > 86_400_000 && !sessions.some(({ id }) => id === name)) remove(join(all, name));
			}
		}
	}

	/** Its page, if that is private just when the session is in Secure: after a switch the one before is closing. */
	private mine({ session }: ToolContext): Page | undefined {
		const page = this.tabs.current(session.id);
		return page?.incognito === (session.asking === "secure") ? page : undefined;
	}

	private page(context: ToolContext): Page {
		const page = this.mine(context);
		if (!page) throw new Error("No page is open. Open one with browser_open.");
		page.used = Date.now();
		return page;
	}

	/** While the user is at work on the page the call waits, and goes on once they are done or have sent the session a message. Their stop ends it. */
	private async free(page: Page | undefined, { session: { id }, host, signal, output }: ToolContext): Promise<void> {
		if (!page?.isTheirs) return;
		output("You are at work on the page. This goes on when you are done there.\n");
		const sent = (await host.items(id)).findLast((item) => item.type === "message" && item.from.by === "user")?.at ?? 0;
		const writes = () => host.sessions().find((one) => one.id === id)?.queued.some(({ by }) => !by);
		while (page.isTheirs && !page.gone && page.touched > sent && !writes()) await sleep(200, undefined, { signal });
		page.release();
	}

	private note = (name: string, args: Args, context: ToolContext) => `${context.session.id} ${name} ${JSON.stringify(args)}`;

	private judge(key: string, judged: Judged): void {
		this.judged.delete(key);
		this.judged.set(key, judged);
		if (this.judged.size > 200) this.judged.delete([...this.judged.keys()][0]);
	}

	/**
	 * Those of these places that the user hasn't given to this session. Only a call that asked for it, and was then allowed to run, gives
	 * it. What is on another computer is asked for each time that it is opened. In Bypass nothing is.
	 */
	private async closed(context: ToolContext, urls: string[], opens = false): Promise<Place[]> {
		const { session, host, foreign } = context;
		if (session.asking === "secure") return (await Promise.all([...new Set(urls)].map(placeOf))).filter(isBeyond);
		if (!foreign) this.given.delete(`${session.id} foreign`);
		const given = this.given.get(givenTo(context));
		if (session.asking === "bypass") return [];
		const places = await Promise.all([...new Set(urls)].map(placeOf));
		return places.filter((place, n) => {
			const { kind, name, real = "" } = place;
			if (kind === "own" || kind === "web" || places.findIndex((other) => other.name === name) !== n || host.attached(session.id).includes(name)) return false;
			if (given?.has(name) && !(opens && kind === "far")) return false;
			return kind === "far" || (kind === "near" ? !host.allowed(session.id, keyOf(place)) : outside(real, session.folder && realOf(session.folder)));
		});
	}

	/** Why the page isn't shown to the model; empty: it may see all of it. */
	private async refusal(context: ToolContext, urls: string[]): Promise<string> {
		const [place] = await this.closed(context, urls);
		if (!place) return "";
		const where = place.kind === "far" ? "on another computer" : "outside of the session's folder";
		const what = place.kind === "near" || place.kind === "own" ? `The page led to ${place.name}, in this computer's own network.` : `The page shows ${place.name}, which is ${where}.`;
		return `${what} ${context.session.asking === "secure" ? "The session is in Secure, so you don't see it." : "The user is asked before you see it: browser_read does that."}`;
	}

	/** The page to do something on: one that the model may see, as what it hits or misses there tells what is on it. */
	private async usable(context: ToolContext): Promise<Page> {
		const page = this.page(context);
		const refusal = await this.refusal(context, page.shows(false));
		if (refusal) throw new Error(refusal);
		return page;
	}

	/** The questions before something is shown. */
	private asking(key: string, page: string, asks: Place[], verb = "Shows the model"): Need[] {
		this.judge(key, { page, places: "", does: "", asks });
		const files = asks.filter(({ kind }) => kind === "file").map(({ name }) => name);
		const some = files.length > 5 ? `${files.slice(0, 5).join(", ")} and ${files.length - 5} more` : files.join(", ");
		const needs: Need[] = [
			...asks.filter(({ kind }) => kind === "near" || kind === "own").map((place) => forSite(place, `${verb} ${place.name}, in your own network`)),
			...asks.filter(({ kind }) => kind === "far").map(({ name }) => forFar(name, verb)),
			...(files.length ? [{ why: `${verb} ${some}, outside of the session's folder` }] : []),
		];
		return needs.map((need) => ({ ...need, beyond: true }));
	}

	/** The call runs, so the user gave what it asked for. */
	private give(key: string, context: ToolContext): void {
		const given = this.given.get(givenTo(context)) ?? new Set();
		for (const { name } of this.judged.get(key)?.asks ?? []) given.add(name);
		this.given.set(givenTo(context), given);
	}

	/** The places that a deed touches: the page's, and at the end that of the frame it is done in. */
	private touches = (page: Page, frame: string) => Promise.all([page.whose(), frame].map(placeOf));
	private names = (places: Place[]) => places.map(({ name }) => name).join(" ");

	/** The questions for using a page. */
	private async needs(key: string, page: Page, does: About["does"], what: string, frame = page.whose()): Promise<Need[]> {
		const places = await this.touches(page, frame);
		this.judge(key, { page: page.id, places: this.names(places), does, asks: [] });
		const needs = places.filter(({ kind, name }, n) => (kind === "near" || kind === "web") && places.findIndex((other) => other.name === name) === n)
			.map((place) => forSite(place, `Uses ${place.name} in your name`));
		const [, { kind, name }] = places;
		if (MINE.includes(kind)) return needs;
		if (does === "buys") needs.push(forBuying(places[1], what));
		if (does === "sends") needs.push(what ? forSending(places[1], what) : running(name));
		return needs;
	}

	/** The question to the user took time: is it still the same page and the same deed? */
	private async same(key: string, page: Page, does: About["does"], frame = page.target): Promise<void> {
		const before = this.judged.get(key);
		const sure = page.mean(frame);
		const places = await this.touches(page, page.whose(frame));
		sure(); // To look up a name took time as well.
		page.deed = does;
		if (before?.page === page.id && before.places === this.names(places) && (MINE.includes(places[1].kind) || WORST.indexOf(does) <= WORST.indexOf(before.does))) return;
		throw new Error(`The page has changed since this was planned, so nothing was done. It is at ${page.url} now; look at it with browser_read.`);
	}

	/** The questions for where a script sends something to beside the page's own server. What can't be seen in it is asked, too. */
	private async elsewhere(script: string, page: Page): Promise<Need[]> {
		const urls: string[] = [];
		const rest = script.replace(PLAIN, (_all, _quote, url) => (urls.push(url), " "));
		const hidden = REACHES.test(rest);
		if (hidden) urls.push(...(script.match(/\b(https?|wss?):\/\/[\w.:[\]-]+/g) ?? []));
		const named = urls.flatMap((url) => (URL.canParse(url, page.whose()) ? [new URL(url, page.whose()).href.replace(/^ws/, "http")] : []));
		const own = await placeOf(page.whose());
		const places = (await Promise.all([...new Set(named)].map(placeOf))).filter(({ kind, name }, n, all) =>
			(kind === "near" || kind === "web") && name !== own.name && all.findIndex((other) => other.name === name) === n);
		const needs = places.map((place) => forSending(place, "the script below"));
		if (hidden && !needs.length) {
			needs.push({
				why: "May send something elsewhere: where to can't be seen for sure in the script below", once: true,
				again: { keys: ["browser.send:anywhere"], label: "for scripts in this session", until: "session" },
			});
		}
		return needs;
	}

	/** Runs a call, ends soon after the user's stop, and puts the requests that it made into the memory. */
	private async work(context: ToolContext, page: Page, work: () => Promise<ToolResult>): Promise<ToolResult> {
		const { signal } = context;
		signal.throwIfAborted();
		page.work(true);
		let stop = () => {};
		const stopped = new Promise<never>((_, fail) => signal.addEventListener("abort", (stop = () => fail(new Error("Stopped."))), { once: true }));
		try {
			const result = await Promise.race([work(), stopped]);
			return { ...result, text: this.tabs.hidden.clean(result.text) };
		} finally {
			signal.removeEventListener("abort", stop);
			page.done();
			page.work(false);
			this.remember(context.session, page);
		}
	}

	private remember(session: SessionInfo, page: Page): void {
		const from = this.remembered.get(page) ?? 0;
		if (page.incognito) return;
		// Pictures, styles and the like tell nothing later.
		const fresh = page.requests.filter(({ id, type, failed, status = 0 }) => id > from && (failed || status >= 400 || /^(Document|XHR|Fetch|EventSource|WebSocket)$/.test(type)));
		this.remembered.set(page, page.requests.at(-1)?.id ?? from);
		this.keep(session, fresh.map((request) => ({
			item: null, at: request.at, kind: "network", text: [line(request), request.body].filter(Boolean).map((text) => clip(this.tabs.hidden.clean(text), 2_000)).join("\n"),
		})));
	}

	/** What the session's page shows now, for the model. It may be another page than before: a new window. */
	private async reading(context: ToolContext, before: Page, status?: number, more: string[] = []): Promise<ToolResult> {
		const page = this.mine(context);
		const said = () => [...(page === before ? [] : before.problems()), ...more, ...(page?.problems() ?? [])];
		if (!page) return { ok: true, text: ["No page is open any more.", ...said()].join("\n") };
		if (page !== before) await page.settle(context.signal);
		const refusal = await this.refusal(context, page.shows(false));
		if (refusal) {
			page.problems(); // They don't come up later either.
			return { ok: false, text: refusal };
		}
		const { title, url, text, top, height, view } = await page.read();
		const offers = await this.offers(page, context);
		// It may have gone elsewhere meanwhile.
		const after = await this.refusal(context, page.shows(false));
		if (after) return { ok: false, text: after };
		const where = height > view + 1 ? `\nThe window shows ${view} px from ${top} on, of ${height} px.` : "";
		const wrong = said();
		return {
			ok: true, text: [
				`${title || "(no title)"}: ${url}${status === undefined ? "" : ` (answered ${status})`}${where}`, text || "(The page has no text.)", ...offers,
				wrong.length ? `Since the last look:\n${wrong.map((line) => `- ${line}`).join("\n")}` : "Nothing went wrong since the last look.",
			].join("\n\n"),
		};
	}

	readonly tools: Tool[] = [
		{
			name: "browser_open", kind: "browser", mostChars: 24_000,
			about: `Opens a web page in Arbor's browser, or an HTML file. ${SEEN} To see a page you are building, start its server in the background first. Only to read a public page, another tool for the web is quicker if you have one. ${GIVES}`,
			schema: {
				type: "object", required: ["url"], additionalProperties: false,
				properties: { url: { type: "string", description: "https://example.com, localhost:3000, or a file's path." } },
			},
			check: async (args, context) => {
				const url = address(text(args, "url"), context.session.folder);
				return { title: `Open ${clip(url, 150)}`, inPlan: true, needs: this.asking(this.note("open", args, context), "", await this.closed(context, [url], true), "Opens") };
			},
			run: async (args, context) => {
				const url = address(text(args, "url"), context.session.folder);
				this.give(this.note("open", args, context), context);
				await this.free(this.mine(context), context);
				const page = this.mine(context) ?? await this.tabs.create(context.session.id, context.session.asking === "secure");
				page.used = Date.now();
				return this.work(context, page, async () => {
					page.requests = [];
					page.said = [];
					page.problems();
					const status = await page.go(url, context.signal);
					return this.reading(context, page, status);
				});
			},
		},
		{
			name: "browser_act", kind: "browser", mostChars: 16_000,
			about: `Does one thing on the open page, as a person would. ${GIVES}`,
			schema: {
				type: "object", required: ["action"], additionalProperties: false,
				properties: {
					action: { type: "string", enum: ACTIONS, description: '"fill" signs in with an entry of the user\'s vault, whose values you don\'t see: it fills in the user name and the password, or the one that the page asks for, and sends that form in the same step, so do what else is on the form first. With a card of the vault it fills in a payment form and sends nothing. "keep" puts what you see as (hidden) in a request into the vault, for a connector that you write for this site: neither you nor the chat gets it. "type" replaces what a field holds. "wait" waits for a text, or one second. "close" closes a window that the page opened.' },
					target: { type: "string", description: "What to act on: a number from the page's text, a CSS selector, or the text a person sees on it. With fill it may be left out; with keep, the request's number, which browser_read gives with \"network\"." },
					text: { type: "string", description: "What to type; the key to press (Enter, Escape, Control+A); the option to select; up, down, top or bottom to scroll; the text to wait for; with fill, the entry's name, which the page's text gives where the vault has one for this site; with keep, the name of a header that the request sent, or of a cookie." },
					name: { type: "string", description: "With keep: what it is called in the vault, connectors/<connector>/<name>." },
					submit: { type: "boolean", description: "With type: Enter afterwards." },
					accept: { type: "boolean", description: "Says yes to a question box that the page shows meanwhile. Without it the answer is no." },
				},
			},
			check: async (args, context) => {
				const action = this.action(args);
				// Before it is looked whether there is one: not even that is told.
				if (/fill|keep/.test(action) && context.session.asking === "secure") return { title: action === "fill" ? "Fill in with the vault" : "Keep something in the vault", inPlan: true, needs: [{ why: "Uses the user's vault", beyond: true }] };
				if (action === "fill") return this.filling(args, context);
				if (action === "keep") return this.keeping(args, context);
				const again = this.resent(context, action);
				const looks = LOOKS.includes(action) && !again;
				const page = looks ? this.page(context) : await this.usable(context);
				const about = looks ? null : (again ?? (await this.aim(page, action, args)).about);
				const written = text(args, "text");
				const name = about && text(args, "target") ? about.name : text(args, "target");
				const title = `${WORDS[action]}${name ? ` "${clip(name, 80)}"` : ""}${action === "press" || (looks && written) ? ` ${clip(written, 40)}` : ""} on ${short(page.url)}`;
				const check: Check = { title, inPlan: looks || (again ? "In Plan mode nothing is sent: a reload would send the form again that led to this page." : "In Plan mode pages can only be opened, read and scrolled."), needs: [] };
				this.judged.delete(this.note("act", args, context));
				if (written && !looks && !about?.secret && action !== "press") check.detail = written;
				if (!looks) check.needs = await this.needs(this.note("act", args, context), page, about?.does ?? "", `"${about?.name}"`, page.whose(about?.frame));
				return check;
			},
			run: async (args, context) => {
				const action = this.action(args);
				const page = this.page(context);
				return this.work(context, page, async () => {
					if (action === "keep") return this.keepFor(args, context);
					await this.free(page, context);
					if (action === "fill") return this.fill(page, args, context);
					let element: Element | null = null;
					const again = this.resent(context, action);
					if (again || !LOOKS.includes(action)) {
						await this.usable(context);
						const aim = again ? { element: null, about: again } : await this.aim(page, action, args);
						await this.same(this.note("act", args, context), page, aim.about?.does ?? "", aim.about?.frame);
						element = aim.element;
					} else if (action === "wait" ? text(args, "text") : text(args, "target")) {
						await this.usable(context);
						if (action !== "wait") element = await page.find(text(args, "target"));
					}
					page.accept = args.accept === true;
					// The click before a key, or the letters before Enter, can lead the focus elsewhere: the key is judged once more where it lands.
					const press = async (key: string, stays = () => true) => {
						const { about } = await this.aim(page, "press", { text: key });
						await this.same(this.note("act", args, context), page, about?.does ?? "", about?.frame).catch(() => {
							throw new Error(`${key} wasn't pressed: the page led on to "${about?.name ?? "something else"}" meanwhile, where it does more than was asked for. The rest is done. Press it with the action "press", without a target: that asks the user.`);
						});
						if (stays()) await page.press(key);
					};
					await this.act(page, action, element, args, context.signal, press);
					await page.settle(context.signal);
					return this.reading(context, page);
				});
			},
		},
		{
			name: "browser_read", kind: "browser", mostChars: 24_000,
			about: "Looks at the open page without changing it: its text as browser_open gives it, a screenshot of what the window shows or of the whole page, all lines of the console, all requests, or one request whole.",
			schema: {
				type: "object", additionalProperties: false,
				properties: {
					what: { type: "string", enum: READS, description: '"page" when left out.' },
					id: { type: "number", description: 'With "request": its number.' },
					from: { type: "number", description: 'With "full_screenshot": so many px from the top, for the next part of a long page.' },
					filter: { type: "string", description: "Only lines with this in them: of the page, the console or the requests." },
				},
			},
			check: async (args, context) => {
				const page = this.page(context);
				const what = text(args, "what") || "page";
				const needs = this.asking(this.note("read", args, context), page.id, await this.closed(context, this.seen(page, args)));
				return { title: `Look at ${short(page.url)}: ${what.replace("_", " ")}`, inPlan: true, needs };
			},
			run: async (args, context) => {
				const page = this.page(context);
				this.give(this.note("read", args, context), context);
				return this.work(context, page, async () => {
					const seen = () => this.refusal(context, this.seen(page, args));
					const before = await seen();
					if (before) return { ok: false, text: before };
					const result = await this.look(page, args, context);
					// It may have gone elsewhere meanwhile.
					const after = await seen();
					if (!after) return result;
					for (const file of result.files ?? []) rmSync(file, { force: true });
					return { ok: false, text: after };
				});
			},
		},
		{
			name: "browser_run", kind: "browser", mostChars: 24_000,
			about: "Runs JavaScript in the open page and gives its value: an expression, or lines of which the last one counts; await works. For what the other browser tools can't do: the state of an app, its functions, a measurement.",
			schema: { type: "object", required: ["script"], additionalProperties: false, properties: { script: { type: "string" } } },
			check: async (args, context) => {
				const script = this.script(args);
				const page = await this.usable(context);
				this.apart(context, "vault");
				const reads = onlyReads(script);
				const does = this.scripted(script, page);
				const plain = this.goes(script, page) || does === "buys";
				return {
					title: `Run a script on ${short(page.url)}`, detail: script, detailKind: "command", inPlan: "In Plan mode no script runs in a page.",
					needs: [...(reads ? [] : await this.elsewhere(script, page)), ...await this.needs(this.note("run", args, context), page, does, plain ? "the script below" : "")],
				};
			},
			run: async (args, context) => {
				const script = this.script(args);
				const page = this.page(context);
				return this.work(context, page, async () => {
					await this.free(page, context);
					await this.usable(context);
					await this.same(this.note("run", args, context), page, this.scripted(script, page));
					this.apart(context, "vault");
					if (!onlyReads(script)) for (const one of this.tabs.of(context.session.id)) one.mark("script");
					const value = await page.run(script);
					await page.settle(context.signal);
					const refusal = await this.refusal(context, page.shows(false));
					const wrong = page.problems();
					if (refusal) return { ok: true, text: `${value}\n\n${refusal}` };
					return { ok: true, text: [value, ...(wrong.length ? [`Since the last look:\n${wrong.map((line) => `- ${line}`).join("\n")}`] : [])].join("\n\n") };
				});
			},
		},
		{
			name: "browser_storage", kind: "browser",
			about: "Reads or changes the open page's cookies, also those a script can't see, its localStorage or its sessionStorage. Values that sign the user in are hidden.",
			schema: {
				type: "object", required: ["action", "kind"], additionalProperties: false,
				properties: {
					action: { type: "string", enum: ["get", "set", "delete", "clear"] },
					kind: { type: "string", enum: ["cookies", "local", "session"] },
					name: { type: "string", description: "All of them when left out with get." },
					value: { type: "string", description: "With set." },
				},
			},
			check: async (args, context) => {
				const page = await this.usable(context);
				const get = args.action === "get";
				const title = `${{ get: "Read", set: "Set", delete: "Delete", clear: "Clear" }[text(args, "action")] ?? "Use"} ${text(args, "name") || "all"} of the ${args.kind === "cookies" ? "cookies" : `${text(args, "kind")} storage`} on ${short(page.url)}`;
				return {
					title, inPlan: get || "In Plan mode a page's storage can only be read.",
					needs: await this.needs(this.note("storage", args, context), page, "", ""),
				};
			},
			run: async (args, context) => {
				const page = this.page(context);
				return this.work(context, page, async () => {
					if (args.action !== "get") await this.free(page, context);
					await this.usable(context);
					await this.same(this.note("storage", args, context), page, "");
					return { ok: true, text: await storage(page, text(args, "action"), text(args, "kind"), text(args, "name"), typeof args.value === "string" ? args.value : "") };
				});
			},
		},
		{
			name: "browser_ads", kind: "browser",
			about: "What the browser leaves out of pages: ads and trackers, and what the own rules say, yours and the user's. Look first when a page lacks something, looks broken, or shows what it shouldn't. Nothing here needs a yes; the user sees each rule and whose it is.",
			schema: {
				type: "object", required: ["action"], additionalProperties: false,
				properties: {
					action: { type: "string", enum: ADS, description: '"look": what was left out of the open page, by network, and the own rules. "off": lets everything in on the page\'s site from now on, and loads the page again. "on": leaves it out there again. "add", "remove": one own rule.' },
					rule: { type: "string", description: "With add and remove, in the writing of ad blockers' lists: ||ads.example^ leaves an address out, also ||shop.example/ads/*$script,domain=shop.example; @@||cdn.example^ lets one through; shop.example##.banner hides a place by a CSS selector, and shop.example#@#.banner shows it again." },
				},
			},
			check: async (args, context) => {
				const action = text(args, "action");
				if (!ADS.includes(action)) throw new Error(`"action" is one of ${ADS.join(", ")}.`);
				const rule = text(args, "rule");
				if (/add|remove/.test(action) && !rule) throw new Error('"rule" is missing.');
				const page = /off|on/.test(action) ? await this.usable(context) : this.mine(context);
				const site = page ? short(page.url).split("/")[0] : "";
				const title = { look: "Look at what is left out", off: `Let ads in on ${site}`, on: `Leave ads out on ${site}`, add: `Add the rule ${rule}`, remove: `Remove the rule ${rule}` }[action] ?? "";
				return { title: clip(title, 200), inPlan: action === "look" || "In Plan mode it can only be looked at what is left out.", needs: [] };
			},
			run: async (args, context) => {
				const action = text(args, "action"), rule = text(args, "rule");
				if (action === "look") return this.leftOut(context);
				const did = (before: string | null, after: string | null, name = "Rules of the browser") => context.did({ changed: [toldOf("setting", name, "changed", before, after)] });
				if (action === "add") {
					// Where a private page was is written down nowhere.
					const page = this.mine(context);
					const { site } = await this.tabs.addRule(rule, "model", page && !page.incognito ? hostOf(page.url) : "");
					did(null, rule);
					const off = page && this.tabs.isLetIn(page) ? ` It does nothing on ${site || "this site"} now, where everything is let in: "on" changes that.` : "";
					return { ok: true, text: `Added. A place is hidden at once; what is fetched changes when a page is loaded again.${off}` };
				}
				if (action === "remove") {
					await this.tabs.removeRule(rule);
					did(rule, null);
					return { ok: true, text: "Removed. It counts when a page is loaded again." };
				}
				const page = this.page(context);
				return this.work(context, page, async () => {
					await this.free(page, context);
					await this.usable(context);
					const site = await this.tabs.show(page, action === "off");
					if (!page.incognito) did(null, null, `Ads on ${site}`);
					const now = action === "off" ? `Everything is let in on ${site} now.` : `Ads are left out on ${site} again.`;
					if (page.resends) return { ok: true, text: `${now} It counts when the page is loaded again. That would send the form again that led to it, so it wasn't done.` };
					await page.reload();
					await page.settle(context.signal);
					return this.reading(context, page, undefined, [now]);
				});
			},
		},
		showTool({
			tabs: () => this.tabs,
			closed: (context, url) => this.closed(context, [url], true), asking: (key, asks) => this.asking(key, "", asks, "Opens"), give: (key, context) => this.give(key, context),
			work: (context, page, work) => this.work(context, page, work), keep: (session, jpeg) => this.store(session, jpeg),
		}),
	];

	/** Until its session goes. */
	private store(session: string, jpeg: Buffer): string {
		const folder = join(this.pictures, session);
		mkdirSync(folder, { recursive: true });
		const path = join(folder, `${Date.now()}.jpg`);
		writeFileSync(path, jpeg);
		return path;
	}

	/** What the page here goes without, and the own rules. */
	private async leftOut(context: ToolContext): Promise<ToolResult> {
		const page = this.mine(context);
		const refusal = page && (await this.refusal(context, page.shows(false)));
		if (refusal) return { ok: false, text: refusal };
		const ads = page?.info.ads;
		const here = !page ? "No page is open." : !ads ? "Nothing is left out of this page: it is the user's own, or they have switched that off."
			: ads.shown ? `Everything is let in on ${hostOf(page.url)}. "on" leaves ads out there again.`
			: ads.count ? `Left out of this page so far, by network or own rule:\n${ads.by.map(({ name, count }) => `- ${name}: ${count}`).join("\n")}` : "Nothing had to be left out of this page so far.";
		const rules = this.tabs.own.list().map(({ text, by, at, site }) => `- ${text} (${by === "user" ? "the user's" : "yours, or another session's"}${at ? `, ${date(at)}` : ""}${site && `, added on ${site}`})`);
		return { ok: true, text: `${here}\n\n${rules.length ? `The own rules, the newest first:\n${rules.join("\n")}` : "There are no own rules."}` };
	}

	/** A script of the model's and a password of the vault are never on the same page: it could read that there and say it in any other form. */
	private apart({ session }: ToolContext, from: "script" | "vault"): void {
		const met = this.tabs.of(session.id).find((page) => page.isMarked(from));
		const [was, will] = from === "vault" ? ["The vault has filled something in", "A script can run"] : ["A script of yours ran", "The vault can fill something in"];
		if (met) throw new Error(`${was} on ${short(met.url)}. ${will} once that page was loaded again: the action "reload", or browser_open.`);
	}

	private entries = async ({ host, session }: ToolContext, at: string, of: "login" | "card") =>
		(session.asking === "secure" ? [] : await host.secrets.fits(at)).filter(({ kind }) => kind === of);
	/** For the model: the entries for the sign-in form and the payment form on the page. */
	private async offers(page: Page, context: ToolContext): Promise<string[]> {
		const all = async (form: { at: string } | null, of: "login" | "card") => (form ? await this.entries(context, form.at, of) : []);
		const logins = await page.signing().then((form) => all(form, "login")).catch(() => []), cards = await page.paying().then((form) => all(form, "card")).catch(() => []);
		return [
			...(logins.length ? [`The user's vault has for this sign-in: ${listed(logins)}. browser_act with the action "fill" signs in with it.`] : []),
			...(cards.length ? [`The user's vault has for this payment form: ${listed(cards)}. browser_act with the action "fill" and that name as "text" fills it in and sends nothing.`] : []),
		];
	}

	/** What "fill" is for: the payment form when a card is named, or no name is given and no password is asked for; else the sign-in. */
	private async planned(page: Page, args: Args, context: ToolContext) {
		await this.usable(context);
		this.apart(context, "script");
		const target = text(args, "target"), name = text(args, "text");
		const form = await page.paying(target);
		const cards = form ? await this.entries(context, form.at, "card") : [];
		if (!form || cards.some((one) => one.name === name)) return form ? this.card(page, form, cards, name) : this.sign(page, args, context);
		const signing = await page.signing(target).catch(() => null);
		// A shop's form asks for an address too, and that alone is no sign-in, unless one is named.
		const isMeant = signing && (signing.password || (name && (await this.entries(context, signing.at, "login")).some((one) => one.name === name)));
		return isMeant ? this.sign(page, args, context) : this.card(page, form, cards, name);
	}

	private card(page: Page, form: Paying, cards: Awaited<ReturnType<BrowserTools["entries"]>>, name: string) {
		const entry = name ? cards.find((one) => one.name === name) : cards.length === 1 ? cards[0] : null;
		if (!cards.length) throw new Error(`The vault has no card for ${form.at}. One goes only over https. The user can add one on the page "Vault", or type it in on the page "Browser".`);
		if (!entry) throw new Error(`The vault has ${name ? `no card "${clip(name, 80)}"` : "several cards"}: "text" is one of ${listed(cards)}.`);
		const asked = form.fields.map((field) => (field === "month" || field === "year" ? "until" : field));
		const fields = ["number", "holder", "until", "code"].filter((field) => asked.includes(field) && entry.fields.includes(field));
		if (!fields.includes("number")) throw new Error(`"${entry.name}" has no number in the vault. The user can add it on the page "Vault".`);
		return { form, paying: form, entry, fields, judged: JSON.stringify([page.whose(), entry.name, fields, form.to]) };
	}

	/** The sign-in form, and the entry of the vault for it. `judged`: all that the user's yes, or none, was for. */
	private async sign(page: Page, args: Args, context: ToolContext) {
		const form = await page.signing(text(args, "target"));
		if (!form) throw new Error("There is no sign-in form to be seen on the page. Go to it first.");
		const all = await this.entries(context, form.at, "login");
		const name = text(args, "text");
		const entry = name ? all.find((one) => one.name === name) : all.length === 1 ? all[0] : null;
		if (!all.length) throw new Error(`The vault has no sign-in for ${form.at}. The user can add one on the page "Vault", or sign in by hand on the page "Browser".`);
		if (!entry) throw new Error(`The vault has ${name ? `no sign-in "${clip(name, 80)}"` : "several"} for ${form.at}: "text" is one of ${listed(all)}.`);
		const fields = (["user", "password"] as const).filter((field) => form[field] && entry.fields.includes(field));
		if (form.password ? !fields.includes("password") : !fields.length) throw new Error(`"${entry.name}" has no ${form.password ? "password" : "user name"} in the vault. The user can add it on the page "Vault".`);
		return { form, paying: null, entry, fields: fields as string[], judged: JSON.stringify([page.whose(), entry.name, fields, form.to, form.button, form.does]) };
	}

	private async filling(args: Args, context: ToolContext): Promise<Check> {
		const page = this.page(context);
		const { form: { at, to, button, does }, paying, entry: { label, asks }, judged } = await this.planned(page, args, context);
		this.judge(this.note("act", args, context), { page: page.id, places: judged, does, asks: [] });
		const place = await placeOf(at);
		const needs: Need[] = to === at ? [] : [{
			why: paying ? `Fills in the card "${label}" on ${place.name}, in a form that goes to ${to}` : `Sends the sign-in "${label}" for ${place.name} to ${to}`, always: true, once: true,
			...(paying && !asks && { final: true as const }), // Else the vault itself asks, and once is enough.
			again: { keys: [`browser.${paying ? "card" : "signin"}:${at} ${to}`], label: `for this ${paying ? "form" : "sign-in"} to ${to} in this session`, until: "session" },
		}];
		if (does && !MINE.includes(place.kind)) needs.push(does === "buys" ? forBuying(place, `"${button}"`) : forSending(place, `the sign-in "${label}", with ${button ? `"${button}"` : "Enter"}`));
		return { title: paying ? `Fill in the card "${clip(label, 80)}" on ${place.name}` : `Sign in to ${place.name} as "${clip(label, 80)}"`, inPlan: "In Plan mode pages can only be opened, read and scrolled.", needs, to: [to] };
	}

	private async fill(page: Page, args: Args, context: ToolContext): Promise<ToolResult> {
		const { form, paying, entry, fields, judged } = await this.planned(page, args, context);
		const before = this.judged.get(this.note("act", args, context));
		if (before?.page !== page.id || before.places !== judged) throw new Error("The form has changed since this was planned, so nothing was filled in. Look at the page again with browser_read.");
		const values = await context.host.secrets.take(context, { name: entry.name, fields, who: "the browser", at: form.at });
		if (fields.some((field) => !values[field])) throw new Error(`"${entry.name}" is no longer whole in the vault.`);
		// The vault may have asked the user, and that takes time.
		const now = await this.planned(page, args, context);
		if (now.judged !== judged) throw new Error("The form has changed while the user was asked, so nothing was filled in. Look at the page again with browser_read.");
		if (now.paying) {
			await page.pay(now.paying, values);
			const left = now.paying.fields.map((field) => (/month|year/.test(field) ? "until" : field)).filter((field, n, all) => !fields.includes(field) && all.indexOf(field) === n);
			await page.settle(context.signal);
			return this.reading(context, page, undefined, [
				`The card "${entry.label}" is filled in: ${fields.join(", ")}. Nothing was sent.${left.length ? ` The vault doesn't have its ${left.join(", ")}: the user types that in on the page "Browser".` : ""}`,
			]);
		}
		if (paying || !("password" in now.form)) return { ok: false, text: "The form is another one now. Look at the page again with browser_read." };
		page.deed = form.does || "sends";
		await page.sign(now.form, values, context.signal);
		return this.reading(context, page);
	}

	/** What a request of the page sent under this name, and where it goes in the vault. No answer and no error has the value in it. */
	private async found(args: Args, context: ToolContext): Promise<{ page: Page; place: Place; sent: string; name: string; connector: string; value: string; judged: string; replaces: boolean }> {
		const page = await this.usable(context);
		const [sent, name] = [text(args, "text"), text(args, "name")];
		const connector = /^connectors\/([a-z0-9-]+)\/[A-Za-z0-9._-]{1,80}$/.exec(name)?.[1];
		if (!connector) throw new Error('"name" is what it is called in the vault: connectors/<connector>/<name>.');
		const request = this.request(page, text(args, "target"));
		const url = request.url.replace(/^ws/, "http");
		const headers = Object.entries(request.sent);
		const value = headers.find(([one]) => one.toLowerCase() === sent.toLowerCase())?.[1] ?? (await page.cookies(url)).find((cookie) => cookie.name === sent)?.value;
		if (!value) throw new Error(`Request #${request.id} sent no header "${sent}", and there is no such cookie for it. Its headers: ${headers.map(([one]) => one).join(", ")}.`);
		const replaces = (await context.host.secrets.names()).includes(name) && (await context.host.secrets.get(name, "the browser")) !== value;
		const place = await placeOf(url);
		return { page, place, sent, name, connector, value, judged: [place.name, replaces].join(" "), replaces };
	}

	private async keeping(args: Args, context: ToolContext): Promise<Check> {
		const { page, place, sent, name, connector, judged, replaces } = await this.found(args, context);
		this.judge(this.note("act", args, context), { page: page.id, places: judged, does: "", asks: [] });
		const needs: Need[] = MINE.includes(place.kind) ? [] : [{ why: `Puts "${clip(sent, 80)}" of ${place.name} into the vault as "${name}": with it the connector ${connector} can act there in your name` }];
		if (replaces) needs.push({ why: `Puts it in place of the "${name}" that the vault has, which is gone for good then`, always: true, final: true });
		return { title: `Keep "${clip(sent, 80)}" of ${place.name} in the vault as "${name}"`, inPlan: "In Plan mode nothing is put into the vault.", needs };
	}

	private async keepFor(args: Args, context: ToolContext): Promise<ToolResult> {
		const { page, name, value, judged, replaces } = await this.found(args, context);
		const before = this.judged.get(this.note("act", args, context));
		if (before?.page !== page.id || before.places !== judged) throw new Error("The page or the vault has changed since this was planned, so nothing was kept. Look at the requests again with browser_read.");
		await context.host.secrets.set(name, value, "the browser");
		context.did({ changed: [toldOf("setting", `${name} in the vault`, replaces ? "changed" : "new")] });
		return { ok: true, text: `Kept as "${name}" in the vault.` };
	}

	private action(args: Args): string {
		const action = text(args, "action");
		if (!ACTIONS.includes(action)) throw new Error(`"action" is one of ${ACTIONS.join(", ")}.`);
		return action;
	}

	/** What a reload would do once more, when a form led to the page. */
	private resent(context: ToolContext, action: string): About | null {
		const page = this.page(context);
		return action === "reload" && page.resends ? { name: "the form that led to this page, once more", does: page.resends, secret: false, frame: page.target } : null;
	}

	/** What a script does; one that may load the page again does what led there once more. */
	private goes = (script: string, page: Page) => (/\b(reload|location|history|navigation)\b/.test(script) ? page.resends : "");
	private scripted = (script: string, page: Page): About["does"] => (onlyReads(script) ? "" : this.goes(script, page) === "buys" || buys(script) ? "buys" : "sends");

	private script(args: Args): string {
		const script = text(args, "script");
		if (!script) throw new Error('"script" is empty.');
		return script;
	}

	/** The element that is meant, and what using it would do. */
	private async aim(page: Page, action: string, args: Args): Promise<{ element: Element | null; about: About | null }> {
		const target = text(args, "target");
		const free = action === "press" || action === "type";
		const element = target || !free ? await page.find(target) : null;
		const key = text(args, "text").replace(/^.*\+\s*(?=.)/, "");
		const enter = action === "press" ? /^(enter|return)$/i.test(key) : action === "type" && args.submit === true;
		// Whatever has a target is clicked first; a letter that is typed can be the space that presses a button.
		const clicks = element ? !["right_click", "select"].includes(action) : action === "type" || /^(space)?$/i.test(key);
		const about = await page.about(element, false);
		const deeds = [clicks && about?.does, enter && (await page.about(element, true))?.does].map((does) => WORST.indexOf(does || ""));
		return { element, about: about && { ...about, does: WORST[Math.max(...deeds)] } };
	}

	private async act(page: Page, action: string, element: Element | null, args: Args, signal: AbortSignal, press: (key: string, stays?: () => boolean) => Promise<void>): Promise<void> {
		const written = typeof args.text === "string" ? args.text : text(args, "text");
		if (["press", "select"].includes(action) && !written) throw new Error(`"text" is missing: the ${action === "press" ? "key to press" : "option to select"}.`);
		if (action === "press" && element) await page.click(element);
		const deeds: Record<string, () => unknown> = {
			click: () => page.click(element as Element),
			double_click: () => page.click(element as Element, "left", 2),
			right_click: () => page.click(element as Element, "right"),
			hover: () => element && page.hover(element),
			type: async () => {
				const stays = await page.type(written, element);
				// A page that sends itself off with the last letter needs no Enter, and what comes after it gets none.
				if (args.submit === true && stays()) await press("Enter", stays).catch((error) => {
					if (stays()) throw error;
				});
			},
			press: () => (element ? press(written) : page.press(written)),
			select: () => page.choose(element as Element, written),
			check: async () => (await page.checked(element as Element)) || page.click(element as Element),
			uncheck: async () => (await page.checked(element as Element)) && page.click(element as Element),
			scroll: () => page.scroll(written.toLowerCase(), element),
			back: () => page.history(-1),
			forward: () => page.history(1),
			reload: () => page.reload(),
			wait: () => (written ? page.wait(written, signal) : new Promise((done) => setTimeout(done, 1_000))),
			close: async () => {
				page.close();
				while (!page.gone) await new Promise((done) => setTimeout(done, 20));
			},
		};
		await deeds[action]();
	}

	/** The addresses of all that a look at a page shows. */
	private seen(page: Page, args: Args): string[] {
		const what = text(args, "what");
		const request = what === "request" ? page.requests.find(({ id }) => String(id) === text(args, "id").replace("#", "")) : undefined;
		const said = what === "console" ? page.said.map(({ from }) => from) : [];
		return [...page.shows(what.endsWith("screenshot")), ...said, ...(request ? [request.url.replace(/^ws/, "http")] : [])];
	}

	private request(page: Page, number: string): Request {
		const request = page.requests.find(({ id }) => String(id) === number.replace("#", ""));
		if (!request) throw new Error(`There is no request with this number. browser_read with what "network" gives the numbers; the list begins anew with each browser_open.`);
		return request;
	}

	private async look(page: Page, args: Args, context: ToolContext): Promise<ToolResult> {
		const what = text(args, "what") || "page";
		const filter = text(args, "filter").toLowerCase();
		const only = (lines: string[]) => (filter ? lines.filter((line) => line.toLowerCase().includes(filter)) : lines);
		if (what === "page") {
			const result = await this.reading(context, page);
			return filter && result.ok ? { ok: true, text: only(result.text.split("\n")).join("\n") || `No line of the page has "${text(args, "filter")}" in it.` } : result;
		}
		if (what === "console") {
			const lines = only(page.said.map(({ kind, text, where }) => `${kind}: ${text}${where && ` (${where})`}`));
			return { ok: true, text: lines.join("\n") || "There is nothing in the console." };
		}
		if (what === "network") return { ok: true, text: only(page.requests.map(line)).join("\n") || "There are no such requests since the page was opened." };
		if (what === "request") {
			return { ok: true, text: await details(page, this.request(page, text(args, "id")), this.tabs.hidden) };
		}
		if (!READS.includes(what)) throw new Error(`"what" is one of ${READS.join(", ")}.`);
		if (page.isMarked("card")) throw new Error("A card of the vault stands on this page, so there is no picture of it. browser_read gives its text; after the next page or a reload there are pictures again.");
		const full = what === "full_screenshot";
		const { jpeg, from, to, height } = await page.screenshot(full ? (number(args, "from") ?? 0) : null);
		const path = this.store(context.session.id, jpeg);
		const part = !full ? "" : from === 0 && to >= height ? ", the whole page" : `, cut: px ${from} to ${to} of ${height}`;
		const next = full && to < height ? `\nThe next part: browser_read with "what": "full_screenshot", "from": ${to}.` : "";
		return { ok: true, text: `A picture of ${page.url}${part}: ${path}${next}`, files: [path] };
	}
}

const listed = (entries: { name: string; label: string }[]) => entries.map(({ name, label }) => (label === name ? name : `${name} ("${clip(label, 80)}")`)).join(", ");

const WORDS: Record<string, string> = {
	fill: "Fill in", keep: "Keep", click: "Click", double_click: "Double-click", right_click: "Right-click", hover: "Point at", type: "Type into", press: "Press", select: "Select in", check: "Check", uncheck: "Uncheck",
	scroll: "Scroll", back: "Go back", forward: "Go forward", reload: "Reload", wait: "Wait", close: "Close the window",
};
const short = (url: string) => clip(url.replace(/^https?:\/\/|[?#].*$/g, "").replace(/\/$/, ""), 80);

function line({ id, method, url, type, status, failed, took, size, cached }: Request): string {
	const result = failed === LEFT_OUT ? failed : failed ? `failed (${failed})` : (status ?? (took === undefined ? "waits" : "came"));
	const more = [took !== undefined && type !== "WebSocket" && `${took} ms`, size && (size < 1_024 ? `${size} B` : `${(size / 1_024).toFixed(1)} KB`), cached && "from the cache"];
	return [`#${id}`, method, result, type, ...more.filter(Boolean), url].join(" ");
}

async function details(page: Page, request: Request, hidden: Hidden): Promise<string> {
	const headers = (all: Record<string, string>) => Object.entries(all).map(([name, value]) => hidden.header(name, value));
	const lines = [line(request), "", "Sent:", ...headers(request.sent)];
	if (request.body) lines.push("", clip(hidden.clean(request.body), 20_000));
	if (!request.got) return lines.join("\n");
	lines.push("", `Answered ${request.status} ${request.words}:`, ...headers(request.got), "");
	const { text, bytes } = await page.body(request).catch((error: Error) => ({ text: `(The browser has the body no more: ${error.message})`, bytes: null }));
	lines.push(bytes === null ? text || "(no body)" : `(${bytes} bytes of ${request.mime || "an unknown type"})`);
	return lines.join("\n");
}

async function storage(page: Page, action: string, kind: string, name: string, value: string): Promise<string> {
	if (!["get", "set", "delete", "clear"].includes(action)) throw new Error('"action" is get, set, delete or clear.');
	if (!["cookies", "local", "session"].includes(kind)) throw new Error('"kind" is cookies, local or session.');
	if ((action === "set" || action === "delete") && !name) throw new Error('"name" is missing.');
	if (kind === "cookies") {
		const all = (await page.cookies()).filter((cookie) => !name || cookie.name === name);
		if (action === "set") await page.setCookie(name, value);
		else if (action !== "get") for (const cookie of all) await page.removeCookie(cookie.name);
		else {
			return all.map((cookie) => {
				const shown = cookie.httpOnly || isSecret(cookie.name) ? `(hidden, ${cookie.value.length} characters)` : cookie.value;
				const more = [cookie.domain, cookie.path, cookie.expires > 0 ? `until ${new Date(cookie.expires * 1_000).toISOString()}` : "until the browser ends", cookie.httpOnly && "httpOnly", cookie.secure && "secure"];
				return `${cookie.name}: ${shown} (${more.filter(Boolean).join(", ")})`;
			}).join("\n") || "There are no cookies.";
		}
		return "Done.";
	}
	const store = `${kind}Storage`;
	const key = JSON.stringify(name);
	const did = await page.run({
		get: name ? `${store}.getItem(${key}) ?? "(nothing)"` : `({ ...${store} })`, set: `${store}.setItem(${key}, ${JSON.stringify(value)}); "Done."`,
		delete: `${store}.removeItem(${key}); "Done."`, clear: `${store}.clear(); "Done."`,
	}[action as "get"]);
	return action === "get" && name && isSecret(name) ? `(hidden, ${did.length} characters)` : did;
}
