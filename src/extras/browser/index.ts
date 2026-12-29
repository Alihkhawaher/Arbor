/** The browser: its pages, whose they are, and what a screen asks of them. It starts with the first page and ends with the last. */

import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type Browser, type BrowserPage, type BrowserRule, type Host, OWN, type SessionInfo } from "../../api";
import { nearby } from "../../net";
import { toldOf } from "../args";
import { isFar, realOf, remove, siteOf, UNKNOWN } from "../place";
import { Hidden } from "../secrets";
import { App, PATIENT, type Program, type Shared } from "./app";
import { HIDE, OwnRules } from "./own";
import { hostOf, isGuarded, isLetIn, letIn, networkOf } from "./ads";
import { Connection, type Told } from "./connection";
import { type Around, type Asked, type Left, Page } from "./page";
import { Alike, byOf } from "./shared";
import { madeIn, Sound } from "./sound";
import { Way } from "./way";

/** Pages of sessions at the same time; the one that was used longest ago is closed for a new one. A page takes some 100 MB. */
const PAGES = 16;
/** Windows that a session's page may open by itself. */
const WINDOWS = 8;
const DOWNLOAD = 100 * 1024 * 1024;
/** Whose the pages are that `show_visual` takes a picture of: no session's, and no screen lists them. */
const ASIDE = "aside-";
/** A browser without a page ends so many ms later. */
const IDLE = 30_000;

/** What someone typed, as an address: "localhost:3000", "example.com", a file. */
export function address(given: string, folder = ""): string {
	const text = given.trim();
	const inside = folder && text && resolve(folder, text);
	// Even to look whether it is there would be a visit to another computer.
	const file = isAbsolute(text) ? text : inside && (isFar(realOf(inside)) || existsSync(inside)) ? inside : "";
	const scheme = /^([a-z][a-z\d+.-]*):(?!\d)/i.exec(text)?.[1].toLowerCase();
	if (!file && scheme && !["http", "https", "file"].includes(scheme) && text !== "about:blank") throw new Error(`Only pages (http, https) and files can be opened, not "${scheme}:".`);
	const full = file ? pathToFileURL(file).href : scheme ? text : `${nearby(`http://${text}`) ? "http" : "https"}://${text}`;
	if (!text || !URL.canParse(full)) throw new Error(`"${given}" is no address. Give one as https://example.com, localhost:3000, or a file's path.`);
	return new URL(full).href;
}

export class Tabs {
	/** In the order they were opened. */
	readonly pages = new Map<string, Page>();
	host: Host | null = null;
	readonly hidden = new Hidden();
	private connection: Promise<Connection> | null = null;
	/** Mutes page by page. Null: this browser doesn't let us, so all of it is silent. */
	private sound: Sound | null = null;
	private silent = false;
	private closing: Promise<void> = Promise.resolve();
	private opening: Promise<unknown> = Promise.resolve();
	/** The private ones. */
	private readonly contexts = new Set<string>();
	private expected: { owner: string | null; context: string; come(page: Page): void; fail(error: Error): void } | null = null;
	private readonly downloads = new Map<string, { page?: Page; name: string }>();
	private counted = 0;
	private idle: NodeJS.Timeout | undefined;
	private telling: NodeJS.Timeout | undefined;

	/** Those of the user's own pages, and in a folder of its own those of each session, which go with it. */
	readonly loaded: string;
	readonly own: OwnRules;
	/** The Windows app, while the browser runs, and what is the same in both. */
	private app: App | null = null;
	private readonly alike: Alike;
	/** Where the Windows app is, or why there is none to ask. Whoever makes this for the user sets it: no test may start the real one. */
	find: () => Promise<Program | string> = async () => "Not looked for.";

	/** `more`: switches for the browser, for tests. */
	constructor(private readonly folder: string, private readonly more: string[] = [], private readonly way = new Way()) {
		this.loaded = join(folder, "downloads");
		this.own = new OwnRules(join(folder, "rules.txt"));
		this.alike = new Alike(folder, this.own, () => this.host);
	}

	/** The page a session works on: the last one that was opened for it or by it. */
	current = (session: string): Page | undefined => [...this.pages.values()].findLast((page) => page.owner === session);

	of = (owner: string | null): Page[] => [...this.pages.values()].filter((page) => page.owner === owner);

	private async launch(): Promise<Connection> {
		this.sound = null;
		this.own.look();
		const part = this.silent ? "" : madeIn(join(this.folder, "sound"));
		const browser = await Connection.start(this.folder, this.more, part);
		try {
			if (part) this.sound = await Sound.start(browser, part);
			return browser;
		} catch {
			this.silent = true;
			await browser.close();
			return this.launch();
		}
	}

