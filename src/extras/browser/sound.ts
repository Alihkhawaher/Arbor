/**
 * No page is heard until the user turns its sound on. The browser's switch for that is for all pages at once, and lets speech through. What
 * mutes a single tab, as a person does with the right mouse button, only an extension may do. So the browser gets one of ours: a manifest and an
 * empty page, with no right to anything and no line of code. What it does it is told through DevTools' pipe, page by page.
 *
 * Into private pages the browser lets no extension: a script in the page keeps these silent for good, and so it does with all pages in a
 * browser that doesn't take ours.
 */

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { readText, writeWhole } from "../disk";
import type { Connection, Told } from "./connection";

const STARTS = 15_000;
/** A page waits at most so long to be muted before it begins. */
const MUTES = 3_000;
const FILES = { "manifest.json": `{ "manifest_version": 3, "name": "Arbor: sound by page", "version": "1.0", "incognito": "not_allowed" }\n`, "page.html": "<!doctype html>\n" };

/** Puts the extension there, in place of what another program made of it. Gives its folder, "" when the disk doesn't take it. */
export function madeIn(folder: string): string {
	try {
		mkdirSync(folder, { recursive: true });
		for (const [name, text] of Object.entries(FILES)) if (readText(join(folder, name)) !== text) writeWhole(join(folder, name), text);
		return folder;
	} catch {
		return "";
	}
}

export class Sound {
	/** The tabs that belong to a page already. */
	private readonly known: number[] = [];
	private last: Promise<unknown> = Promise.resolve();
	/** One page took too long, so nobody can say any more which tab is whose: from here on the script does it. */
	private lost = false;

	/** `target`: the extension's own page, which is none of the user's. */
	private constructor(private readonly browser: Connection, readonly target: string, private readonly session: string) {}

	/** In a browser that has just started. Fails when it doesn't take the extension. */
	static async start(browser: Connection, folder: string): Promise<Sound> {
		const { id } = await browser.call("", "Extensions.loadUnpacked", { path: folder }, STARTS);
		const url = `chrome-extension://${id}/page.html`;
		const { targetId } = await browser.call("", "Target.createTarget", { url, newWindow: true }, STARTS);
		const { sessionId } = await browser.call("", "Target.attachToTarget", { targetId, flatten: true }, STARTS);
		const sound = new Sound(browser, targetId, sessionId);
		for (const end = Date.now() + STARTS; Date.now() < end; await sleep(20)) {
			const at = await sound.run("globalThis.chrome?.tabs ? 'there' : location.protocol").catch(() => "");
			if (at === "there") return sound;
			// It was asked for before the browser knew the extension.
			if (at === "chrome-error:") await browser.call(sessionId, "Page.navigate", { url });
		}
		throw new Error("The browser didn't start the part that mutes pages.");
	}

	private async run(expression: string): Promise<Told> {
		const { result, exceptionDetails } = await this.browser.call(this.session, "Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, MUTES);
		if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
		return result.value;
	}

	/** Whether this tab is heard now, after it was turned on or off. */
	turn = async (tab: number, on: boolean): Promise<boolean> => (await this.run(`chrome.tabs.update(${tab}, { muted: ${!on} }).then((tab) => !tab.mutedInfo.muted)`)) === true;

	/**
	 * Mutes a page that has just come, before it begins, and gives its tab; null: a script has to do it. DevTools knows a page and its window,
	 * the extension a window and its tabs. So they go one after the other: the first tab in there that is nobody's yet is this page's.
	 */
	mute(target: string): Promise<number | null> {
		const made = this.last.then(async () => {
			if (this.lost) return null;
			const { windowId } = await this.browser.call("", "Browser.getWindowForTarget", { targetId: target }, MUTES);
			const ids: number[] = await this.run(`chrome.tabs.query({ windowId: ${windowId} }).then((tabs) => tabs.map((tab) => tab.id))`);
			const tab = Math.min(...ids.filter((id) => !this.known.includes(id)));
			if (!Number.isFinite(tab)) return null;
			this.known.push(tab);
			return (await this.turn(tab, false)) ? null : tab;
		}).catch(() => null); // It is closed again already.
		this.last = made;
		return new Promise((done) => {
			const late = setTimeout(() => {
				this.lost = true;
				done(null);
			}, MUTES);
			void made.then((tab) => (clearTimeout(late), done(tab)));
		});
	}
}

/** Silences a page from within, before its first own line and in each frame: what plays, what is made of tones, and speech. The page works on as if it were heard. */
export const SILENT = String.raw`(() => {
	const media = HTMLMediaElement.prototype, own = (name) => Object.getOwnPropertyDescriptor(media, name), muted = own("muted");
	const hush = (el) => muted.set.call(el, true);
	Object.defineProperty(media, "muted", { ...muted, set() { hush(this); } });
	const { play } = media;
	media.play = function () { hush(this); return play.call(this); };
	// One can play by itself as soon as it has something to play, also when it stands nowhere on the page.
	for (const name of ["src", "srcObject", "autoplay"]) {
		const { get, set } = own(name);
		Object.defineProperty(media, name, { ...own(name), get, set(value) { hush(this); set.call(this, value); } });
	}
	for (const type of ["loadstart", "play", "volumechange"]) addEventListener(type, ({ target }) => { if (target instanceof HTMLMediaElement && !target.muted) hush(target); }, true);

	const nodes = AudioNode.prototype, { connect } = nodes, ends = new WeakMap();
	const quiet = (end) => {
		if (!(end instanceof AudioDestinationNode) || !(end.context instanceof AudioContext)) return end;
		if (!ends.has(end)) {
			const gain = new GainNode(end.context, { gain: 0 });
			connect.call(gain, end);
			ends.set(end, gain);
		}
		return ends.get(end);
	};
	for (const name of ["connect", "disconnect"]) {
		const does = nodes[name];
		nodes[name] = function (...to) {
			const did = does.apply(this, to.map(quiet));
			return name === "connect" && did ? to[0] : did;
		};
	}

	const speech = globalThis.SpeechSynthesis?.prototype, speak = speech?.speak;
	if (speak) speech.speak = function (words) { words.volume = 0; speak.call(this, words); };
})()`;
