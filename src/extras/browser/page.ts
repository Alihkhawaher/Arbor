/** One page of the browser: what happens on it is written down here, and here it is read, used and drawn. */

import { setTimeout as sleep } from "node:timers/promises";
import type { BrowserInput, BrowserPage } from "../../api";
import { fileOf, siteOf, UNKNOWN } from "../place";
import { Hidden, isSecret } from "../secrets";
import { WATCHED } from "./ads";
import { BUSY, type Connection, GONE, type Told } from "./connection";
import { keyEvent, press } from "./keys";
import { BINDING, SCRIPT, WORLD } from "./scripts";
import { SILENT } from "./sound";

/** How long a page may take to come, to answer a question, and to grow quiet after something was done. */
const COMES = 30_000;
const ANSWERS = 10_000;
const QUIET = 4_000;
const KEPT = 1_000;
/** The longest side of a picture, in its pixels: services refuse larger ones when there are many in a request. */
const SIDE = 3_000;
/** So long after their last click or key the page is still the user's; longer in a field with text in it, as they may be thinking about the rest. Tests make it short. */
export const HAND = { rests: 4_000, writes: 20_000 };
/** Where an element is pressed, across and down: its middle, or beside that when something lies over it, as a tip does. */
const POINTS = [[0.5, 0.5], [0.15, 0.5], [0.85, 0.5], [0.5, 0.15], [0.5, 0.85]];
/** Nobody fetches the pictures any more: no new ones are made. */
const UNWATCHED = 3_000;

export interface Request {
	id: number; key: string; session: string; at: number; frame?: string; loader?: string;
	method: string; url: string; type: string;
	sent: Record<string, string>; body: string;
	status?: number; words?: string; got?: Record<string, string>; mime?: string; cached?: boolean;
	took?: number; size?: number; failed?: string;
}
/** `from`: where the page was then. */
export interface Said { kind: string; text: string; where: string; from: string }
export interface Reading { title: string; url: string; text: string; top: number; height: number; view: number }
/** One frame of the page, and the world in it where our scripts are. `origin`: whose the browser says it is; "://" when it doesn't. */
interface Frame { number: number; id: string; session: string; world: string; origin: string }
/** Where a frame is, the one around it, and where it was before. */
interface Stand { url: string; parent: string; last: string }
export interface Element { frame: Frame; object: string }
/** A point of the page, and the frames it leads through to what it was taken of. `node`: a frame's element in the one around it. */
interface Spot { x: number; y: number; way: { session: string; x: number; y: number; frame?: string; node?: number }[] }
/** `does`: what a click on it, or Enter in it, seems to do. `frame`: the id of the frame that it is in. */
export interface About { name: string; does: "" | "sends" | "buys"; secret: boolean; frame: string }
/** The sign-in form of a page. `at`: the origin it stands on, `to`: where it is sent, both as the browser says it. `button`: what stands on that. */
export interface Signing { at: string; to: string; user: boolean; password: boolean; button: string; does: About["does"]; frame: Frame }
/** A payment form, as `Signing` has it for a sign-in. The vault fills it in and sends nothing. */
export interface Paying extends Pick<Signing, "at" | "to" | "button" | "does" | "frame"> { fields: string[] }
interface Picture { version: number; width: number; height: number; jpeg: string }

/** `kind`: as the browser calls it, or "Popup" for the first address of a window that the page at `page` opened. `from`: the page or the frame that asks. */
export interface Asked { url: string; kind: string; page: string; from: string }
/** `by`: the network or the own rule. `instead`: what the page gets in its place, so that it works all the same; `body` in base64. */
export interface Left { by: string; instead?: { type: string; body: string } }

/** What a page needs of the browser around it. */
export interface Around {
	changed(): void;
	frame(page: string): void;
	/** The passwords typed on any page: one can come back on another. */
	hidden: Hidden;
	/** Whether a page goes without what it wants; undefined: it gets it. */
	judge(asked: Asked, page: Page): Promise<Left | undefined>;
	/** The styles that hide what the Windows app's lists name in this page, or in its frame at `at`. `words`: classes and ids that came up there. Null: none. */
	hides(page: Page, at: string, words?: string[]): Promise<string | null>;
	/** Another page begins to load here. */
	comes(): unknown;
	/** Which addresses the browser asks about, the script that hides places by the own rules, and the Windows app's for the places of its lists. */
	rules(page: Page): { watch: string[]; hides: string; script: string };
	ads(page: Page): BrowserPage["ads"];
	/** Whether a script of the model's ran in one of the other pages of its session: it may reach into this one. */
	reached(page: Page): boolean;
	/** Mutes this page's tab, and gives its number; null: it can't be muted by itself. */
	mute(page: Page): Promise<number | null>;
	/** The user has signed in by hand. */
	signedIn(page: Page, site: string, user: string, password: string): void;
}

/** In place of the browser's own words for a request that Arbor didn't let through. */
export const LEFT_OUT = "left out (ad)";
/** The world of the script that the Windows app gives for hiding, and what that calls there. The page can reach neither. */
const HIDING = "arbor-hiding";
const TELLS = "arborTell";

export class Page {
	url = "about:blank";
	title = "";
	loading = false;
	gone = false;
	/** Whose cookies and storage it uses, as the browser calls it; and whether that is a private one, which leads out by `Way` alone. */
	context = "";
	incognito = false;
	/** Its last use by anyone, to close the oldest when there are too many. */
	used = Date.now();
	requests: Request[] = [];
	said: Said[] = [];
	/** What the model should hear with the next answer: a dialog, a download, a new page. */
	news: string[] = [];
	/** Whose ads were left out on which site. Null: the model has heard of it, once is enough. */
	private readonly spared = new Map<string, Set<string> | null>();
	/** What was left out of the page that is here, by whose it is, and how often. */
	readonly out = new Map<string, number>();
	/** The user let the ads of this site in, of a private page: that is written down nowhere. */
	letIn = "";
	/** Dialogs get a yes, for this call only. */
	accept = false;
	/** Downloads that still run. */
	loads = 0;
	private width = 1_280;
	private height = 800;
	private scale = 1;
	private past = { at: 0, entries: [] as { id: number }[] };
	private readonly frames = new Map<string, Frame>();
	/** The page's own session and those of frames that run apart, with the one each hangs on. */
	private readonly sessions = new Map<string, { parent: string; frame: string }>();
	/** Each frame, the page itself first; and the files that the page took pictures and the like from. */
	private readonly places = new Map<string, Stand>();
	private readonly taken = new Set<string>();
	/** The browser gives each page that comes a number: that of the one here, and of the last that Arbor itself opened. */
	private loader = "";
	private ours = "";
	/** The numbers of pages that answered a form; what the last deed on the page did; and what led to the page here, if that was a form. */
	private readonly forms = new Set<string>();
	deed: About["does"] = "";
	resends: About["does"] = "";
	/** The other computer that the user let this page read files of. */
	private server = "";
	/** While a deed is done: fails when the page went elsewhere since it was judged, so that nothing meant for one page reaches another. */
	private sure = () => {};
	private meant = "";
	/** The frame that has the focus, as it was judged. */
	private focused = "";
	/** While the model presses something: the script by which each new frame begins shut, of each session. */
	private readonly shut = new Map<string, Promise<string>>();
	/** Who opened this window, until its first address is judged. */
	opener: Page | null = null;
	/** The sessions that have the Windows app's script. */
	private readonly taught = new Set<string>();
	/** The script that hides places, of each session. */
	private readonly hiding = new Map<string, Promise<string>>();
	/** The last one that uses the mouse or the keys, model or user: one waits for the other. */
	private turn: Promise<unknown> = Promise.resolve();
	/** The numbers of the pages here that a script of the model's may have changed, and of those that the vault filled something in on; its user names. */
	private readonly marks = { script: new Set<string>(), vault: new Set<string>(), card: new Set<string>() };
	private readonly users = new Hidden();
	/** The password that the user's own hand wrote last; the name that was sent before it, on a page of its own; and what the user is asked to keep. */
	private typed = "";
	/** Whether the user was the last to write here. What was written is told now and then after the key itself is done. */
	private byHand = false;
	private named = { site: "", user: "" };
	offer: (NonNullable<BrowserPage["offer"]> & { password: string }) | null = null;
	private readonly leaving = new Set<() => void>();
	crashed = false;
	private ending = false;
	private told = { said: 0, request: 0 };
	private counted = 0;