	/** Starts the Windows app beside this browser, which doesn't wait for it. */
	private async ask(browser: Promise<Connection>): Promise<void> {
		const program = await this.find();
		if (this.connection !== browser) return;
		if (typeof program === "string") return this.alike.forget();
		const app = App.start(program, (app, hello) => (this.ruled(), this.meet(app, hello)), () => {
			if (this.app !== app) return;
			this.app = null;
			this.ruled();
		});
		this.app = app;
	}

	private meet(app: App, has?: Shared): void {
		this.alike.meet(app, has).then((other) => other && this.ruled(), () => {});
	}

	private start(): Promise<Connection> {
		if (this.connection) return this.connection;
		// The one before has to be gone, as it has the profile.
		const made = this.closing.then(() => this.launch()).then((browser) => {
			browser.hear = (session, method, told) => this.hear(browser, session, method, told);
			browser.ended = () => {
				over();
				for (const page of [...this.pages.values()]) this.lose(page);
			};
			// Nobody else has this profile, so what is left here is of downloads that broke off.
			const loading = `${browser.profile}-loading`;
			rmSync(loading, { recursive: true, force: true });
			mkdirSync(loading);
			browser.tell("", "Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: loading, eventsEnabled: true });
			browser.tell("", "Target.setDiscoverTargets", { discover: true, filter: [{ type: "page" }] });
			browser.tell("", "Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: "page" }] });
			return browser;
		});
		const over = () => {
			if (this.connection !== made) return;
			this.connection = null;
			this.app?.end();
		};
		made.catch(over);
		this.connection = made;
		void this.ask(made).catch(() => {});
		return made;
	}

	/** A context of its own: nothing of the usual profile is in it, nothing of it reaches the disk, and it leads to the internet only. */
	private async private(browser: Connection): Promise<string> {
		const { browserContextId } = await browser.call("", "Target.createBrowserContext", { disposeOnDetach: true, proxyServer: await this.way.open(), proxyBypassList: "<-loopback>" });
		this.contexts.add(browserContextId);
		browser.tell("", "Browser.setDownloadBehavior", { behavior: "deny", browserContextId, eventsEnabled: true });
		return browserContextId;
	}

	/** The user switched a session to Secure or back, or its browser off: what doesn't go with that closes. */
	suit({ id, asking, browser }: SessionInfo): void {
		const secure = asking === "secure";
		for (const page of this.pages.values()) if (page.owner === id && (page.incognito !== secure || (secure && !browser))) page.close();
	}

	/** A new empty page. One after the other, so that it is clear which one comes. */
	async create(owner: string | null, incognito = false): Promise<Page> {
		const others = [...this.pages.values()].filter((page) => page.owner !== null);
		if (owner !== null && others.length >= PAGES) others.sort((a, b) => a.used - b.used)[0].close();
		const made = this.opening.then(async () => {
			for (let tries = 1; ; tries++) {
				const browser = await this.start();
				clearTimeout(this.idle);
				const context = incognito ? await this.private(browser) : "";
				const come = new Promise<Page>((come, fail) => (this.expected = { owner, context, come, fail }));
				// In a window of its own: a page behind another one is drawn no more after it goes elsewhere.
				browser.call("", "Target.createTarget", { url: "about:blank", newWindow: true, ...(context && { browserContextId: context }) }).catch((error) => this.expected?.fail(error));
				const page = await come.finally(() => (this.expected = null));
				// On a busy computer one in a hundred or so never comes to life: it takes an address and shows nothing, for good.
				await page.begun;
				if ((await page.lives()) || tries === 3) return page;
				page.close();
			}
		});
		this.opening = made.catch(() => {});
		return made;
	}

	/** For a picture alone. Who takes it closes it, and with it all `of` its owner. */
	aside = (incognito: boolean): Promise<Page> => this.create(`${ASIDE}${++this.counted}`, incognito);

	private hear(browser: Connection, session: string, method: string, told: Told): void {
		if (session) {
			for (const page of this.pages.values()) if (page.has(session)) return page.hear(session, method, told);
			return;
		}
		if (method === "Target.attachedToTarget") this.attach(browser, told.sessionId, told.targetInfo);
		else if (method === "Target.detachedFromTarget") {
			for (const page of this.pages.values()) if (page.main === told.sessionId) this.lose(page);
		} else if (method === "Target.targetInfoChanged") {
			const { targetId, url } = told.targetInfo;
			// The browser's own pages, such as its settings, are nobody's business.
			if (/^(edge|chrome|devtools|chrome-extension|extension):/.test(url)) [...this.pages.values()].find((page) => page.target === targetId)?.close();
		} else if (method === "Browser.downloadWillBegin") this.download(browser, told);
		else if (method === "Browser.downloadProgress") this.downloaded(browser, told);
	}

	private attach(browser: Connection, session: string, { targetId, openerId, openerFrameId, browserContextId = "" }: { targetId: string; openerId?: string; openerFrameId?: string; browserContextId?: string }): void {
		if (targetId === this.sound?.target) return;
		const incognito = this.contexts.has(browserContextId);
		const all = [...this.pages.values()].filter(({ context }) => context === browserContextId);
		const expected = !openerId && this.expected?.context === (incognito ? browserContextId : "") ? this.expected : null;
		const known = all.find((page) => page.target === openerId);
		const opener = known ?? (expected ? undefined : all.sort((a, b) => b.used - a.used)[0]);
		const owner = opener ? opener.owner : (expected?.owner ?? null);
		const around: Around = {
			hidden: this.hidden, changed: () => this.changed(), frame: (page) => this.host?.tell({ type: "frame", page }),
			judge: (asked, page) => this.judge(asked, page),
			hides: (page, at, words) => this.hides(page, at, words),
			comes: () => this.app?.awake && this.meet(this.app),
			ads: (page) => this.ads(page),
			rules: (page) => ({ watch: this.app?.there ? ["*"] : this.own.watch, script: this.app?.script ?? "", hides: `${HIDE}(${JSON.stringify(this.own.places)}, ${JSON.stringify([page.letIn, ...this.letIn()].filter(Boolean))})` }),
			signedIn: (page, site, user, password) => void (page.incognito || this.offer(page, site, user, password).catch(() => {})), // Without the vault nothing is offered.
			mute: async (page) => (page.incognito ? null : (this.sound?.mute(page.target) ?? null)),
			reached: (page) => this.of(page.owner).some((other) => other !== page && other.isMarked("script")),
		};
		const page = new Page(`${Date.now().toString(36)}-${++this.counted}`, targetId, session, browser, around, owner, known ? known.whose(openerFrameId) : expected ? "" : UNKNOWN, { context: browserContextId, incognito });
		page.deed = opener?.deed ?? "";
		page.opener = opener ?? null;
		if (opener && all.filter((page) => page.owner === owner).length > WINDOWS) {
			opener.news.push("The page tried to open one more window; it has too many already.");
			return page.close();
		}
		this.pages.set(page.id, page);
		if (opener) page.news.push(`The page opened this one in a new window. Close it with the action "close" to come back to ${opener.url}`);
		else if (expected) {
			expected.come(page);
			this.expected = null; // The next one may be a window that a page opens.
		}
		this.changed();
	}

	private letIn = () => (this.host ? letIn(this.host.setting).map(({ name }) => name) : []);
	/** On such a page nothing is left out and nothing hidden, by an own rule neither. */
	isLetIn = (page: Page): boolean => (!!page.letIn && page.letIn === hostOf(page.url)) || (!!this.host && isLetIn(page.url, this.host.setting));

	/** What becomes of a request: undefined, it goes. The own rules come first, and count on the user's own pages as well. */
	private async judge({ url, kind, from, page: at }: Asked, page: Page): Promise<Left | undefined> {
		if (!this.host || this.isLetIn(page)) return;
		const lists = isGuarded(at, this.host.setting);
		if (this.app?.awake) {
			// Where the lists don't count, and there are no own rules, there is nothing to ask.
			if (!/^https?:/.test(url) || (!lists && !this.own.has)) return;
			const said = await this.app.ask("judge", { page: at, ...(/^https?:/.test(from) && { from }), url, kind, ...(!this.wants && { lists: false }) });
			if (said && typeof said.goes === "boolean") return said.goes ? undefined : { by: said.rule ?? said.network ?? hostOf(url), instead: said.instead };
		}
		// Only the Windows app knows which windows are ads.
		const by = kind === "Popup" ? "" : (this.own.judge(url, kind, at) ?? networkOf(url, at, this.host.setting));
		return by ? { by } : undefined;
	}

	private get wants(): boolean {
		return this.host?.setting("browser.ads") === true;
	}

	/** The styles that hide what the lists of the Windows app name on this page. */
	private async hides(page: Page, at: string, words?: string[]): Promise<string | null> {
		if (!this.app?.awake || this.isLetIn(page)) return null;
		const said = await this.app.ask("hide", { page: page.url, at, ...(words && { words }), ...(!this.wants && { lists: false }) }, PATIENT);
		return typeof said?.css === "string" ? said.css : null;
	}

	private ads(page: Page): BrowserPage["ads"] {
		const by = [...page.out].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
		const shown = this.isLetIn(page);
		if (!this.host || !hostOf(page.url) || !(by.length || shown || isGuarded(page.url, this.host.setting))) return;
		return { count: by.reduce((sum, { count }) => sum + count, 0), by, shown };
	}

	/** Lets the ads of the page's site in, or keeps them out again: for good, but of a private page only until it closes. It counts from its next load on. */
	async show(page: Page, shown: boolean): Promise<string> {
		const { url } = page;
		const site = hostOf(url);
		if (!site || !this.host) throw new Error("This page is of no site.");
		if (page.incognito) page.letIn = shown ? site : "";
		else if (this.app?.there) await this.alike.change(this.app, "let in", { page: site, is: shown });
		// The app may be silent, or not have had what stands here.
		if (!page.incognito && shown !== isLetIn(url, this.host.setting)) {
			const all = letIn(this.host.setting);
			// What stood there for a wider site counts for its others no more, either: else this one would stay let in.
			this.host.set(OWN.ads, shown ? [...all.map(({ entry }) => entry), site.replace(/^www\./, "")] : all.filter(({ name }) => site !== name && !site.endsWith(`.${name}`)).map(({ entry }) => entry));
		}
		this.ruled();
		return site;
	}

	/** The settings were changed, maybe by the user, maybe what they say of ads. */
	settled(): void {
		this.ruled();
		if (this.app?.there) this.meet(this.app);
	}

	/** What is left out or hidden has changed: all pages hear of it. */
	ruled(): void {
		for (const page of this.pages.values()) page.ruled();
		this.changed();
	}

	/** The Windows app reads more kinds of rules than we do, so while it is there it says what is wrong with one. */
	async addRule(text: string, by: BrowserRule["by"], site: string): Promise<BrowserRule> {
		const rule = text.trim();
		this.own.isNew(rule);
		const both = this.app?.there && (await this.alike.change(this.app, "add", { rule, by: byOf(by), site }));
		const made = (both && this.own.list().find((one) => one.text === rule)) || this.own.add(rule, by, site);
		this.ruled();
		return made;
	}

	async removeRule(id: string): Promise<void> {
		if (!(this.app?.there && this.own.list().some(({ text }) => text === id.trim()) && (await this.alike.change(this.app, "take", { rule: id.trim() })))) this.own.remove(id);
		this.ruled();
	}

	private lose(page: Page): void {
		page.gone = true;
		page.leave();
		if (!this.pages.delete(page.id)) return;
		const { context: browserContextId } = page;
		if (page.incognito && ![...this.pages.values()].some(({ context }) => context === browserContextId)) {
			this.contexts.delete(browserContextId);
			this.connection?.then((browser) => browser.tell("", "Target.disposeBrowserContext", { browserContextId }), () => {});
		}
		this.changed();
		if (this.pages.size) return;
		clearTimeout(this.idle);
		this.idle = setTimeout(() => void this.end(), IDLE).unref();
	}

	/** Tells the screens, at most every 50 ms. */
	private changed(): void {
		this.telling ??= setTimeout(() => {
			this.telling = undefined;
			this.host?.tell({ type: "changed", what: "browser" });
		}, 50).unref();
	}

	private async offer(page: Page, site: string, user: string, password: string): Promise<void> {
		if (!this.host || (this.host.setting("browser.neverKept") as string[]).some((one) => siteOf(one) === site || new URL(site).host === one.trim())) return;
		const has = await this.host.secrets.signIn(site, user, password, false);
		if (!has || has === "same" || page.gone) return;
		page.offer = { site, user, changed: has === "changed", password };
		this.changed();
	}

	private download(browser: Connection, { guid, frameId, suggestedFilename, url }: Told): void {
		const page = [...this.pages.values()].find((page) => page.hasFrame(frameId));
		this.downloads.set(guid, { page, name: suggestedFilename });
		if (!page) return void browser.tell("", "Browser.cancelDownload", { guid });
		page.loads++;
		page.news.push(`A download began: ${suggestedFilename} from ${url}`);
	}

	private downloaded(browser: Connection, { guid, state, receivedBytes, totalBytes }: Told): void {
		const download = this.downloads.get(guid);
		if (!download) return;
		const { page, name } = download;
		const big = Math.max(receivedBytes, totalBytes) > DOWNLOAD;
		if (state === "inProgress") return void (big && browser.tell("", "Browser.cancelDownload", { guid }));
		this.downloads.delete(guid);
		if (!page) return;
		page.loads--;
		if (page.incognito) return void page.news.push(`${name} wasn't downloaded: a private page keeps no files.`);
		if (state !== "completed") return void page.news.push(big ? `${name} is larger than 100 MB and wasn't downloaded.` : `The download of ${name} broke off.`);
		// Only letters that no system reads as something else, and never over another file.
		const plain = basename(name).slice(-300).replace(/[^\p{L}\p{N} ._()-]/gu, "_").replace(/^[. ]+|[. ]+$/g, "").slice(-120) || "download";
		const folder = join(this.loaded, page.owner ?? "");
		const end = extname(plain);
		let path = join(folder, plain);
		for (let n = 2; existsSync(path); n++) path = join(folder, `${basename(plain, end)} (${n})${end}`);
		try {
			mkdirSync(folder, { recursive: true });
			renameSync(join(`${browser.profile}-loading`, guid), path);
			page.news.push(`Downloaded: ${path} (${receivedBytes} bytes)`);
		} catch (error) {
			page.news.push(`The download of ${name} couldn't be kept: ${(error as Error).message}`);
		}
	}

	forget(session: string): void {
		for (const page of this.pages.values()) if (page.owner === session) page.close();
		remove(join(this.loaded, session));
	}

	async end(): Promise<void> {
		for (const page of [...this.pages.values()]) this.lose(page);
		clearTimeout(this.idle);
		const { connection } = this;
		this.connection = null;
		this.app?.end();
		if (connection) this.closing = connection.then((browser) => browser.close(), () => {});
		await Promise.all([this.closing, this.way.close()]);
	}

	private page(id: string): Page {
		const page = this.pages.get(id);
		if (!page) throw new Error("This page is no longer open.");
		return page;
	}

	/** For the screens. What the user opens is shown at once, and why it fails says the browser's own page. */
	readonly browser: Browser = {
		pages: async () => [...this.pages.values()].filter(({ owner }) => !owner?.startsWith(ASIDE)).map((page) => page.info),
		open: async (url, session) => {
			const to = address(url);
			const secure = this.host?.sessions().find(({ id }) => id === session)?.asking === "secure";
			const own = session && this.current(session);
			const page = own || (await this.create(session ?? null, secure));
			if (own) page.touch();
			if (session) page.news.push(`The user opened ${to} here, beside the chat.`);
			page.used = Date.now();
			page.url = to;
			page.go(to).catch(() => {});
			return page.info;
		},
		close: async (id) => this.pages.get(id)?.close(),
		go: async (id, to) => {
			const page = this.page(id);
			page.touch();
			if (typeof to === "object") void page.go(address(to.url)).catch(() => {});
			else if (to === "reload" || to === "stop") await page[to]();
			else await page.history(to === "back" ? -1 : 1);
		},
		input: async (id, input) => this.page(id).input(input),
		sound: async (id, on) => {
			const page = this.page(id);
			if (page.tab === null || !this.sound) throw new Error("This page can't be muted by itself, so it stays silent.");
			page.heard = await this.sound.turn(page.tab, on);
			this.changed();
		},
		showAds: async (id, shown) => {
			const page = this.page(id);
			const site = await this.show(page, shown);
			if (!page.incognito) this.host?.userDid(shown ? `Let ads in on ${site}` : `Left ads out on ${site} again`, [toldOf("setting", `Ads on ${site}`, "changed")]);
			await page.reload();
		},
		rules: async () => this.own.list(),
		addRule: async (text, site) => {
			const rule = await this.addRule(text, "user", site);
			this.host?.userDid("Added a rule for the browser", [toldOf("setting", "Rules of the browser", "changed", null, rule.text)]);
			return rule;
		},
		removeRule: async (id) => {
			await this.removeRule(id);
			this.host?.userDid("Removed a rule of the browser", [toldOf("setting", "Rules of the browser", "changed", id)]);
		},
		size: async (id, width, height, scale) => this.page(id).size(width, height, scale),
		frame: async (id, after) => this.page(id).frame(after),
		offered: async (id, keep) => {
			const page = this.page(id);
			const { site, user, password } = page.offer ?? {};
			if (keep && site && password) {
				await this.host?.secrets.signIn(site, user ?? "", password, true);
				this.host?.userDid(`Kept the sign-in for ${site} in the vault`, [toldOf("setting", `Sign-in for ${site}`, page.offer?.changed ? "changed" : "new")]);
			}
			page.offer = null;
			this.changed();
		},
	};
}
