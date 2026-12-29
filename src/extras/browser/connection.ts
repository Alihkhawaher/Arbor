/**
 * The installed browser, run for Arbor alone: no window, a profile of its own, driven through DevTools' own pipe. The pipe is in place
 * of a port of this computer, which every other program could use too. And a browser ends by itself when its pipe closes, so none is
 * left when Arbor ends, not even after a crash.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { endAll } from "../process";

/** What DevTools answers and tells. Its many shapes are read where they are used. */
// biome-ignore lint/suspicious/noExplicitAny: see above
export type Told = any;
export type Hear = (session: string, method: string, params: Told) => void;

const START = 40_000;
const SWITCHES = [
	"--headless=new", "--remote-debugging-pipe", "--no-startup-window", "--no-first-run", "--no-default-browser-check", "--hide-scrollbars",
	"--password-store=basic", "--use-mock-keychain", "--metrics-recording-only", "--disable-sync",
	"--disable-default-apps", "--disable-component-update", "--disable-background-networking", "--disable-breakpad",
	"--disable-search-engine-choice-screen", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
	"--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,BackForwardCache",
	"--force-device-scale-factor=2", // Live pictures are never sharper than this, whatever a page is told.
];

/** Chrome, else Edge or Chromium, in their usual places. */
export function installed(): string | undefined {
	const { env, platform } = process;
	const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((root) => root !== undefined);
	const places: Partial<Record<NodeJS.Platform, string[]>> = {
		win32: ["Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"].flatMap((exe) => roots.map((root) => join(root, exe))),
		darwin: ["Google Chrome", "Microsoft Edge", "Chromium"].map((name) => `/Applications/${name}.app/Contents/MacOS/${name}`),
	};
	const linux = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"].map((name) => `/usr/bin/${name}`);
	return (places[platform] ?? [...linux, "/snap/bin/chromium"]).find((place) => existsSync(place));
}

/** Writes this with all else that is said in the same moment, at once: a page asks for hundreds of things together, and each writing takes its time. */
export function together(to: Writable, text: string): void {
	if (!to.writableCorked) {
		to.cork();
		process.nextTick(() => to.uncork());
	}
	to.write(text);
}

export class Connection {
	hear: Hear = () => {};
	ended: () => void = () => {};
	open = true;
	private last = 0;
	private readonly waiting = new Map<number, { session: string; done(value: Told): void; fail(error: Error): void }>();
	private said = "";

	private constructor(private readonly process: ChildProcess, readonly profile: string) {
		const [, , , , from] = process.stdio as unknown as Readable[];
		// Messages end with a zero byte and come in any pieces: a letter can be cut, so the bytes are joined first.
		let parts: Buffer[] = [];
		from.on("data", (piece: Buffer) => {
			for (let start = 0; start < piece.length; ) {
				const end = piece.indexOf(0, start);
				parts.push(piece.subarray(start, end < 0 ? undefined : end));
				if (end < 0) return;
				const message = Buffer.concat(parts).toString("utf8");
				parts = [];
				start = end + 1;
				this.receive(JSON.parse(message));
			}
		});
		const end = () => this.end();
		for (const stream of process.stdio) stream?.on("error", end);
		from.on("close", end);
		process.on("error", end);
		process.on("exit", end);
		process.stderr?.on("data", (text) => (this.said = (this.said + text).slice(-2_000)));
	}

	/** Starts it. Another Arbor that uses this profile has it to itself, so the next one is tried. `part`: the folder of our extension; without one it takes none, and is silent. */
	static async start(folder: string, more: string[] = [], part = ""): Promise<Connection> {
		const exe = installed();
		if (!exe) throw new Error("No Chrome, Edge or Chromium was found on this computer. Install one of them to use the browser.");
		let why = "";
		// Edge keeps all others out by the second one. Chrome would keep ours out, too.
		const sound = !part ? ["--mute-audio", "--disable-extensions"] : ["--enable-unsafe-extension-debugging", ...(/edge/i.test(exe) ? [`--disable-extensions-except=${part}`] : [])];
		for (const name of ["profile", "profile-2", "profile-3", "profile-4"]) {
			const profile = join(folder, name);
			mkdirSync(profile, { recursive: true });
			const browser = new Connection(spawn(exe, [...SWITCHES, ...sound, ...more, `--user-data-dir=${profile}`], {
				stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"], windowsHide: true,
			}), profile);
			try {
				await browser.call("", "Browser.getVersion", {}, START);
				return browser;
			} catch {
				why = browser.said.trim().split("\n").at(-1) ?? "";
				browser.kill();
			}
		}
		throw new Error(`The browser ended right after its start. ${why}`.trim());
	}

	private receive(message: Told): void {
		if (message.id === undefined) return this.hear(message.sessionId ?? "", message.method, message.params);
		const asked = this.waiting.get(message.id);
		this.waiting.delete(message.id);
		if (message.error) asked?.fail(new Error(message.error.message));
		else asked?.done(message.result);
	}

	private end(): void {
		if (!this.open) return;
		this.open = false;
		for (const { fail } of this.waiting.values()) fail(new Error("The browser ended."));
		this.waiting.clear();
		this.ended();
	}

	/** One command and its answer; `session`: "" for the browser itself. A page that hangs doesn't answer, so there is a limit. */
	call(session: string, method: string, params: object = {}, most = 20_000): Promise<Told> {
		return new Promise((done, fail) => {
			if (!this.open) return fail(new Error("The browser ended."));
			const id = ++this.last;
			const late = setTimeout(() => {
				this.waiting.delete(id);
				fail(new Error(BUSY));
			}, most);
			const over = <T>(then: (value: T) => void) => (value: T) => {
				clearTimeout(late);
				then(value);
			};
			this.waiting.set(id, { session, done: over(done), fail: over(fail) });
			const to = (this.process.stdio as unknown as Writable[])[3];
			together(to, `${JSON.stringify({ id, method, params, ...(session && { sessionId: session }) })}\0`);
		});
	}

	/** A session has ended: what it was asked gets no answer any more. */
	drop(session: string): void {
		for (const [id, asked] of this.waiting) {
			if (asked.session !== session) continue;
			this.waiting.delete(id);
			asked.fail(new Error(GONE));
		}
	}

	/** A command whose answer nobody needs. */
	tell(session: string, method: string, params: object = {}): void {
		this.call(session, method, params).catch(() => {});
	}

	/** Asks it to end, so that it saves its cookies; after three seconds by force. */
	async close(): Promise<void> {
		if (!this.open) return;
		const gone = new Promise<void>((done) => this.process.once("exit", () => done()));
		this.tell("", "Browser.close");
		const late = setTimeout(() => this.kill(), 3_000);
		await gone;
		clearTimeout(late);
	}

	kill(): void {
		endAll(this.process);
		this.end();
	}

	get pid(): number | undefined {
		return this.process.pid;
	}
}

export const GONE = "What this was meant for is gone from the page. Look at the page again with browser_read.";
export const BUSY = "The page doesn't answer: a script of it is still busy.";
