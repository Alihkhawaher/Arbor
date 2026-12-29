/** A made-up web for the browser's tests, and a hand that uses its tools as the engine does. */

import { describe } from "bun:test";
import { mkdirSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Need, Tool, ToolResult } from "../../api";
import { type MadeUpContext, madeUpContext, madeUpHost, madeUpSession, tempFolder } from "../../testing";
import type { Line } from "../memory/store";
import { installed } from "./connection";
import { Tabs } from "./index";
import { BrowserTools } from "./tools";
import { Way } from "./way";

export type Pages = Record<string, string | ((ask: IncomingMessage, answer: ServerResponse) => void)>;

/** `shop.example`, `news.example` and `router.lan` all lead to this server. */
export class MadeUpWeb {
	private server?: Server;
	port = 0;
	/** What was sent to it: "POST /order body". */
	readonly got: string[] = [];

	constructor(private readonly pages: Pages) {}

	async open(): Promise<void> {
		this.server = createServer(async (ask, answer) => {
			let body = "";
			for await (const piece of ask) body += piece;
			const path = (ask.url ?? "/").split("?")[0];
			if (ask.method === "POST") this.got.push(`${ask.method} ${path} ${body}`);
			const page = this.pages[path];
			if (typeof page === "function") return page(ask, answer);
			answer.writeHead(page === undefined ? 404 : 200, { "content-type": "text/html; charset=utf-8" }).end(page ?? "Not here");
		});
		await new Promise<void>((done) => this.server?.listen(0, "127.0.0.1", done));
		this.port = (this.server?.address() as AddressInfo).port;
	}

	at = (path: string, host = "localhost") => `http://${host}:${this.port}${path}`;

	close(): void {
		this.server?.closeAllConnections();
		this.server?.close();
	}
}

export class Hand {
	readonly host = madeUpHost({ settings: { "browser.ads": true, "browser.adsShown": [] }, list: [madeUpSession({ id: "one" }), madeUpSession({ id: "two" })] });
	readonly kept: Line[] = [];
	readonly folder = tempFolder();
	readonly tabs = new Tabs(this.folder, ["--host-resolver-rules=MAP *.example 127.0.0.1,MAP *.lan 127.0.0.1,MAP *.doubleclick.net 127.0.0.1"], new Way(
		async (name) => [{ address: name === "inside.example" ? "10.0.0.5" : "93.184.216.34", family: 4 }], ({ port }) => connect(port, "127.0.0.1")));
	readonly tools = new BrowserTools(this.tabs, `${this.folder}/pictures`, (_, lines) => void this.kept.push(...lines));
	/** What the last call would have asked the user. */
	needs: Need[] = [];
	title = "";

	constructor() {
		// Edge looks for this folder in the user's home, and the tests' home is empty.
		mkdirSync(join(homedir(), "AppData/Local"), { recursive: true });
		this.tabs.host = this.host;
	}

	context = (session = "one", more = {}): MadeUpContext => madeUpContext({ id: session, folder: this.folder, ...more }, this.host);

	/** Looks at a call that the user then says no to: it doesn't run. */
	async refused(name: string, args: Record<string, unknown> = {}, context = this.context()): Promise<string[]> {
		const { needs = [] } = await (this.tools.tools.find((tool) => tool.name === (name === "show" ? "show_visual" : `browser_${name}`)) as Tool).check(args, context);
		return needs.map(({ why }) => why);
	}

	/** Looks at a call, then does it: the user says yes to everything. `between`: what happens while they think. */
	async whole(name: string, args: Record<string, unknown>, context = this.context(), between?: () => Promise<unknown>): Promise<ToolResult> {
		const tool = this.tools.tools.find((tool) => tool.name === (name === "show" ? "show_visual" : `browser_${name}`)) as Tool;
		const { needs = [], title } = await tool.check(args, context);
		[this.needs, this.title] = [needs, title];
		await between?.();
		return tool.run(args, context);
	}

	async use(name: string, args: Record<string, unknown> = {}, context?: MadeUpContext): Promise<string> {
		return (await this.whole(name, args, context)).text;
	}
}

/** Why a call failed. */
export const fault = (work: Promise<unknown>): Promise<string> => work.then((value) => `It went well: ${JSON.stringify(value)}`, (error: Error) => error.message);