	/** Its tab, by which it is muted; null: a script in it does that, for good. */
	tab: number | null = null;
	heard = false;
	/** Muted, and on its way. */
	readonly begun: Promise<void>;

	/** `target` is also the id of its main frame. `maker`: whose page opened it; "" for one that Arbor opened. */
	constructor(readonly id: string, readonly target: string, readonly main: string, private readonly browser: Connection, private readonly around: Around, public owner: string | null, maker = "", context: Pick<Page, "context" | "incognito"> = { context: "", incognito: false }) {
		Object.assign(this, context);
		if (maker) this.ours = "none";
		this.places.set(target, { url: this.url, parent: "", last: maker });
		this.begin(main, "", target);
		this.begun = around.mute(this).then((tab) => {
			this.tab = tab;
			if (tab === null) browser.tell(main, "Page.addScriptToEvaluateOnNewDocument", { source: SILENT, runImmediately: true });
			browser.tell(main, "Runtime.runIfWaitingForDebugger");
		});
	}

	get info(): BrowserPage {
		const hand = this.isTheirs ? "user" : this.works ? "model" : undefined;
		const { at, entries } = this.past;
		const { password: _, ...offer } = this.offer ?? {};
		const ads = this.around.ads(this);
		return { ...(this.offer && { offer: offer as BrowserPage["offer"] }), id: this.id, session: this.owner, url: this.url, title: this.title, loading: this.loading, back: at > 0, forward: at < entries.length - 1, ...(this.incognito && { incognito: true }), ...(hand && { hand }), ...(this.tab !== null && { sound: this.heard }), ...(ads && { ads }) };
	}

	private call = (method: string, params: object = {}, most?: number, session = this.main): Promise<Told> => this.browser.call(session, method, params, most).catch((error) => {
		if (!/Session with given id not found/.test(error.message)) throw error;
		this.leave(session);
		throw new Error(GONE);
	});

