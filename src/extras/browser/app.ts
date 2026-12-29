/**
 * The installed Windows app decides what the browser leaves out and hides, by its lists of many thousand rules, so that both Arbors have
 * one set of them. It is asked over its input and output, one JSON object a line. Nothing waits for it: what it doesn't answer soon is
 * decided here, and one that has grown silent isn't asked for a while.
 */

import { type ChildProcess, spawn } from "node:child_process";
import type { Writable } from "node:stream";
import { linesOf } from "../../net";
import { type Told, together } from "./connection";

/** So long a request of a page waits for an answer, in ms. The app needs less than one. */
const SOON = 250;
/** So long one that said nothing for `SOON` isn't asked, and then only once it has spoken again. */
const RESTS = 30_000;
/** What is seldom asked may take longer: to write a rule down it waits for the other Arbor, five seconds at most. */
export const PATIENT = 6_000;
/** While it does one of these, what was asked after it waits too. */
const WRITES = ["let in", "add", "take"];

/** `args`: a made-up one's, for tests. */
export interface Program { file: string; cwd: string; args?: string[] }
/** A rule and a site as the app has them. */
export interface Shared { sites: string[]; rules: { rule: string; by: string; site: string }[] }

/** What the app gets of our surroundings: where its files are and how it gets to the internet, and none of our keys. */
const PLAIN = /^(systemroot|systemdrive|windir|path|pathext|comspec|temp|tmp|userprofile|homedrive|homepath|username|appdata|localappdata|programdata|programfiles.*|https?_proxy|no_proxy|all_proxy)$/i;

export class App {
	/** It has said hello, and hasn't ended. */
	there = false;
	/** What it wants to run in each page to hide places. */
	script = "";
	private last = 0;
	private heard = 0;
	private restsFrom = 0;
	private restsUntil = 0;
	private readonly waiting = new Map<number, { what: string; done(answer: Told | null): void }>();

	private constructor(private readonly child: ChildProcess) {
		child.on("error", () => this.end());
		child.on("exit", () => this.end());
		child.stdin?.on("error", () => this.end());
		void this.read();
	}

	/** Starts it. `met`: it has said hello; `ended`: it is gone, whoever ended it. It ends with its input, so also when Arbor is killed. */
	static start({ file, cwd, args = ["--ad-lists"] }: Program, met: (app: App, hello: Shared) => void, ended: () => void): App {
		const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => PLAIN.test(name)));
		const app = new App(spawn(file, args, { cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] }));
		app.ended = ended;
		void app.ask("hello", { version: 1 }, 20_000).then((hello) => {
			if (typeof hello?.script !== "string" || !Array.isArray(hello.sites) || !Array.isArray(hello.rules)) return app.end();
			Object.assign(app, { there: true, script: hello.script });
			met(app, hello);
		});
		return app;
	}
	private ended = () => {};

	private async read(): Promise<void> {
		try {
			for await (const line of linesOf(this.child.stdout as NonNullable<ChildProcess["stdout"]>)) {
				this.heard = Date.now();
				const answer = JSON.parse(line);
				const asked = this.waiting.get(answer.id);
				this.waiting.delete(answer.id);
				asked?.done(answer);
			}
		} catch {} // It says what nobody can read.
		this.end();
	}

	/** Whether it is asked now. */
	get awake(): boolean {
		return this.there && (!this.restsFrom || (Date.now() >= this.restsUntil && this.heard > this.restsFrom));
	}

	/** Null when it doesn't answer within `most` ms. What it can't do has an `error` for the user. */
	ask(what: string, more: object, most = SOON): Promise<Told | null> {
		if (this.child.exitCode !== null || !this.child.stdin?.writable) return Promise.resolve(null);
		return new Promise((done) => {
			const id = ++this.last, asked = Date.now();
			const late = setTimeout(() => {
				// When we were busy ourselves, the answer may be here already, still to be read.
				setImmediate(() => setImmediate(() => {
					if (!this.waiting.delete(id)) return;
					done(null);
					// Not a word since: whoever else waits needn't wait longer.
					if (this.heard <= asked && most === SOON) this.rest();
				}));
			}, most);
			this.waiting.set(id, { what, done: (answer) => (clearTimeout(late), done(answer)) });
			together(this.child.stdin as Writable, `${JSON.stringify({ id, do: what, ...more })}\n`);
		});
	}

	private rest(): void {
		const writes = [...this.waiting.values()].some(({ what }) => WRITES.includes(what));
		this.restsFrom = Date.now();
		this.restsUntil = writes ? 0 : this.restsFrom + RESTS;
		this.give((what) => what === "judge");
	}
	private give(which: (what: string) => boolean): void {
		for (const [id, { what, done }] of this.waiting) if (which(what)) [this.waiting.delete(id), done(null)];
	}

	end(): void {
		const { ended } = this;
		this.ended = () => {};
		this.there = false;
		this.give(() => true);
		this.child.stdin?.end();
		if (this.child.exitCode === null) setTimeout(() => this.child.kill(), 2_000).unref();
		ended();
	}
}