const page = (body: string) => `<!doctype html><title>Made up</title>${body}`;
/** The pages of all browser tests. */
export const web: MadeUpWeb = new MadeUpWeb({
	"/": page(`<h1>Tea shop</h1><p>Green   tea,<br>fresh</p><a href="/more">More</a> <button id=save onclick="this.after(' saved')">Save</button>
		<label>Name <input name=name value=Ann></label><label><input type=checkbox id=news> News</label><input type=date id=day>
		<select id=size><option value=s>Small<option value=l>Large</select><input type=password name=pw value=hunter22>
		<div hidden>Not seen</div><table><tr><td>One<td>Two</table><div id=x><template shadowrootmode=open><button>In the shadow</button></template></div>
		<p dir=rtl>شاي أخضر</p>`),
	"/more": page("<p>More of it"),
	"/moved": (_, answer) => answer.writeHead(302, { location: web.at("/", "router.lan") }).end(),
	"/frames": page(`<p>Outside<iframe src="/inner" style="margin:30px"></iframe><iframe id=far style="margin:50px;border:7px solid"></iframe><script>far.src = "http://127.0.0.1:" + location.port + "/inner"</script>`),
	"/inner": page(`<p>Inside</p><button onclick="this.textContent = 'Pressed ' + location.hostname">Press me on <script>document.write(location.hostname)</script></button>`),
	"/windows": page(`<a href="/more" target=_blank>New tab</a><button onclick="window.open('/more')">New window</button>`),
	"/load": page(`<a href="/tea.csv" download>Get it</a>`),
	"/tea.csv": (_, answer) => answer.writeHead(200, { "content-type": "text/csv", "content-disposition": 'attachment; filename="..tea list.csv"' }).end("green;2"),
	"/asks": page(`<button onclick="alert('Hello'); this.after(confirm('Sure?') ? ' it was yes' : ' it was no')">Ask</button>`),
	"/hangs": page(`<p>Still here</p><button onclick="setTimeout(() => { for (;;); }, 50)">Hang</button>`),
	"/silent": () => {},
	"/wrong": page(`<img src="/gone.png"><script>console.error("Bad", { a: 1 }); console.log("fine"); fetch("/gone.json"); setTimeout(() => { throw new Error("Oh") })</script>`),
	"/covered": page(`<button onclick="this.after(' reached')">Under</button><div style="position:fixed;inset:0;background:#fff8">Accept cookies</div>`),
	"/shop": page(`<form method=post action="/order"><input name=what value=tea><input type=password name=secretword><button>Send it</button></form><button onclick="this.after(' bought')">Buy now</button>
		<form><input type=search name=q placeholder=Search></form><button onclick="this.after(' turned')">Turn</button><a href="/more">Checkout</a>
		<a href="/more" data-method=delete>This one</a><a href="/more">Delete</a><a href="/more">Read on</a><x-field><template shadowrootmode=open><input name=deep></template></x-field>`),
	"/around": page(`<p>Own page<iframe id=in></iframe><script>document.getElementById("in").src = "http://" + location.search.slice(1) + ":" + location.port + (location.hash.slice(1) || "/shop")</script>`),
	/** Frames that it writes itself, and a window. */
	"/made": page(`<iframe srcdoc="<button>Buy one</button>"></iframe><iframe id=blob></iframe><iframe id=blank></iframe><iframe src="data:text/html,<button>Buy four</button>"></iframe>
		<button onclick="const made = window.open(''); made.document.write('<button>Buy five</button>'); made.document.close()">A window</button>
		<script>blob.src = URL.createObjectURL(new Blob(["<button>Buy two</button>"], { type: "text/html" })); blank.contentDocument.body.innerHTML = "<button>Buy three</button>"</script>`),
	"/form": page(`<form method=post enctype=multipart/form-data action="/order"><input name=what value=tea><input name=pin value=4321><button>Send it</button></form>`),
	"/answer": (_, answer) => answer.writeHead(200, { "content-type": "application/json" }).end(`{"pin":9876,"n":5,"code":"123456","items":"${"x".repeat(3_000)}","token":"topsecret"}`),
	"/tells": page(`<p>Tells<script>console.error("Told by " + location.hostname)</script>`),
	"/long": page(`<body style="margin:0"><div style="height:7000px;background:linear-gradient(red,blue)">`),
	"/wide": page(`<body style="margin:0"><div style="height:500px;width:6000px;background:red">`),
	"/order": page("<p>Thanks"),
	"/login": (_, answer) => answer.writeHead(200, { "content-type": "text/html", "set-cookie": ["sid=s3cr3ts3cr3t; HttpOnly", "theme=dark"] }).end(page(`<script>localStorage.setItem("accessToken", "abcdefgh"); localStorage.setItem("lang", "ar")</script>`)),
	"/draw": page(`<body style="margin:0;height:100vh;background:#fff" onclick="document.body.style.background='red'"><input id=in autofocus oninput="document.title=this.value">`),
});

/** Tests that need a browser are left out where there is none. */
export const inBrowser = installed() ? describe : () => {};
