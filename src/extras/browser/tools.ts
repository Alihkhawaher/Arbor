/** The model's tools for the browser. What it does on the pages of others, signed in as the user, it asks for; its own work it doesn't. */

import { lookup } from "node:dns/promises";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { join, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import type { Args, Check, Need, SessionInfo, Tool, ToolContext, ToolResult } from "../../api";
import { nearby } from "../../net";
import { text } from "../args";
import type { Line } from "../memory/store";
import { clip } from "../memory/text";
import { address, type Tabs } from "./index";
import type { About, Element, Page, Request } from "./page";
import { buys } from "./scripts";
import { isSecret } from "./secrets";

const ACTIONS = ["click", "double_click", "right_click", "hover", "type", "press", "select", "check", "uncheck", "scroll", "back", "forward", "reload", "wait", "close"];
/** These only look around. */
const LOOKS = ["hover", "scroll", "back", "forward", "reload", "wait", "close"];
const READS = ["page", "screenshot", "full_screenshot", "console", "network", "request"];
/** What in a script may send something, or do as a click does. */
const SENDS = /\b(fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|submit|requestSubmit|click|dispatchEvent|open|axios|ajax|import)\b|\blocation\b|\.src\b/;

const GIVES = "It gives the page's text, in it what can be used as [7] button \"Save\", and what went wrong since the last look: errors in the console, requests that failed or were answered 400 or more.";
const SHOP = "The user sees the page live and can use it too.";

/** Where a page is, for the questions: this computer's own pages, its network, a file, or a site. */
interface Place { kind: "own" | "near" | "file" | "web"; name: string }

async function placeOf(url: string): Promise<Place> {
	const { protocol, hostname, host } = new URL(url);
	if (protocol === "file:") return { kind: "file", name: fileURLToPath(url) };
	if (!/^https?:$/.test(protocol) || /^(localhost|.*\.localhost|127\.[\d.]+|0\.0\.0\.0|\[::1?\])$/.test(hostname)) return { kind: "own", name: host || url };
	if (nearby(url)) return { kind: "near", name: host };
	if (isIP(hostname)) return { kind: "web", name: host };
	// A name of the internet can lead into this network all the same.
	const late = new Promise<[]>((done) => setTimeout(done, 3_000, []).unref());
	const found = await Promise.race([lookup(hostname, { all: true }).catch(() => []), late]);
	const inside = found.some(({ address, family }) => nearby(`http://${family === 6 ? `[${address}]` : address}`));
	return { kind: inside ? "near" : "web", name: host };
}

const keyOf = (place: Place) => `browser:${place.name}`;
/** One question for each site; a plain yes counts until the session ends. */
const forSite = (place: Place, why: string): Need => ({ why, once: true, again: { keys: [keyOf(place)], label: `for ${place.name} in this project`, until: "project" } });

export class BrowserTools {
	/** What a call was judged by: where the page was, and what it seemed to do. It is done only if that is still so. */
	private readonly judged = new Map<string, { page: string; place: string; does: About["does"] }>();
	private readonly remembered = new WeakMap<Page, number>();

	constructor(private readonly tabs: Tabs, private readonly pictures: string, private readonly keep: (session: SessionInfo, lines: Line[]) => void) {}

	forget = (session: string) => rmSync(join(this.pictures, session), { recursive: true, force: true });

	private page(context: ToolContext): Page {
		const page = this.tabs.current(context.session.id);
		if (!page) throw new Error("No page is open. Open one with browser_open.");
		page.used = Date.now();
		return page;
	}

	private note(name: string, args: Args, context: ToolContext): string {
		if (this.judged.size > 200) this.judged.clear();
		return `${context.session.id} ${name} ${JSON.stringify(args)}`;
	}

	/** The questions for using a page. */
	private async needs(key: string, page: Page, does: About["does"], what: string): Promise<Need[]> {
		const place = await placeOf(page.url);
		this.judged.set(key, { page: page.id, place: place.name, does });
		if (place.kind === "own" || place.kind === "file") return [];
		const needs = [forSite(place, `Uses ${place.name} in your name`)];
		if (does === "buys") needs.push({ why: `May buy or pay something on ${place.name}: ${what}`, always: true });
		if (does === "sends") {
			needs.push({
				why: `Sends something to ${place.name}: ${what}`, always: true, once: true,
				again: { keys: [`browser.send:${place.name}`], label: `for what is sent to ${place.name} in this session`, until: "session" },
			});
		}
		return needs;
	}

	/** The question to the user took time: is it still the same page and the same deed? */
	private async same(key: string, page: Page, does: About["does"]): Promise<void> {
		const before = this.judged.get(key);
		const order = ["", "sends", "buys"];
		const { kind, name } = await placeOf(page.url);
		if (before?.page === page.id && before.place === name && (kind === "own" || kind === "file" || order.indexOf(does) <= order.indexOf(before.does))) return;
		throw new Error(`The page has changed since this was planned, so nothing was done. It is at ${page.url} now; look at it with browser_read.`);
	}

	/** Runs a call, ends soon after the user's stop, and puts the requests that it made into the memory. */
	private async work(context: ToolContext, page: Page, work: () => Promise<ToolResult>): Promise<ToolResult> {
		const { signal } = context;
		signal.throwIfAborted();
		let stop = () => {};
		const stopped = new Promise<never>((_, fail) => signal.addEventListener("abort", (stop = () => fail(new Error("Stopped."))), { once: true }));
		try {
			const result = await Promise.race([work(), stopped]);
			return { ...result, text: page.hidden.clean(result.text) };
		} finally {
			signal.removeEventListener("abort", stop);
			page.accept = false;
			this.remember(context.session, page);
		}
	}

	private remember(session: SessionInfo, page: Page): void {
		const from = this.remembered.get(page) ?? 0;
		// Pictures, styles and the like tell nothing later.
		const fresh = page.requests.filter(({ id, type, failed, status = 0 }) => id > from && (failed || status >= 400 || /^(Document|XHR|Fetch|EventSource|WebSocket)$/.test(type)));
		this.remembered.set(page, page.requests.at(-1)?.id ?? from);
		this.keep(session, fresh.map((request) => ({
			item: null, at: request.at, kind: "network", text: page.hidden.clean([line(request), clip(request.body, 2_000)].filter(Boolean).join("\n")),
		})));
	}

	/** What the session's page shows now, for the model. It may be another page than before: a new window. */
	private async reading(context: ToolContext, before: Page, status?: number, more: string[] = []): Promise<ToolResult> {
		const page = this.tabs.current(context.session.id);
		const said = () => [...(page === before ? [] : before.problems()), ...more, ...(page?.problems() ?? [])];
		if (!page) return { ok: true, text: ["No page is open any more.", ...said()].join("\n") };
		if (page !== before) await page.settle(context.signal);
		const place = await placeOf(page.url);
		const { session, host } = context;
		const known = session.asking === "bypass" || host.allowed(session.id, keyOf(place)) || [...this.judged].some(([key, { place: name }]) => name === place.name && key.startsWith(`${session.id} `));
		if (place.kind === "near" && !known) {
			return { ok: false, text: `The page led to ${page.url}, in this computer's own network. The user is asked before you see it: browser_read does that.` };
		}
		const { title, url, text, top, height, view } = await page.read();
		const where = height > view + 1 ? `\nThe window shows ${view} px from ${top} on, of ${height} px.` : "";
		const wrong = said();
		return {
			ok: true, text: [
				`${title || "(no title)"}: ${url}${status === undefined ? "" : ` (answered ${status})`}${where}`, text || "(The page has no text.)",
				wrong.length ? `Since the last look:\n${wrong.map((line) => `- ${line}`).join("\n")}` : "Nothing went wrong since the last look.",
			].join("\n\n"),
		};
	}

	readonly tools: Tool[] = [
		{
			name: "browser_open", kind: "browser", mostChars: 24_000,
			about: `Opens a web page in Arbor's browser, or an HTML file. ${SHOP} To see a page you are building, start its server in the background first. Only to read a public page, another tool for the web is quicker if you have one. ${GIVES}`,
			schema: {
				type: "object", required: ["url"], additionalProperties: false,
				properties: { url: { type: "string", description: "https://example.com, localhost:3000, or a file's path." } },
			},
			check: async (args, context) => {
				const url = address(text(args, "url"), context.session.folder);
				const place = await placeOf(url);
				this.judged.set(this.note("open", args, context), { page: "", place: place.name, does: "" });
				const needs: Need[] = place.kind === "near" ? [forSite(place, `Opens ${place.name}, in your own network`)] : [];
				const inside = relative(context.session.folder, place.name);
				if (place.kind === "file" && (inside.startsWith("..") || isAbsolute(inside)) && !context.host.attached(context.session.id).includes(place.name)) {
					needs.push({ why: `Opens ${place.name}, outside of the session's folder` });
				}
				return { title: `Open ${clip(url, 150)}`, inPlan: true, needs };
			},
			run: async (args, context) => {
				const url = address(text(args, "url"), context.session.folder);
				let page = this.tabs.current(context.session.id);
				await page?.free(context.signal);
				page ??= await this.tabs.create(context.session.id);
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
					action: { type: "string", enum: ACTIONS, description: '"type" replaces what a field holds. "wait" waits for a text, or one second. "close" closes a window that the page opened.' },
					target: { type: "string", description: "What to act on: a number from the page's text, a CSS selector, or the text a person sees on it." },
					text: { type: "string", description: "What to type; the key to press (Enter, Escape, Control+A); the option to select; up, down, top or bottom to scroll; the text to wait for." },
					submit: { type: "boolean", description: "With type: Enter afterwards." },
					accept: { type: "boolean", description: "Says yes to a question box that the page shows meanwhile. Without it the answer is no." },
				},
			},
			check: async (args, context) => {
				const action = this.action(args);
				const page = this.page(context);
				const looks = LOOKS.includes(action);
				const about = looks ? null : await this.aim(page, action, args).then(({ about }) => about);
				const written = text(args, "text");
				const name = about && text(args, "target") ? about.name : text(args, "target");
				const title = `${WORDS[action]}${name ? ` "${clip(name, 80)}"` : ""}${action === "press" || (looks && written) ? ` ${clip(written, 40)}` : ""} on ${short(page.url)}`;
				const check: Check = { title, inPlan: looks || "In Plan mode pages can only be opened, read and scrolled.", needs: [] };
				if (written && !looks && !about?.secret && action !== "press") check.detail = written;
				if (!looks) check.needs = await this.needs(this.note("act", args, context), page, about?.does ?? "", `"${about?.name}"`);
				return check;
			},
			run: async (args, context) => {
				const action = this.action(args);
				const page = this.page(context);
				return this.work(context, page, async () => {
					await page.free(context.signal);
					let element: Element | null = null;
					if (!LOOKS.includes(action)) {
						const aim = await this.aim(page, action, args);
						await this.same(this.note("act", args, context), page, aim.about?.does ?? "");
						element = aim.element;
					} else if (text(args, "target") && action !== "wait") element = await page.find(text(args, "target"));
					page.accept = args.accept === true;
					await this.act(page, action, element, args, context.signal);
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
					filter: { type: "string", description: "Only lines with this in them: of the page, the console or the requests." },
				},
			},
			check: async (args, context) => {
				const page = this.page(context);
				const place = await placeOf(page.url);
				this.judged.set(this.note("read", args, context), { page: page.id, place: place.name, does: "" });
				const what = text(args, "what") || "page";
				return { title: `Look at ${short(page.url)}: ${what.replace("_", " ")}`, inPlan: true, needs: place.kind === "near" ? [forSite(place, `Shows the model ${place.name}, in your own network`)] : [] };
			},
			run: async (args, context) => {
				const page = this.page(context);
				return this.work(context, page, () => this.look(page, args, context));
			},
		},
		{
			name: "browser_run", kind: "browser", mostChars: 24_000,
			about: "Runs JavaScript in the open page and gives its value: an expression, or lines of which the last one counts; await works. For what the other browser tools can't do: the state of an app, its functions, a measurement.",
			schema: { type: "object", required: ["script"], additionalProperties: false, properties: { script: { type: "string" } } },
			check: async (args, context) => {
				const script = this.script(args);
				const page = this.page(context);
				const does = buys(script) ? "buys" : SENDS.test(script) ? "sends" : "";
				return {
					title: `Run a script on ${short(page.url)}`, detail: script, detailKind: "command", inPlan: "In Plan mode no script runs in a page.",
					needs: await this.needs(this.note("run", args, context), page, does, "the script below"),
				};
			},
			run: async (args, context) => {
				const script = this.script(args);
				const page = this.page(context);
				return this.work(context, page, async () => {
					await page.free(context.signal);
					await this.same(this.note("run", args, context), page, "");
					const value = await page.run(script);
					await page.settle(context.signal);
					const wrong = page.problems();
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
				const page = this.page(context);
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
					await this.same(this.note("storage", args, context), page, "");
					return { ok: true, text: await storage(page, text(args, "action"), text(args, "kind"), text(args, "name"), typeof args.value === "string" ? args.value : "") };
				});
			},
		},
	];

	private action(args: Args): string {
		const action = text(args, "action");
		if (!ACTIONS.includes(action)) throw new Error(`"action" is one of ${ACTIONS.join(", ")}.`);
		return action;
	}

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
		const key = text(args, "text");
		const enter = action === "press" ? /^(enter|return)$/i.test(key) : args.submit === true;
		const about = await page.about(element, enter);
		const acts = action.endsWith("click") ? action !== "right_click" : action === "press" ? enter || /^(space)?$/i.test(key) : enter;
		return { element, about: about && { ...about, does: acts ? about.does : "" } };
	}

	private async act(page: Page, action: string, element: Element | null, args: Args, signal: AbortSignal): Promise<void> {
		const written = typeof args.text === "string" ? args.text : text(args, "text");
		if (["press", "select"].includes(action) && !written) throw new Error(`"text" is missing: the ${action === "press" ? "key to press" : "option to select"}.`);
		if (action === "press" && element) await page.click(element);
		const deeds: Record<string, () => unknown> = {
			click: () => page.click(element as Element),
			double_click: () => page.click(element as Element, "left", 2),
			right_click: () => page.click(element as Element, "right"),
			hover: () => element && page.hover(element),
			type: async () => {
				await page.type(written, element);
				if (args.submit === true) await page.press("Enter");
			},
			press: () => page.press(written),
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
			const request = page.requests.find(({ id }) => String(id) === text(args, "id").replace("#", ""));
			if (!request) throw new Error(`There is no request with this "id". browser_read with what "network" gives the numbers; the list begins anew with each browser_open.`);
			return { ok: true, text: await details(page, request) };
		}
		if (!READS.includes(what)) throw new Error(`"what" is one of ${READS.join(", ")}.`);
		const picture = await page.screenshot(what === "full_screenshot");
		const folder = join(this.pictures, context.session.id);
		mkdirSync(folder, { recursive: true });
		const path = join(folder, `${Date.now()}.jpg`);
		writeFileSync(path, picture);
		return { ok: true, text: `A picture of ${page.url}${what === "full_screenshot" ? ", the whole page" : ""}: ${path}`, files: [path] };
	}
}

const WORDS: Record<string, string> = {
	click: "Click", double_click: "Double-click", right_click: "Right-click", hover: "Point at", type: "Type into", press: "Press", select: "Select in", check: "Check", uncheck: "Uncheck",
	scroll: "Scroll", back: "Go back", forward: "Go forward", reload: "Reload", wait: "Wait", close: "Close the window",
};
const short = (url: string) => clip(url.replace(/^https?:\/\/|[?#].*$/g, "").replace(/\/$/, ""), 80);

function line({ id, method, url, type, status, failed, took, size, cached }: Request): string {
	const result = failed ? `failed (${failed})` : (status ?? "waits");
	const more = [took !== undefined && type !== "WebSocket" && `${took} ms`, size && (size < 1_024 ? `${size} B` : `${(size / 1_024).toFixed(1)} KB`), cached && "from the cache"];
	return [`#${id}`, method, result, type, ...more.filter(Boolean), url].join(" ");
}

async function details(page: Page, request: Request): Promise<string> {
	const headers = (all: Record<string, string>) => Object.entries(all).map(([name, value]) => page.hidden.header(name, value));
	const lines = [line(request), "", "Sent:", ...headers(request.sent)];
	if (request.body) lines.push("", clip(request.body, 20_000));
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
