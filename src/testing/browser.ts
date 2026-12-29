/** Drives the installed Edge or Chrome without a window, over its own protocol. For pictures and tests of the page. */

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PLACES = [
	process.env.ARBOR_BROWSER,
	...["ProgramFiles(x86)", "ProgramFiles"].map((name) => join(process.env[name] ?? "", "Microsoft/Edge/Application/msedge.exe")),
	"/usr/bin/microsoft-edge",
	"/usr/bin/google-chrome",
	"/usr/bin/chromium",
	"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];
export const browserPath = PLACES.find((path) => path && existsSync(path));

type Answer = { resolve: (value: any) => void; reject: (error: Error) => void };

const KEYS: Record<string, number> = {
	Enter: 13, Tab: 9, Escape: 27, " ": 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35,
	PageUp: 33, PageDown: 34, Backspace: 8,
};

export class Browser {
	private count = 0;
	private readonly waiting = new Map<number, Answer>();
	private readonly hearers = new Map<string, (text: string) => void>();
	/** What the page complained about. */
	readonly complaints: string[] = [];

	private constructor(
		private readonly process: ChildProcess,
		private readonly socket: WebSocket,
		private readonly folder: string,
	) {
		socket.onclose = () => {
			for (const { reject } of this.waiting.values()) reject(this.gone());
			this.waiting.clear();
		};
		socket.onmessage = ({ data }) => {
			const { id, result, error, method, params } = JSON.parse(String(data));
			if (id) {
				const answer = this.waiting.get(id);
				this.waiting.delete(id);
				error ? answer?.reject(new Error(error.message)) : answer?.resolve(result);
			} else if (method === "Runtime.bindingCalled") {
				this.hearers.get(params.name)?.(params.payload);
			} else if (method === "Runtime.exceptionThrown") {
				this.complaints.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
			} else if (method === "Runtime.consoleAPICalled" && params.type === "error") {
				this.complaints.push(params.args.map((each: any) => each.value ?? each.description).join(" "));
			}
		};
	}

	/** On a computer that has much to do it sometimes doesn't come up; a second one does. */
	static start = (): Promise<Browser> => Browser.begin().catch(() => Browser.begin());

	private static async begin(): Promise<Browser> {
		const folder = mkdtempSync(join(tmpdir(), "arbor-page-"));
		const child = spawn(
			browserPath as string,
			[
				"--headless=new", "--remote-debugging-port=0", `--user-data-dir=${folder}`, "--no-first-run", "--disable-extensions",
				"--disable-sync", "--force-color-profile=srgb", "about:blank",
			],
			// What it writes into its user's folder goes with its own: it lets go of it later than the tests end.
			{ stdio: ["ignore", "ignore", "pipe"], windowsHide: true, env: { ...process.env, USERPROFILE: folder, HOME: folder } },
		);
		const address = await new Promise<string>((resolve, reject) => {
			let text = "";
			child.stderr?.on("data", (data) => {
				text += data;
				const found = /ws:\/\/[^\s]+/.exec(text);
				if (!found) return;
				clearTimeout(limit);
				resolve(found[0]);
			});
			const failed = () => (child.kill(), reject(new Error(`The browser did not start: ${text}`)));
			child.on("exit", failed);
			const limit = setTimeout(failed, 20_000);
		});
		const list: any = await (await fetch(`http://${new URL(address).host}/json/list`)).json();
		const socket = new WebSocket(list.find((each: any) => each.type === "page").webSocketDebuggerUrl);
		await new Promise((resolve) => (socket.onopen = resolve));
		const browser = new Browser(child, socket, folder);
		await browser.send("Page.enable");
		await browser.send("Runtime.enable");
		// A hidden browser's window has no keyboard else, until something is clicked, and the page gives none to its elements then.
		await browser.send("Emulation.setFocusEmulationEnabled", { enabled: true });
		return browser;
	}

	private gone = () => new Error(`The browser is gone, with ${this.process.exitCode ?? this.process.signalCode ?? "its process still there"}.`);

	send(method: string, params: object = {}): Promise<any> {
		return new Promise((resolve, reject) => {
			if (this.socket.readyState !== WebSocket.OPEN) return reject(this.gone());
			this.waiting.set(++this.count, { resolve, reject });
			this.socket.send(JSON.stringify({ id: this.count, method, params }));
		});
	}

	/** Calls a function in the page, or runs the text, and gives back what it returns. */
	async run<T = any>(code: string | (() => T)): Promise<T> {
		const expression = typeof code === "string" ? code : `(${code})()`;
		const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
		if (exceptionDetails) {
			throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
		}
		return result.value;
	}

	/** Gives the page a function of this name, for a text that is heard here. */
	async hear(name: string, hear: (text: string) => void): Promise<void> {
		this.hearers.set(name, hear);
		await this.send("Runtime.addBinding", { name });
	}

	async size(width: number, height: number, scale = 1): Promise<void> {
		await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
	}

	async prefer(features: Record<string, string>): Promise<void> {
		const list = Object.entries(features).map(([name, value]) => ({ name, value }));
		await this.send("Emulation.setEmulatedMedia", { features: list });
	}

	/** Opens a page and waits until something is drawn in it. */
	async open(address: string, drawn: string): Promise<void> {
		await this.send("Page.navigate", { url: address });
		await this.until(`document.readyState === "complete" && ${drawn}`);
	}

	async until(condition: string, longest = 5000): Promise<void> {
		for (const end = Date.now() + longest; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) {
			// A question asked while the page changes to another one is sometimes never answered.
			const late = new Promise((resolve) => setTimeout(resolve, 1000, false));
			if (await Promise.race([this.run(`Boolean(${condition})`).catch(() => false), late])) {
				return;
			}
		}
		throw new Error(`Not so after ${longest} ms: ${condition}\n${this.complaints.join("\n")}`);
	}

	/** "a", "Enter", "Ctrl+Enter". */
	async key(keys: string): Promise<void> {
		const parts = keys === "+" ? ["+"] : keys.split("+");
		const key = parts.pop() as string;
		const modifiers = (parts.includes("Alt") ? 1 : 0) + (parts.includes("Ctrl") ? 2 : 0) + (parts.includes("Shift") ? 8 : 0);
		const text = key === "Enter" ? "\r" : key.length === 1 && !(modifiers & 3) ? key : undefined;
		const code = { key, modifiers, windowsVirtualKeyCode: KEYS[key] ?? key.toUpperCase().charCodeAt(0) };
		await this.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", text, ...code });
		await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...code });
		await this.frame();
	}

	async type(text: string): Promise<void> {
		await this.send("Input.insertText", { text });
		await this.frame();
	}

	/** Presses the middle of the first element this finds. */
	async click(selector: string, button = "left"): Promise<void> {
		const at = await this.point(selector);
		const press = { ...at, button, clickCount: 1 };
		await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
		await this.send("Input.dispatchMouseEvent", { type: "mousePressed", ...press });
		await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...press });
		await this.frame();
	}

	async hover(selector: string): Promise<void> {
		await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...(await this.point(selector)) });
	}

	async wheel(selector: string, deltaY: number): Promise<void> {
		await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", deltaX: 0, deltaY, ...(await this.point(selector)) });
		await this.frame();
	}

	private point(selector: string): Promise<{ x: number; y: number }> {
		return this.run(`(() => { const box = document.querySelector(${JSON.stringify(selector)});
			if (!box) throw new Error("Not on the page: " + ${JSON.stringify(selector)});
			const { left, top, width, height } = box.getBoundingClientRect();
			return { x: left + width / 2, y: top + height / 2 }; })()`);
	}

	/** Until what was asked for is painted. */
	async frame(): Promise<void> {
		await this.run("new Promise((done) => requestAnimationFrame(() => setTimeout(done)))");
	}

	/** Whether all that the page asked for has come. Whoever answers it sets this. */
	settled = () => true;
	/** Until everything asked for is there and nothing has changed for a tenth of a second. */
	async rest(): Promise<void> {
		do {
			await this.quiet();
		} while (!this.settled());
	}
	private async quiet(): Promise<void> {
		// Scrolling and sizes are told with a frame, and without a window those come only when asked for.
		await this.frame();
		await this.frame();
		await this.run(`new Promise((done) => {
			let timer;
			const watch = new MutationObserver(() => again());
			const again = () => (clearTimeout(timer), timer = setTimeout(() => (watch.disconnect(), done()), 100));
			watch.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
			setTimeout(() => (watch.disconnect(), done()), 1500);
			again();
		})`);
	}

	async picture(file: string): Promise<void> {
		await this.frame();
		const { data } = await this.send("Page.captureScreenshot", { format: "png" });
		mkdirSync(join(file, ".."), { recursive: true });
		writeFileSync(file, Buffer.from(data, "base64"));
	}

	async close(): Promise<void> {
		const gone = new Promise((resolve) => this.process.on("exit", resolve));
		await this.send("Browser.close").catch(() => {});
		await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 12_000))]);
		this.process.kill();
		// Its helpers let go of their files a little after it.
		// Windows makes this link in a new user's folder, to another one beside it. `rm` stops at it.
		await rmdir(join(this.folder, "AppData/Local/Microsoft/Windows/INetCache/Content.IE5")).catch(() => {});
		for (let tries = 40; ; tries--) {
			try {
				return await rm(this.folder, { recursive: true, force: true });
			} catch (error) {
				if (!tries) throw error;
				await new Promise((resolve) => setTimeout(resolve, 250));
			}
		}
	}
}