	/** Everything a session needs is sent at once, before the page's first own line runs. The page itself begins once it is muted. */
	private begin(session: string, parent: string, frame: string): void {
		this.sessions.set(session, { parent, frame });
		const tell = (method: string, params?: object) => this.browser.tell(session, method, params);
		for (const part of ["Page", "Runtime", "Log"]) tell(`${part}.enable`);
		tell("Network.enable", { maxPostDataSize: 65_536 });
		tell("Runtime.addBinding", { name: BINDING, executionContextName: WORLD });
		tell("Page.addScriptToEvaluateOnNewDocument", { source: SCRIPT, worldName: WORLD, runImmediately: true });
		this.rule(session);
		tell("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: "iframe" }, { type: "worker" }] });
		if (this.shut.size) this.shutNew(session);
		if (session === this.main) {
			this.measure();
			tell("Emulation.setFocusEmulationEnabled", { enabled: true });
			return;
		}
		if (this.tab === null) tell("Page.addScriptToEvaluateOnNewDocument", { source: SILENT, runImmediately: true });
		tell("Runtime.runIfWaitingForDebugger");
	}

	/** What isn't fetched and what is hidden, by the rules as they are now. */
	private rule(session: string): void {
		const { watch, hides, script } = this.around.rules(this);
		if (script && !this.taught.has(session)) {
			this.taught.add(session);
			this.browser.tell(session, "Runtime.addBinding", { name: TELLS, executionContextName: HIDING });
			this.browser.tell(session, "Page.addScriptToEvaluateOnNewDocument", { source: script, worldName: HIDING, runImmediately: true });
		}
		this.browser.tell(session, "Fetch.enable", { patterns: [{ urlPattern: "file:*" }, ...WATCHED, ...watch.map((urlPattern) => ({ urlPattern }))] });
		this.hiding.get(session)?.then((identifier) => identifier && this.browser.tell(session, "Page.removeScriptToEvaluateOnNewDocument", { identifier }));
		this.hiding.set(session, this.browser.call(session, "Page.addScriptToEvaluateOnNewDocument", { source: hides, worldName: WORLD, runImmediately: true }).then(({ identifier }) => identifier, () => ""));
	}

	/** The rules have changed. */
	ruled(): void {
		for (const session of this.sessions.keys()) this.rule(session);
	}

	/** A session has ended, and with it all below it: of those the browser tells nothing. */
	leave(session = this.main): void {
		if (!this.sessions.delete(session)) return;
		for (const [id, { parent }] of this.sessions) if (parent === session) this.leave(id);
		this.drop((frame) => frame.session === session);
		this.hiding.delete(session);
		this.taught.delete(session);
		this.browser.drop(session);
		this.cut((request) => request.session === session);
		for (const go of this.leaving) go();
	}

	lives(): Promise<boolean> {
		return this.call("Runtime.evaluate", { expression: "1" }, 5_000).then(() => true, () => false);
	}

	/**
	 * A page with a script that is busy without an end is ended before another one comes. The browser may load that one into the same
	 * process, and then nothing gets through to it any more. The tab, its history and the sign-ins stay.
	 */
	private async freed(): Promise<void> {
		// One that is just changing may refuse the question: that is an answer too.
		const stuck = await this.call("Runtime.evaluate", { expression: "1" }, 5_000).then(() => false, (error) => error.message === BUSY);
		if (!stuck || this.crashed) return;
		this.ending = true;
		this.browser.tell(this.main, "Page.crash");
		for (const end = Date.now() + 5_000; !this.crashed && !this.gone && Date.now() < end; ) await sleep(25);
		this.ending = false;
	}

	/** Whether a message is for this page. */
	has = (session: string) => this.sessions.has(session);
	hasFrame = (frame: string) => frame === this.target || this.frames.has(frame);

	hear(session: string, method: string, told: Told): void {
		this.events[method]?.(told, session);
	}

	private readonly events: Record<string, (told: Told, session: string) => void> = {
		"Target.attachedToTarget": ({ sessionId, targetInfo: { type, targetId, url } }, session) => {
			if (type === "iframe") return this.begin(sessionId, session, targetId);
			// A worker has its script now. The browser would tell that only in its own session, which nobody here needs.
			this.cut((request) => request.url === url, null);
			this.browser.tell(session, "Target.detachFromTarget", { sessionId });
		},
		"Target.detachedFromTarget": ({ sessionId }) => this.leave(sessionId),
		"Runtime.executionContextCreated": ({ context }, session) => {
			const id = context.auxData?.frameId;
			if (context.name !== WORLD || !id) return;
			this.frames.set(id, { number: context.id, id, session, world: context.uniqueId, origin: context.origin });
			// One that was left while it was shut, or began so, would stay so.
			if (!this.shut.size) this.browser.tell(session, "Runtime.callFunctionOn", { functionDeclaration: "() => arbor.open()", uniqueContextId: context.uniqueId });
		},
		"Runtime.executionContextDestroyed": ({ executionContextUniqueId }) => this.drop((frame) => frame.world === executionContextUniqueId),
		"Runtime.executionContextsCleared": (_, session) => this.drop((frame) => frame.session === session),
		"Runtime.bindingCalled": ({ name, payload, executionContextId }, session) => {
			if (name === TELLS) return void this.hide(session, executionContextId, payload);
			if (name !== BINDING) return;
			const [, what, text] = /^(\w+) (.*)$/s.exec(payload) ?? [];
			if (what === "secret") {
				this.typed = this.byHand ? text : "";
				return this.around.hidden.learn(text);
			}
			if (what === "sent") return void this.sent([...this.frames.values()].find((frame) => frame.session === session && frame.number === executionContextId), JSON.parse(text));
			this.title = text;
			this.around.changed();
		},
		"Runtime.consoleAPICalled": ({ type, args, stackTrace }) => {
			const text = args.map((arg: Told) => ("value" in arg ? (typeof arg.value === "string" ? arg.value : JSON.stringify(arg.value)) : (arg.unserializableValue ?? preview(arg)))).join(" ");
			this.say(type === "warning" ? "warning" : type, text, stackTrace?.callFrames[0]);
		},
		"Runtime.exceptionThrown": ({ exceptionDetails: fault }) => this.say("uncaught error", fault.exception?.description ?? fault.text, fault),
		// What the browser itself has to say, e.g. a script that the page's rules forbid. Failed requests are in the list of requests.
		"Log.entryAdded": ({ entry }) => entry.source !== "network" && entry.level === "error" && this.say("error", entry.text, { url: entry.url, lineNumber: entry.lineNumber }),
		"Page.frameStartedLoading": ({ frameId }) => frameId === this.target && this.load(true),
		"Page.frameStoppedLoading": ({ frameId }) => frameId === this.target && this.load(false),
		"Page.frameNavigated": ({ frame }) => {
			const url: string = frame.unreachableUrl ?? frame.url + (frame.urlFragment ?? "");
			const parent = frame.parentId ?? this.places.get(frame.id)?.parent ?? "";
			// Of a file that wasn't let through nothing is there.
			const stand = { url: frame.unreachableUrl && !this.opens(url) ? "about:blank" : url, parent, last: this.whose(frame.id) };
			if (frame.id !== this.target) return void this.places.set(frame.id, stand);
			this.places.clear();
			this.places.set(frame.id, stand);
			this.taken.clear();
			this.out.clear();
			this.loader = frame.loaderId;
			if (/^https?:/.test(url)) this.opener = null;
			if (this.around.reached(this)) this.mark("script");
			this.crashed = false;
			if (this.filming) this.film(true);
			this.cut((request) => request.loader !== this.loader);
			this.resends = this.forms.has(this.loader) ? this.deed || "sends" : "";
			this.went(url);
		},
		// An empty one goes nowhere: a page can write into it all the same.
		"Page.frameAttached": ({ frameId, parentFrameId }) => this.places.has(frameId) || this.places.set(frameId, { url: "about:blank", parent: parentFrameId, last: "" }),
		"Page.frameDetached": ({ frameId, reason }) => {
			if (reason !== "remove") return;
			this.places.delete(frameId);
			this.cut((request) => request.frame === frameId);
		},
		"Page.navigatedWithinDocument": ({ frameId, url }) => {
			const stand = this.places.get(frameId);
			if (stand) stand.url = url;
			if (frameId === this.target) this.went(url);
		},
		"Fetch.requestPaused": ({ requestId, request, networkId, frameId, resourceType }, session) => {
			const [frame, { url, opener, loader }] = [resourceType === "Document", this];
			const refuse = () => this.browser.tell(session, "Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
			// Also when something goes wrong in here: a request that is held up for good would keep the page loading.
			const go = () => {
				if (this.opens(request.url)) return this.browser.tell(session, "Fetch.continueRequest", { requestId });
				refuse();
				const word = "The page wanted a file that leads to another computer. It wasn't fetched: that needs the user's yes, for which browser_open asks.";
				if (!this.news.includes(word)) this.news.push(word);
			};
			if (frame && frameId === this.target) {
				if (!opener) return go();
				this.opener = null;
				void this.around.judge({ url: request.url, kind: "Popup", page: opener.url, from: opener.url }, opener).then((left) => {
					if (!left) return go();
					refuse();
					opener.lacks(left.by);
					this.close();
				}).catch(go);
				return;
			}
			const from = this.whose(frame ? this.places.get(frameId)?.parent || this.target : frameId);
			void this.around.judge({ url: request.url, kind: resourceType, page: url, from }, this).then((left) => {
				if (!left) return go();
				// Another page may be here by now.
				if (loader === this.loader) this.lacks(left.by);
				const found = this.request(session, networkId);
				if (found) found.failed = LEFT_OUT;
				if (left.instead) {
					const origin = Object.entries<string>(request.headers).find(([name]) => name.toLowerCase() === "origin")?.[1];
					const responseHeaders = Object.entries({ "content-type": left.instead.type, ...(origin && { "access-control-allow-origin": origin }) }).map(([name, value]) => ({ name, value }));
					return this.browser.tell(session, "Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders, body: left.instead.body });
				}
				// A frame without an answer stays empty; one that failed would show the browser's own words about it.
				if (frame) return this.browser.tell(session, "Fetch.fulfillRequest", { requestId, responseCode: 204 });
				refuse();
			}).catch(go);
		},
		"Page.javascriptDialogOpening": ({ type, message }, session) => {
			const yes = this.accept || type === "alert" || type === "beforeunload";
			this.browser.tell(session, "Page.handleJavaScriptDialog", { accept: yes });
			if (type === "alert") this.news.push(`The page said: "${message}"`);
			else if (type !== "beforeunload") {
				this.news.push(`The page asked: "${message}". It got a ${yes ? "yes" : 'no; "accept" with the action that brings the question up gives it a yes'}.`);
			}
		},
		"Inspector.targetCrashed": () => {
			this.crashed = true;
			this.news.push(this.ending ? "The page before didn't answer any more, so Arbor ended it." : "The page crashed. browser_open opens it again.");
			this.load(false);
			this.drop(() => true);
		},
		"Network.requestWillBeSent": ({ requestId, loaderId, frameId, request, type, timestamp, redirectResponse }, session) => {
			// A redirect can make a plain request of a form.
			if (requestId === loaderId) this.forms[request.method === "GET" ? "delete" : "add"](loaderId);
			const before = redirectResponse && this.request(session, requestId);
			if (before) this.answered(before, redirectResponse, timestamp);
			if (/^(data|blob):/.test(request.url)) return;
			if (/^file:/.test(request.url) && !/^(Document|Script|Stylesheet|Font)$/.test(type)) this.taken.add(request.url);
			this.add({ key: requestId, session, frame: frameId, loader: loaderId, method: request.method, url: request.url, type: type ?? "Other", sent: request.headers, body: request.postData ?? "" }, timestamp);
		},
		"Network.webSocketCreated": ({ requestId, url }, session) => this.add({ key: requestId, session, method: "GET", url, type: "WebSocket", sent: {}, body: "" }, 0),
		"Network.webSocketHandshakeResponseReceived": ({ requestId, response }, session) => {
			const request = this.request(session, requestId);
			if (request) Object.assign(request, { status: response.status, words: response.statusText, got: response.headers });
		},
		"Network.responseReceived": ({ requestId, response }, session) => {
			const request = this.request(session, requestId);
			if (request) this.answered(request, response);
		},
		"Network.loadingFinished": ({ requestId, timestamp, encodedDataLength }, session) => {
			const request = this.request(session, requestId);
			if (request) Object.assign(request, { took: this.since(request, timestamp), size: encodedDataLength });
		},
		"Network.loadingFailed": ({ requestId, timestamp, errorText, blockedReason, corsErrorStatus }, session) => {
			const request = this.request(session, requestId);
			const failed = corsErrorStatus ? `CORS: ${corsErrorStatus.corsError}` : (blockedReason ?? errorText);
			if (request) Object.assign(request, { took: this.since(request, timestamp), failed: request.failed ?? failed });
		},
		"Page.screencastFrame": ({ data, sessionId, metadata }) => {
			this.browser.tell(this.main, "Page.screencastFrameAck", { sessionId });
			this.picture = { version: (this.picture?.version ?? 0) + 1, width: Math.round(metadata.deviceWidth), height: Math.round(metadata.deviceHeight), jpeg: data };
			if (!this.waiting) {
				this.waiting = Date.now();
				this.around.frame(this.id);
			} else if (Date.now() - this.waiting > UNWATCHED) this.film(false);
		},
	};

	/** It goes without something of this network, or by this rule. */
	private lacks(by: string): void {
		this.out.set(by, (this.out.get(by) ?? 0) + 1);
		this.around.changed();
		const site = siteOf(this.url);
		const named = this.spared.get(site);
		if (named !== null) this.spared.set(site, (named ?? new Set()).add(by));
	}

	/** The Windows app's script asks what is hidden where it runs: at first for the site, then for each class and id that comes up. */
	private async hide(session: string, contextId: number, asked: string): Promise<void> {
		try {
			const { hides, words } = JSON.parse(asked);
			const css = await this.around.hides(this, hides, words);
			if (css === null || (words && !css)) return;
			this.browser.tell(session, "Runtime.evaluate", { contextId, expression: `arborHide(${JSON.stringify(css)})` });
		} catch {} // What can't be read hides nothing.
	}

	private drop(which: (frame: Frame) => boolean): void {
		for (const [id, frame] of this.frames) if (which(frame)) this.frames.delete(id);
	}

	private load(loading: boolean): void {
		this.loading = loading;
		if (loading) [this.around.changed(), this.around.comes()];
		else void this.look();
	}

	private went(url: string): void {
		this.url = url;
		void this.look();
	}

	/** Its place in the history. */
	private async look(): Promise<void> {
		const past = await this.call("Page.getNavigationHistory").catch(() => null);
		// Just as another page takes its place it can't tell; `load` asks once more.
		// The empty page that a window begins with stays in it now and then.
		const empty = past?.currentIndex > 0 && past.entries[0].url === "about:blank" ? 1 : 0;
		if (past) this.past = { at: past.currentIndex - empty, entries: past.entries.slice(empty) };
		this.around.changed();
	}

	private say(kind: string, text: string, at?: { url?: string; lineNumber?: number }): void {
		const where = at?.url ? `${at.url}:${(at.lineNumber ?? 0) + 1}` : "";
		const words = this.around.hidden.clean(text.slice(0, 20_000)).slice(0, 4_000);
		this.said.push({ kind, text: this.isMarked("card") ? words.replace(/\d{3,}/g, "(hidden)") : words, where, from: this.whose() });
		if (this.said.length > KEPT) this.told.said = Math.max(0, this.told.said - this.said.splice(0, KEPT / 10).length);
	}

	/** DevTools counts seconds of its own; the difference is kept in `since`. */
	private readonly started = new WeakMap<Request, number>();
	private since = (request: Request, timestamp: number) => Math.max(0, Math.round((timestamp - (this.started.get(request) ?? timestamp)) * 1_000));

	/** What a page or a frame still loads as it goes ends with it. The browser doesn't always say so, and it would be waited for. */
	private cut(which: (request: Request) => boolean, failed: string | null = "net::ERR_ABORTED"): void {
		for (const request of this.requests) if (request.took === undefined && which(request)) Object.assign(request, { took: Date.now() - request.at, failed: failed ?? undefined });
	}

	private add(request: Omit<Request, "id" | "at">, timestamp: number): void {
		const made: Request = { ...request, body: request.body && this.isMarked("card") ? "(hidden: a card of the vault stands on the page)" : this.users.strip(request.body), id: ++this.counted, at: Date.now(), ...(request.type === "WebSocket" && { took: 0 }) };
		this.started.set(made, timestamp);
		this.requests.push(made);
		if (this.requests.length > KEPT) this.requests.splice(0, KEPT / 10);
	}

	/** By its key alone: what the page asks for a frame that runs apart is answered in that frame's session, which has the body then. */
	private request(session: string, key: string): Request | undefined {
		const found = this.requests.findLast((request) => request.key === key);
		if (found) found.session = session;
		return found;
	}

	private answered(request: Request, response: Told, timestamp?: number): void {
		Object.assign(request, {
			status: response.status, words: response.statusText, got: response.headers, mime: response.mimeType, cached: response.fromDiskCache || response.fromPrefetchCache,
			...(response.requestHeaders && { sent: response.requestHeaders }), ...(timestamp !== undefined && { took: this.since(request, timestamp), size: response.encodedDataLength }),
		});
	}

	/** The addresses of all that it shows: its own, those of its frames, and for a picture of it those of its pictures from files. */
	shows = (pictures: boolean): string[] => [...this.places.keys()].map((id) => this.whose(id)).concat(pictures ? [...this.taken] : []);

	/**
	 * The address that a frame counts as, without one the page itself. One without an address of its own is of whoever made it, and that
	 * is what the browser says. Where it doesn't, as of `data:` or in a sandbox, only a page that Arbor itself opened is no stranger's.
	 */
	whose(id = this.target): string {
		const { url, parent, last } = this.places.get(id) ?? { url: UNKNOWN, parent: "", last: "" };
		if (!/^(about|data|blob):/.test(url)) return url;
		const { origin = "" } = this.frames.get(id) ?? {};
		if (/^https?:/.test(origin)) return origin;
		if (id === this.target && this.loader === this.ours) return url;
		const file = origin === "file://" ? (parent ? this.whose(parent) : last) : "";
		return file.startsWith("file:") ? file : UNKNOWN;
	}

	/** Whether the page may have this file: what leads to another computer only from the one that the user said yes to. */
	private opens = (url: string) => ["", this.server].includes(serverOf(url));

	/** From here on, until it is `done`, a deed is meant for the page as it is now. */
	mean(frame = this.target): () => void {
		const at = () => [this.target, frame].map((id) => siteOf(this.whose(id))).join(" ");
		const before = at();
		this.meant = this.loader;
		return (this.sure = () => {
			if (at() !== before) throw new Error(`The page has changed since this was planned, so nothing more was done. It is at ${this.url} now; look at it with browser_read.`);
		});
	}

	done(): void {
		[this.accept, this.meant, this.sure] = [false, "", () => {}];
	}

	/** What went wrong since the model last looked, and what else it should know. */
	problems(): string[] {
		const found = this.news.splice(0);
		if (this.met) found.unshift("The user has changed something on this page since you last looked, so it may not be as you know it.");
		this.met = false;
		const names = [...(this.spared.get(siteOf(this.url)) ?? [])];
		if (names.length) {
			this.spared.set(siteOf(this.url), null);
			const all = names.length > 3 ? `${names.slice(0, 2).join(", ")}, ${names.length - 2} more` : names.join(", ");
			found.push(`Arbor left out what this page wanted from ad networks (${all}): no fault of the page. If it won't work without them, browser_ads lets them in: with "off" for this site, or with a rule for one address.`);
		}
		for (const { kind, text, where } of this.said.slice(this.told.said)) {
			if (/error|assert|warning/.test(kind)) found.push(`Console, ${kind}: ${text.split("\n").slice(0, 6).join("\n")}${where && ` (${where})`}`);
		}
		this.told.said = this.said.length;
		for (const request of this.requests) {
			if (request.id <= this.told.request || /\/favicon\.ico$/.test(request.url)) continue;
			const { id, method, url, failed, status = 0, words } = request;
			// What the page itself broke off, e.g. as it was left, is no failure.
			if (failed && !/ERR_ABORTED/.test(failed) && failed !== LEFT_OUT) found.push(`Request #${id} failed: ${method} ${url} (${failed})`);
			else if (status >= 400) found.push(`Request #${id} was answered ${status} ${words}: ${method} ${url}`);
		}
		const open = this.requests.find((request) => request.id > this.told.request && request.took === undefined);
		this.told.request = (open?.id ?? this.counted + 1) - 1;
		return found;
	}

	/** The body of an answer, while the browser still has it. */
	async body(request: Request): Promise<{ text: string; bytes: number | null }> {
		const { body, base64Encoded } = await this.call("Network.getResponseBody", { requestId: request.key }, ANSWERS, request.session);
		return base64Encoded ? { text: "", bytes: Buffer.byteLength(body, "base64") } : { text: body, bytes: null };
	}

	/** One of our own scripts in one frame. */
	private async inside(frame: Frame, script: string, args: unknown[] = [], object = false): Promise<Told> {
		const { result, exceptionDetails } = await this.answers(this.call("Runtime.callFunctionOn", {
			functionDeclaration: script, uniqueContextId: frame.world, returnByValue: !object, awaitPromise: true, userGesture: true,
			arguments: args.map((value) => (value !== null && typeof value === "object" ? { objectId: (value as Element).object } : { value })),
		}, ANSWERS, frame.session)).catch((error) => {
			if (/context/i.test(error.message)) this.drop((other) => other.world === frame.world);
			throw error;
		});
		if (exceptionDetails) throw new Error((exceptionDetails.exception?.description ?? exceptionDetails.text).replace(/^Error: /, "").split("\n    at ")[0]);
		return object ? result.objectId : result.value;
	}

	/** Is a script of the page busy without an end, it is stopped, so that the page can be used again. */
	private async answers<T>(work: Promise<T>): Promise<T> {
		return work.catch((error: Error) => {
			if (error.message === BUSY) for (const session of this.sessions.keys()) this.browser.tell(session, "Runtime.terminateExecution");
			throw error.message === BUSY ? new Error("The page doesn't answer: a script of it was busy without an end and was stopped.") : error;
		});
	}

	/** The frames with our scripts, the page itself first. */
	private async all(): Promise<Frame[]> {
		let tries = 0;
		for (const start = Date.now(); !this.frames.has(this.target); await sleep(25)) {
			if (this.gone) throw new Error("The page was closed.");
			if (Date.now() - start > ANSWERS) throw new Error("There is nothing to read on this page.");
			// When a page moves to another process, the end of its old worlds can be told after the start of the new. So all are told again.
			if (++tries % 12 === 0) for (const part of ["discardConsoleEntries", "disable", "enable"]) this.browser.tell(this.main, `Runtime.${part}`);
		}
		return [...this.frames.values()].sort((a, b) => Number(b.id === this.target) - Number(a.id === this.target));
	}

	/** The text with marks, of the frames too. */
	async read(): Promise<Reading> {
		for (let tries = 1; ; tries++) {
			try {
				let first = 0;
				let whole: Reading | undefined;
				for (const frame of await this.all()) {
					const part = await this.inside(frame, "(first) => arbor.read(first)", [first]).catch((error) => {
						if (frame.id === this.target) throw error;
					});
					if (!part) continue;
					first += part.marks;
					if (!whole) whole = part;
					else if (part.text) whole.text += `\n\nIn a frame of the page, ${part.url}:\n${part.text}`;
				}
				return whole as Reading;
			} catch (error) {
				// It went to another page meanwhile.
				if (tries > 3 || !/context|navigated|closed/i.test((error as Error).message) || this.gone) throw error;
				await sleep(200);
			}
		}
	}

	async find(target: string): Promise<Element> {
		if (!target) throw new Error('"target" is missing: a number from the page\'s text, a CSS selector, or the text on it.');
		for (const frame of await this.all()) {
			const object = await this.inside(frame, "(target) => arbor.find(target)", [target], true).catch((error) => {
				if (frame.id === this.target) throw error;
			});
			if (object) return { frame, object };
		}
		throw new Error(`Nothing on the page is "${target}". browser_read gives the numbers there are now.`);
	}

	/** What using it would do. Null: what has the focus. */
	async about(element: Element | null, enter: boolean): Promise<About | null> {
		if (element) return { ...(await this.inside(element.frame, "(el, enter) => arbor.about(el, enter)", [element, enter])), frame: element.frame.id };
		this.focused = this.target;
		for (const frame of await this.all()) {
			const about = await this.inside(frame, "(enter) => arbor.about(null, enter)", [enter]).catch(() => null);
			if (about) return { ...about, frame: (this.focused = frame.id) };
		}
		return null;
	}

	mark = (by: "script" | "vault" | "card") => void this.marks[by].add(this.loader);
	isMarked = (by: "script" | "vault" | "card") => this.marks[by].has(this.loader);
	/** The sign-in form that is seen here, or the one with this in it. In a frame only when that is of the page's own site, as another site around it could put anything over it. */
	async signing(target = ""): Promise<Signing | null> {
		const form = await this.form("signs", target);
		if (form?.several) throw new Error("This form has several fields for a password, so it is no sign-in: the vault fills in none of them.");
		return form;
	}

	/** The same for a payment form. */
	paying = async (target = ""): Promise<Paying | null> => {
		const form = await this.form("pays", target);
		return form && { ...form, button: "", does: "" };
	};

	private async form(which: "signs" | "pays", target: string): Promise<Told | null> {
		const element = target ? await this.find(target) : null;
		const frames = await this.all(), [{ origin }] = frames;
		if (element && element.frame.origin !== origin) throw new Error(`"${target}" is in a frame of ${element.frame.origin}, not of the page's own site: the vault fills in nothing there.`);
		for (const frame of element ? [element.frame] : frames.filter((frame) => frame.origin === origin)) {
			const found = await this.inside(frame, `(el) => arbor.${which}(el)`, [element]);
			if (found) return { ...found, to: found.to ?? origin, at: origin, frame };
		}
		return null;
	}

	/** A sign-in was sent. One of the user's own has worked when the page asks for no password any more. */
	private async sent(frame: Frame | undefined, { user, password }: Record<"user" | "password", string>): Promise<void> {
		const site = frame?.origin ?? "";
		if (!site || site !== this.frames.get(this.target)?.origin) return;
		if (!password) return void (this.named = { site, user });
		const name = user || (this.named.site === site ? this.named.user : "");
		if (password !== this.typed) return;
		this.typed = "";
		let refused = "";
		for (const wait of [500, 2_000, 5_000]) {
			await sleep(wait);
			await this.settle();
			// It was asked for once more, and then the user went elsewhere: that says nothing of the password.
			if (this.gone || this.typed || (refused && refused !== this.loader)) return;
			const at = this.loader, asks = await this.signing().then((form) => form?.password, () => true);
			if (!asks && at === this.loader) return this.around.signedIn(this, site, name, password);
			if (at === this.loader) refused = at;
		}
	}

	/** Fills in that form and sends it, all in one: when this is over, no password stands on the page. */
	async sign({ frame }: Signing, values: Record<string, string>, signal: AbortSignal): Promise<void> {
		this.users.learn(values.user ?? "");
		this.around.hidden.learn(values.password ?? "");
		this.mean(frame.id);
		this.mark("vault");
		this.byHand = false;
		try {
			await this.inside(frame, "(json) => arbor.sign(JSON.parse(json))", [JSON.stringify(values)]);
			this.focused = frame.id;
			signal.throwIfAborted();
			if (await this.inside(frame, "() => !!arbor.pressed()")) await this.click({ frame, object: await this.inside(frame, "() => arbor.pressed()", [], true) });
			else await this.press("Enter");
			await this.settle(signal);
		} catch (error) {
			throw new Error(this.around.hidden.clean(this.users.strip((error as Error).message)));
		} finally {
			if (this.frames.get(frame.id) === frame) await this.inside(frame, "() => arbor.unsign()").catch(() => {});
		}
	}

	/** Fills in that payment form. From then on nothing that this page sends or shows in a picture is for the model. Gives the fields it filled in. */
	async pay({ frame }: Paying, values: Record<string, string>): Promise<string[]> {
		const digits = (values.number ?? "").replace(/\D/g, "");
		const groups = (digits.length === 15 ? /^(\d{4})(\d{6})(\d{5})$/.exec(digits)?.slice(1) : digits.match(/\d{1,4}/g)) ?? [];
		for (const form of [values.number ?? "", digits, groups.join(" "), groups.join("-")]) this.around.hidden.learn(form);
		this.mark("vault");
		this.mark("card");
		this.byHand = false;
		return this.inside(frame, "(json) => arbor.pay(JSON.parse(json))", [JSON.stringify(values)]);
	}

	/** How far a frame that runs apart, or the page, is scrolled, and how large it is. */
	private async view(session: string): Promise<number[]> {
		const root = this.frames.get(this.sessions.get(session)?.frame ?? "");
		if (!root) throw new Error(GONE);
		return this.inside(root, "() => [scrollX, scrollY, innerWidth, innerHeight]");
	}

	/** A point of it, scrolled into sight, in the page's pixels. Null: it takes no place on the page. */
	private async spot({ frame, object }: Element, [across, down] = POINTS[0]): Promise<Spot | null> {
		const ask = (method: string, params: object, session: string) => this.answers(this.call(method, params, ANSWERS, session));
		await ask("DOM.scrollIntoViewIfNeeded", { objectId: object }, frame.session).catch(() => {});
		// A frame that runs apart counts from its own corner.
		const owners: { session: string; inner: string; backendNodeId: number }[] = [];
		let inner = frame.session;
		for (let { parent, frame: id } = this.sessions.get(frame.session) ?? { parent: "", frame: "" }; parent; { parent, frame: id } = this.sessions.get(parent) ?? { parent: "", frame: "" }) {
			const { backendNodeId } = await ask("DOM.getFrameOwner", { frameId: id }, parent);
			await ask("DOM.scrollIntoViewIfNeeded", { backendNodeId }, parent).catch(() => {});
			owners.push({ session: parent, inner, backendNodeId });
			inner = parent;
		}
		const { quads } = await ask("DOM.getContentQuads", { objectId: object }, frame.session).catch(() => ({ quads: [] }));
		const quad: number[] | undefined = quads.find((quad: number[]) => Math.abs(quad[2] - quad[0]) > 1 && Math.abs(quad[5] - quad[1]) > 1);
		if (!quad) return null;
		const within = ([x, y, x1, y1, , , x3, y3]: number[], across: number, down: number) => ({ x: x + (x1 - x) * across + (x3 - x) * down, y: y + (y1 - y) * across + (y3 - y) * down });
		const point = within(quad, across, down);
		const at: Spot = { ...point, way: [{ session: frame.session, ...point, frame: frame.id }] };
		for (const { session, inner, backendNodeId: node } of owners) {
			// The page around it may show it larger, smaller or turned.
			const [, , width, height] = await this.view(inner);
			const { model } = await ask("DOM.getBoxModel", { backendNodeId: node }, session);
			const point = within(model.content, at.x / width, at.y / height);
			Object.assign(at, point).way.push({ session, ...point, node });
		}
		return at;
	}

	/** Whether the browser itself finds nothing else at the point, through all frames. */
	private async isFree({ way }: Spot): Promise<boolean> {
		for (const { session, x, y, frame, node } of way) {
			const [left, top] = await this.view(session);
			const hit = await this.call("DOM.getNodeForLocation", { x: Math.floor(x + left), y: Math.floor(y + top) }, ANSWERS, session).catch(() => null);
			if (!hit || (node ? hit.backendNodeId !== node : hit.frameId !== frame)) return false;
		}
		return true;
	}

	private async inTurn<T>(work: () => Promise<T>): Promise<T> {
		const mine = this.turn.then(work);
		this.turn = mine.catch(() => {});
		return mine;
	}

	private shutNew(session: string): void {
		const made = this.answers(this.call("Page.addScriptToEvaluateOnNewDocument", { source: "globalThis.gate = {}", worldName: WORLD }, ANSWERS, session));
		const script = made.then(({ identifier }) => identifier, (error) => {
			if (this.sessions.has(session)) throw error;
			return "";
		});
		// For a frame that comes during a press nobody waits: a failure that nobody hears of would end the whole program.
		script.catch(() => {});
		this.shut.set(session, script);
	}

	/**
	 * The model's mouse or keys: what they do reaches only this element, or what has the focus in this frame. In every other frame, also in
	 * one that comes meanwhile, it is stopped before the page hears of it.
	 */
	private only = (id: string, element: Element | null, keys: boolean, work: () => Promise<void>): Promise<void> => this.inTurn(async () => {
		const each = <T>(what: (frame: Frame) => Promise<T>) => Promise.all([...this.frames.values()].map((frame) => what(frame).catch((error) => {
			// One that is gone has a new one in its place, which began shut.
			if (frame.id === id || this.frames.get(frame.id) === frame) throw error;
		})));
		let stopped: unknown[] = [];
		this.byHand = false;
		try {
			this.sure();
			for (const session of this.sessions.keys()) this.shutNew(session);
			await Promise.all(this.shut.values());
			if (!this.frames.has(id)) throw new Error(GONE);
			await each((frame) => this.inside(frame, "(el, keys) => arbor.shut(el, keys)", frame.id === id ? [element, keys] : [null, false]));
			await work();
		} finally {
			const made = [...this.shut];
			this.shut.clear();
			for (const [session, script] of made) script.then((identifier) => this.browser.tell(session, "Page.removeScriptToEvaluateOnNewDocument", { identifier }), () => {});
			stopped = await Promise.all([...this.frames.values()].map((frame) => this.inside(frame, "() => arbor.open()").catch(() => false)));
		}
		if (stopped.some(Boolean)) throw new Error(keys ? LEFT : "Something came under the pointer during the press, and that got nothing of it. Look at the page again with browser_read.");
	});

	/** Whether so many presses reached what they were meant for. A page that was left or closed by one can't tell. */
	private async landed(id: string, presses: number, whole = false): Promise<boolean> {
		const frame = this.frames.get(id);
		const landed = frame && (await this.inside(frame, "(whole) => arbor.landed(whole)", [whole]).catch(() => undefined));
		return landed === undefined || landed >= presses;
	}

	/** A press or a key. The browser never answers for one that went to a frame which is gone by then: false. */
	private send(method: string, params: object, most?: number): Promise<unknown> {
		let left = () => {};
		const gone = new Promise<false>((done) => this.leaving.add((left = () => void setTimeout(done, 100, false))));
		return Promise.race([this.call(method, params, most), gone]).finally(() => this.leaving.delete(left));
	}

	private async mouse(type: string, x: number, y: number, more: object = {}): Promise<unknown> {
		// A button that is down is let go of in any case.
		if (type !== "mouseReleased") this.sure();
		return this.answers(this.send("Input.dispatchMouseEvent", { type, x, y, ...more }));
	}

	async click(element: Element, button: "left" | "right" = "left", times = 1): Promise<void> {
		let at = await this.spot(element);
		if (!at) return void (await this.inside(element.frame, "(el) => el.click()", [element]));
		await this.only(element.frame.id, element, false, async () => {
			const look = async (at: Spot, point: number[]): Promise<string> =>
				(await this.inside(element.frame, "(el, across, down) => arbor.over(el, across, down)", [element, ...point])) || ((await this.isFree(at)) ? "" : "a frame, or something over the frame it is in");
			let [over, where] = ["", POINTS[0]];
			for (const point of POINTS) {
				at = await this.spot(element, point);
				if (!at) throw new Error(MISSED);
				await this.mouse("mouseMoved", at.x, at.y);
				const lies = await look(at, (where = point));
				over = lies && (over || lies);
				if (!lies) break;
			}
			for (let clickCount = 1; at && clickCount <= times; clickCount++) {
				if (clickCount > 1) over = await look(at, where);
				if (over) throw new Error(`Something lies over it: "${over}". Deal with that first, or press Escape.`);
				await this.mouse("mousePressed", at.x, at.y, { button, clickCount, buttons: button === "left" ? 1 : 2 });
				const answered = await this.mouse("mouseReleased", at.x, at.y, { button, clickCount });
				if (!(await this.landed(element.frame.id, clickCount, answered === false))) throw new Error(MISSED);
			}
		});
	}

	async hover(element: Element): Promise<void> {
		const at = await this.spot(element);
		if (at) await this.mouse("mouseMoved", at.x, at.y);
	}

	/** Writes into a field in place of what it holds; without one, where the cursor is. Gives whether that page is still there: it can go on by itself with the last letter. */
	async type(text: string, element: Element | null): Promise<() => boolean> {
		if (element) {
			// A click first, as some fields come to life only by it.
			await this.click(element).catch(() => {});
			this.focused = element.frame.id;
			if (await this.inside(element.frame, "(el, text) => arbor.fill(el, text)", [element, text])) return () => this.frames.get(element.frame.id) === element.frame;
		}
		const id = this.focused;
		const frame = this.frames.get(id);
		// Letter by letter, as pages listen to keys; a long text at once.
		if (!text && element) await this.press("Delete");
		else if (text.length <= 200 && !/[\r\n]/.test(text)) await this.keys([...text].flatMap((letter) => [keyEvent("down", letter, "", 0), keyEvent("up", letter, "", 0)]));
		else {
			await this.only(id, null, true, async () => {
				this.sure();
				// Into a plain field it goes without the keyboard, where no other frame can hear it.
				if (frame && (await this.inside(frame, "(text) => arbor.put(text)", [text]))) return;
				await this.answers(this.call("Input.insertText", { text }));
				if (!(await this.landed(id, 1))) throw new Error(LEFT);
			});
		}
		return () => this.frames.get(id) === frame;
	}

	/** For what had the focus when it was judged. */
	press = (combination: string) => this.keys(press(combination));

	private keys(events: ReturnType<typeof press>): Promise<void> {
		const frame = this.focused;
		return this.only(frame, null, true, async () => {
			let presses = 0;
			for (const event of events) {
				if (event.type !== "keyUp") this.sure();
				await this.answers(this.send("Input.dispatchKeyEvent", event));
				if (event.type !== "keyUp" && !(await this.landed(frame, ++presses))) throw new Error(LEFT);
			}
		});
	}

	choose = (element: Element, option: string): Promise<void> => this.inside(element.frame, "(el, option) => arbor.choose(el, option)", [element, option]);
	checked = (element: Element): Promise<boolean> => this.inside(element.frame, "(el) => arbor.checked(el)", [element]);

	async scroll(where: string, element: Element | null): Promise<void> {
		if (element) return void (await this.spot(element));
		const to: Record<string, string> = { top: "0, 0", bottom: "0, document.documentElement.scrollHeight" };
		if (to[where]) return void (await this.inside((await this.all())[0], `() => scrollTo(${to[where]})`));
		await this.mouse("mouseWheel", this.width / 2, this.height / 2, { deltaX: 0, deltaY: (where === "up" ? -0.8 : 0.8) * this.height });
	}

	/** Until a text is there, 15 seconds at most. */
	async wait(text: string, signal: AbortSignal): Promise<void> {
		for (const end = Date.now() + 15_000; ; await sleep(200, undefined, { signal })) {
			for (const frame of await this.all()) if (await this.inside(frame, "(text) => arbor.has(text)", [text]).catch(() => false)) return;
			if (Date.now() > end) throw new Error(`"${text}" didn't come within 15 seconds.`);
		}
	}

	/** Runs a script of the model's in the page itself: an expression, or lines of which the last one counts. */
	async run(script: string): Promise<string> {
		this.byHand = false;
		const evaluate = (expression: string, replMode: boolean) => this.answers(this.call("Runtime.evaluate", {
			expression, replMode, awaitPromise: true, returnByValue: true, userGesture: true,
		}, COMES));
		let { result, exceptionDetails: fault } = await evaluate(script, false);
		// It didn't even begin (no stack): lines with "return" are a function's; an "await" or a name used before is for the other mode.
		if (fault?.exception?.className === "SyntaxError" && !fault.stackTrace) {
			const returns = /Illegal return/.test(fault.exception.description);
			({ result, exceptionDetails: fault } = await evaluate(returns ? `(async () => {${script}\n})()` : script, !returns));
		}
		if (fault) throw new Error(fault.exception?.description ?? fault.text);
		if (result.unserializableValue) return result.unserializableValue;
		return typeof result.value === "string" ? result.value : (JSON.stringify(result.value, null, 1) ?? result.description ?? "undefined");
	}

	/** Goes to an address, which the user chose or said yes to, and waits until it is there. Gives the status of the answer. */
	async go(url: string, signal?: AbortSignal): Promise<number | undefined> {
		await this.freed();
		const before = this.counted;
		this.server = serverOf(url);
		const { errorText, isDownload, loaderId } = await this.call("Page.navigate", { url }, COMES).catch((error: Error) => {
			this.browser.tell(this.main, "Page.stopLoading");
			throw error.message === BUSY ? new Error(`${url} didn't answer within ${COMES / 1_000} seconds.`) : error;
		});
		if (loaderId) this.ours = loaderId;
		// A download is no page: the one before stays.
		if (errorText && !isDownload && !(errorText === "net::ERR_ABORTED" && this.loads)) throw new Error(`${url} didn't open: ${WHY[errorText] ?? errorText}.`);
		await this.settle(signal);
		// The first is the page's own, the others are of frames; a redirect keeps the key.
		const own = this.requests.find((request) => request.id > before && request.type === "Document")?.key;
		return this.requests.findLast((request) => request.key === own)?.status;
	}

	async history(step: -1 | 1): Promise<void> {
		await this.freed();
		await this.look();
		const entry = this.past.entries[this.past.at + step];
		if (!entry) throw new Error(step < 0 ? "There is no page before this one." : "There is no page after this one.");
		await this.call("Page.navigateToHistoryEntry", { entryId: entry.id });
	}

	/** Not one that came just now, which may send a form. */
	reload = () => this.freed().then(() => this.call("Page.reload", { loaderId: this.meant || this.loader || undefined }));
	stop = () => this.call("Page.stopLoading");
	/** Only once it has begun: closed before, it would hold up the page that opened it, for good. */
	close = () => void this.begun.then(() => this.browser.tell("", "Target.closeTarget", { targetId: this.target }));

	/** Until nothing loads any more for a moment. What never ends, such as a stream of events, isn't waited for. */
	async settle(signal?: AbortSignal): Promise<void> {
		await sleep(50, undefined, { signal });
		const start = Date.now();
		for (let quiet = start; !this.gone && Date.now() - quiet < 250; await sleep(25, undefined, { signal })) {
			const now = Date.now();
			const open = this.requests.some(({ took, type, at }) => took === undefined && !/^(EventSource|Ping|Media)$/.test(type) && now - at < COMES);
			if (this.loading || open || this.loads) quiet = now;
			// A page may take long to come, and so may a download; the rest of its requests may not.
			if (now - start > (this.loading ? COMES : this.loads ? 3 * QUIET : QUIET)) return;
		}
	}

	/** What the window shows, or with `from` a part of the whole page, from so many px on. `to` is where the part ends, `height` where the page does. */
	async screenshot(from: number | null): Promise<{ jpeg: Buffer; from: number; to: number; height: number }> {
		const { cssContentSize: whole, cssVisualViewport: view } = await this.call("Page.getLayoutMetrics");
		const area = from === null ? { x: view.pageX, y: view.pageY, width: view.clientWidth, height: view.clientHeight } : { x: 0, y: Math.min(Math.max(from, 0), Math.max(whole.height - 1, 0)), width: whole.width, height: 0 };
		// The browser itself makes a picture larger by the screen's sharpness.
		const scale = Math.min(from === null ? this.scale : 1, SIDE / area.width, from === null ? SIDE / area.height : 1);
		if (from !== null) area.height = Math.min(whole.height - area.y, Math.floor(SIDE / scale));
		// Without a part named, the picture is what the window really shows; with one the page is laid out anew for it.
		const clip = from === null && scale === this.scale ? {} : { clip: { ...area, scale: scale / this.scale }, captureBeyondViewport: true };
		const { data } = await this.answers(this.call("Page.captureScreenshot", { format: "jpeg", quality: 75, ...clip }, COMES));
		return { jpeg: Buffer.from(data, "base64"), from: area.y, to: Math.round(area.y + area.height), height: whole.height };
	}

	cookies = async (url = this.url): Promise<Told[]> => (await this.call("Network.getCookies", { urls: [url] })).cookies;
	setCookie = (name: string, value: string) => this.call("Network.setCookie", { name, value, url: this.url });
	removeCookie = (name: string) => this.call("Network.deleteCookies", { name, url: this.url });

	// What the user sees and does.

	/** When the user last did something here; whether the page is theirs by that, so that the model waits; and whether it has yet to hear of it. */
	touched = 0;
	isTheirs = false;
	private met = false;
	private over: NodeJS.Timeout | undefined;
	private works = false;
	private hand: BrowserInput[] = [];
	private handing = false;
	private held = 0;

	/** The user's first click or key takes the page, and each one keeps it for a while. */
	touch(): void {
		this.touched = this.used = Date.now();
		this.met = true;
		clearTimeout(this.over);
		this.over = setTimeout(() => void this.rests(this.touched), HAND.rests).unref();
		if (!this.isTheirs) this.around.changed();
		this.isTheirs = true;
	}

	private async rests(touched: number): Promise<void> {
		const ask = (frame: Frame) => this.call("Runtime.callFunctionOn", { functionDeclaration: "() => arbor.writes()", uniqueContextId: frame.world, returnByValue: true }, 2_000, frame.session);
		const writes = (await Promise.all([...this.frames.values()].map((frame) => ask(frame).then(({ result }) => result.value === true, () => false)))).some(Boolean);
		if (this.touched !== touched) return;
		if (writes) this.over = setTimeout(() => this.release(), HAND.writes - HAND.rests).unref();
		else this.release();
	}

	/** The user is done here. */
	release(): void {
		clearTimeout(this.over);
		if (this.isTheirs) this.around.changed();
		this.isTheirs = false;
	}

	/** The model is at work here, or no longer. */
	work(works: boolean): void {
		this.works = works;
		this.around.changed();
	}

	/** In order and one at a time; of the ways of a mouse that weren't sent yet, only the last. To move it, or to scroll, is only looking. */
	input(input: BrowserInput): void {
		const isMove = (input?: BrowserInput) => input?.type === "mouse" && input.what === "move";
		if (!isMove(input) && input.type !== "wheel") this.touch();
		if (isMove(input) && isMove(this.hand.at(-1))) this.hand.pop();
		this.hand.push(input);
		if (!this.handing) void this.handOver();
	}

	private async handOver(): Promise<void> {
		this.handing = true;
		for (let next = this.hand.shift(); next; next = this.hand.shift()) {
			const [method, params] = this.event(next);
			if (next.type === "text" || next.type === "key") this.byHand = true;
			// A page that hangs may not hold up the user for long.
			await this.inTurn(() => this.send(method, params, 2_000)).catch(() => {});
		}
		this.handing = false;
	}

	private event(input: BrowserInput): [string, object] {
		if (input.type === "text") return ["Input.insertText", { text: input.text }];
		if (input.type === "key") return ["Input.dispatchKeyEvent", keyEvent(input.what, input.key, input.code, input.keys)];
		const { x, y } = input;
		if (input.type === "wheel") return ["Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: input.dx, deltaY: input.dy }];
		const bit = [1, 4, 2, 8, 16][input.button] ?? 0;
		if (input.what === "down") this.held |= bit;
		if (input.what === "up") this.held &= ~bit;
		return ["Input.dispatchMouseEvent", {
			type: { down: "mousePressed", up: "mouseReleased", move: "mouseMoved" }[input.what], x, y, modifiers: input.keys, clickCount: input.clicks, buttons: this.held,
			button: ["left", "middle", "right", "back", "forward"][input.what === "move" ? ([0, 2, 1].find((n) => this.held & [1, 4, 2][n]) ?? -1) : input.button] ?? "none",
		}];
	}

	private picture: Picture | null = null;
	/** Since when a picture waits to be fetched. */
	private waiting = 0;
	private filming = false;
	/** Counts each start and end of the pictures: only the last start is tried again. */
	private films = 0;

	frame(after: number): Picture | null {
		this.waiting = 0;
		if (!this.filming) this.film(true);
		return this.picture && this.picture.version > after ? this.picture : null;
	}

	private film(on: boolean): void {
		this.filming = on;
		const film = ++this.films;
		if (!on) return this.browser.tell(this.main, "Page.stopScreencast");
		const size = { maxWidth: Math.round(this.width * this.scale), maxHeight: Math.round(this.height * this.scale) };
		const { picture } = this;
		// While one page takes another's place the browser refuses, or agrees and then sends nothing. Only a picture shows that it began.
		void this.browser.call(this.main, "Page.startScreencast", { format: "jpeg", quality: 75, ...size }).then(() => 500, () => 100).then(async (soon) => {
			await sleep(soon);
			if (film === this.films && picture === this.picture && !this.gone && !this.crashed) this.film(true);
		});
	}

	private measure(): void {
		this.browser.tell(this.main, "Emulation.setDeviceMetricsOverride", { width: this.width, height: this.height, deviceScaleFactor: this.scale, mobile: false });
	}

	size(width: number, height: number, scale: number): void {
		const within = (value: number, least: number, most: number) => Math.min(Math.max(value, least), most);
		const next = [within(Math.round(width), 240, 4_000), within(Math.round(height), 160, 4_000), within(scale, 0.5, 2)];
		if (next.join() === [this.width, this.height, this.scale].join()) return;
		[this.width, this.height, this.scale] = next;
		this.measure();
		if (!this.filming) return;
		this.film(false);
		this.film(true);
	}
}

const MISSED = "The press didn't reach it, and nothing else got it: it is disabled, it moved, or something came in its way. Look at the page again with browser_read.";
const LEFT = "The focus went elsewhere, so nothing more was typed, and what has it now got nothing. Look at the page again with browser_read.";
const WHY: Record<string, string> = {
	"net::ERR_NAME_NOT_RESOLVED": "there is no such address", "net::ERR_CONNECTION_REFUSED": "nothing answers there; is its server running?",
	"net::ERR_INTERNET_DISCONNECTED": "this computer is offline", "net::ERR_CONNECTION_TIMED_OUT": "it doesn't answer", "net::ERR_FILE_NOT_FOUND": "there is no such file",
	"net::ERR_CERT_AUTHORITY_INVALID": "its certificate isn't from an authority that is trusted", "net::ERR_CERT_DATE_INVALID": "its certificate has run out",
};

function serverOf(url: string): string {
	try {
		return /^file:/i.test(url) ? fileOf(url).server : "";
	} catch {
		return url; // No path of this system: who knows where the browser would look.
	}
}

/** An object in the console, as far as DevTools gives it along. */
function preview(arg: Told): string {
	const { preview, description, type } = arg;
	if (!preview || arg.subtype === "error" || arg.subtype === "node") return description ?? type;
	const parts = preview.properties.map(({ name, value }: Told) => (preview.subtype === "array" ? value : `${name}: ${isSecret(name) ? "(hidden)" : value}`));
	const inside = [...parts, ...(preview.overflow ? ["…"] : [])].join(", ");
	return preview.subtype === "array" ? `[${inside}]` : `{${inside}}`;
}
