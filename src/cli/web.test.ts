import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect as dial, type Socket as Tcp } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { connect, type Port, type ToPage, type ToProgram } from "../api";
import { madeUpProgram, madeUpSession, tempFolder } from "../testing";
import { openerOf, showerOf } from "./system";
import { startWeb, type Web } from "./web";

/** The same place, named as one of another computer is; no network is asked for it. */
const far = (path: string) => `\\\\?\\${path}`;
/** Only Windows has such names. */
const onWindows = process.platform === "win32" ? test : test.skip;

let web: Web;
let opened: string[] = [];
afterEach(() => web.close());

async function begin(program = madeUpProgram([])) {
	const files = tempFolder();
	writeFileSync(join(files, "page.js"), "the page");
	opened = [];
	web = await startWeb(program, { version: "1", folder: "/work", port: 0, files, browser: async (url) => void opened.push(url) });
	const address = new URL(web.address);
	return { host: address.host, port: Number(address.port), key: address.searchParams.get("key")!, files };
}

function get(port: number, path: string, headers: Record<string, string> = {}, method = "GET") {
	return new Promise<{ status: number; headers: Record<string, unknown>; text: string }>((done, fail) => {
		request({ host: "127.0.0.1", port, path, headers, method }, (answer) => {
			let text = "";
			answer.on("data", (chunk) => (text += chunk));
			answer.on("end", () => done({ status: answer.statusCode!, headers: answer.headers, text }));
		}).on("error", fail).end();
	});
}

/** A frame as a browser sends it. */
function frame(kind: number, content: string | Buffer, { last = true, masked = true, bits = 0 } = {}): Buffer {
	const bytes = Buffer.from(content as string);
	const mask = randomBytes(4);
	const long = bytes.length < 126 ? Buffer.alloc(0) : Buffer.alloc(bytes.length < 65_536 ? 2 : 8);
	if (long.length === 2) long.writeUInt16BE(bytes.length);
	if (long.length === 8) long.writeBigUInt64BE(BigInt(bytes.length));
	const head = Buffer.from([(last ? 128 : 0) | bits | kind, (masked ? 128 : 0) | (long.length === 2 ? 126 : long.length === 8 ? 127 : bytes.length)]);
	return Buffer.concat([head, long, masked ? mask : Buffer.alloc(0), masked ? bytes.map((byte, at) => byte ^ mask[at & 3]) : bytes]);
}

/** What the server sends, frame by frame. */
class Client {
	frames: { kind: number; content: Buffer }[] = [];
	status = "";
	closed = false;
	#rest = Buffer.alloc(0);
	constructor(readonly tcp: Tcp) {
		tcp.on("data", (chunk) => {
			this.#rest = Buffer.concat([this.#rest, chunk as Buffer]);
			if (!this.status) {
				const end = this.#rest.indexOf("\r\n\r\n");
				if (end < 0) return;
				this.status = this.#rest.subarray(0, end).toString();
				this.#rest = this.#rest.subarray(end + 4);
			}
			while (this.#rest.length >= 2) {
				const short = this.#rest[1];
				const head = short === 126 ? 4 : short === 127 ? 10 : 2;
				if (this.#rest.length < head) return;
				const length = short === 126 ? this.#rest.readUInt16BE(2) : short === 127 ? Number(this.#rest.readBigUInt64BE(2)) : short;
				if (this.#rest.length < head + length) return;
				this.frames.push({ kind: this.#rest[0] & 15, content: this.#rest.subarray(head, head + length) });
				this.#rest = this.#rest.subarray(head + length);
			}
		});
		tcp.on("close", () => (this.closed = true));
		tcp.on("error", () => (this.closed = true));
	}
	async until(true_: () => unknown) {
		const end = Date.now() + 2000;
		while (!true_()) {
			if (Date.now() > end) throw new Error(`Waited in vain: ${true_}`);
			await new Promise((done) => setTimeout(done, 5));
		}
	}
	get code() { return this.frames.find(({ kind }) => kind === 8)?.content.readUInt16BE(); }
}

async function socket(port: number, path: string, headers: Record<string, string>, first: Buffer = Buffer.alloc(0)): Promise<Client> {
	const client = new Client(dial(port, "127.0.0.1"));
	const all = { Upgrade: "websocket", Connection: "Upgrade", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": btoa("the sample nonce"), ...headers };
	client.tcp.write(Buffer.concat([Buffer.from(`GET ${path} HTTP/1.1\r\n${Object.entries(all).map(([name, value]) => `${name}: ${value}`).join("\r\n")}\r\n\r\n`), first]));
	await client.until(() => client.status);
	return client;
}

/** A tab of the browser: its query, and a socket with the headers the browser sends. */
async function tab(host: string, port: number, key: string, first?: Buffer) {
	const { headers } = await get(port, `/?key=${key}`, { Host: host });
	const query = String(headers.location).slice(1);
	return { query, client: await socket(port, `/channel${query}`, { Host: host, Origin: `http://${host}` }, first) };
}

/** The page's side of the channel over it. */
function page(client: Client) {
	const port: Port<ToProgram, ToPage> = { send: (message) => void client.tcp.write(frame(1, JSON.stringify(message))), receive() {} };
	const made = connect(port).program;
	let at = 0;
	const timer = setInterval(() => {
		for (; at < client.frames.length; at++) if (client.frames[at].kind === 1) port.receive(JSON.parse(client.frames[at].content.toString()));
		if (client.closed) clearInterval(timer);
	}, 2);
	return made;
}

describe("the page of arbor web", () => {
	test("comes only with the word, under its own name, for reading", async () => {
		const { host, port, key } = await begin();
		const first = await get(port, `/?key=${key}`, { Host: host });
		expect(first.status).toBe(302);
		const whole = await get(port, String(first.headers.location), { Host: host });
		expect(whole.status).toBe(200);
		expect(whole.text).toContain('<script src="/page.js" defer>');
		expect(whole.text).toContain('<link rel="icon" href="data:image/svg+xml,%3Csvg');
		expect(String(whole.headers["content-security-policy"])).toContain(`connect-src ws://${host};`);
		expect(whole.headers["referrer-policy"]).toBe("no-referrer");
		expect((await get(port, "/page.js", { Host: host })).text).toBe("the page");
		expect((await get(port, "/page.css", { Host: host })).status).toBe(200);
		for (const path of ["/", "/?key=", `/?key=${key}x`, `/?key=${key.slice(1)}a`]) expect((await get(port, path, { Host: host })).status).toBe(403);
		expect((await get(port, `/?key=${key}`, { Host: `evil.test:${port}` })).status).toBe(403);
		expect((await get(port, `/?key=${key}`, { Host: host }, "POST")).status).toBe(405);
		expect((await get(port, "/../../package.json", { Host: host })).status).toBe(404);
	});

	test("an address given to the browser works once and leads to the asked place", async () => {
		const program = madeUpProgram([]);
		const { host, port, key } = await begin(program);
		await web.open({ page: "vault" });
		expect(opened[0]).not.toContain(key);
		const path = opened[0].slice(`http://${host}`.length);
		const { headers } = await get(port, path, { Host: host });
		expect((await get(port, path, { Host: host })).status).toBe(403);
		const client = await socket(port, `/channel${String(headers.location).slice(1)}`, { Host: host, Origin: `http://${host}` });
		const { shell } = page(client);
		expect(await shell.begin()).toEqual({ where: "browser", version: "1", place: { page: "vault" }, kept: null, folders: ["/work"] });
		await shell.shows({ page: "chat", session: "a" });
		await shell.keep({ box: "half a sentence" });
		client.tcp.destroy();
		// The same tab, loaded again.
		const again = page(await socket(port, `/channel${String(headers.location).slice(1)}`, { Host: host, Origin: `http://${host}` }));
		expect(await again.shell.begin()).toMatchObject({ place: { page: "chat", session: "a" }, kept: { box: "half a sentence" } });
	});

	test("a socket needs the word, the name and the page's own origin", async () => {
		const { host, port, key } = await begin();
		const { query, client } = await tab(host, port, key);
		expect(client.status).toContain("101 Switching Protocols");
		expect(client.status).toContain("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
		const good = { Host: host, Origin: `http://${host}` };
		for (const [path, headers] of [
			[`/channel${query}`, { ...good, Origin: "http://evil.test" }],
			[`/channel${query}`, { ...good, Origin: `https://${host}` }],
			[`/channel${query}`, { Host: host }],
			[`/channel${query}`, { Host: `evil.test:${port}`, Origin: `http://evil.test:${port}` }],
			[`/channel?tab=${new URLSearchParams(query).get("tab")}`, good],
			[`/other${query}`, good],
		] as [string, Record<string, string>][]) {
			const refused = await socket(port, path, headers);
			expect(refused.status).toContain("403");
			await refused.until(() => refused.closed);
		}
		expect((await socket(port, `/channel${query}`, { ...good, "Sec-WebSocket-Version": "8" })).status).toContain("400");
	});

	test("several pages, each with the chats it has open; what a page leaves goes on", async () => {
		const program = madeUpProgram([async ({ text }) => text("Hello مرحبا")]);
		program.list.push(madeUpSession({ id: "one", state: "idle" }));
		const { host, port, key } = await begin(program);
		const one = await tab(host, port, key);
		const two = await tab(host, port, key);
		const [a, b] = [page(one.client), page(two.client)];
		const heard: string[] = [];
		a.listen((event) => void heard.push(`a ${event.type}`));
		b.listen((event) => void heard.push(`b ${event.type}`));
		await a.backend.open("one");
		await a.backend.send("one", { text: "hi", files: [] });
		await one.client.until(() => heard.includes("b session") && heard.filter((one) => one === "a session").length === 2);
		expect(heard).toContain("a chat");
		expect(heard).not.toContain("b chat");
		expect((await b.backend.open("one")).items.at(-1)).toMatchObject({ text: "Hello مرحبا" });
		await b.memory.counts().then(() => expect(true).toBe(false), (error) => expect(error.message).toContain("no memory.counts"));
		one.client.tcp.destroy();
		expect(await b.backend.sessions()).toHaveLength(1);
	});

	test("files: only media that a page asked for, whole or in part, and a chat to keep", async () => {
		const program = madeUpProgram([]);
		const { host, port, key, files } = await begin(program);
		const { client } = await tab(host, port, key);
		const { shell } = page(client);
		const film = join(files, "film.mp4");
		writeFileSync(film, "0123456789");
		writeFileSync(join(files, "drawing.svg"), "<svg/>");
		const path = await shell.fileUrl(film);
		expect(await shell.fileUrl(film)).toBe(path);
		expect(await get(port, path, { Host: host })).toMatchObject({ status: 200, text: "0123456789" });
		for (const [range, status, text] of [["bytes=2-4", 206, "234"], ["bytes=7-", 206, "789"], ["bytes=-2", 206, "89"], ["bytes=10-", 416, ""], ["bytes=0-99", 206, "0123456789"]] as const) {
			expect(await get(port, path, { Host: host, Range: range })).toMatchObject({ status, text });
		}
		expect(String((await get(port, await shell.fileUrl(join(files, "drawing.svg")), { Host: host })).headers["content-security-policy"])).toContain("sandbox");
		for (const wrong of [join(files, "page.js"), join(files, "none.png"), "film.mp4", "\\\\server\\share\\a.png", "//server/share/a.png"]) {
			await shell.fileUrl(wrong).then(() => expect(wrong).toBe("refused"), () => {});
		}
		expect((await get(port, "/file/none", { Host: host })).status).toBe(404);
		program.list.push(madeUpSession({ id: "hats", title: "Bob's (green) قبعة" }));
		const chat = String(await shell.saveChat("hats", "markdown"));
		const { status, headers, text } = await get(port, chat, { Host: host });
		expect([status, headers["content-type"], text.startsWith("# Bob's (green) قبعة")]).toEqual([200, "text/markdown; charset=utf-8", true]);
		const disposition = String(headers["content-disposition"]);
		expect(disposition).toMatch(/^attachment; filename\*=UTF-8''[\w.%-]+$/);
		expect(decodeURIComponent(disposition.split("''")[1])).toBe("Bob's (green) قبعة.md");
		expect((await get(port, chat, { Host: "example.com" })).status).toBe(403);
		expect((await get(port, "/chat/hats", { Host: host })).status).toBe(404);
		for (const [as, type] of [["html", "html"], ["text", "plain"]] as const) {
			const saved = await get(port, String(await shell.saveChat("hats", as)), { Host: host });
			// It is never a page of Arbor's own address.
			expect([saved.headers["content-type"], saved.headers["content-security-policy"], String(saved.headers["content-disposition"]).split(";")[0]]).toEqual([`text/${type}; charset=utf-8`, "sandbox", "attachment"]);
		}
		await expect(shell.saveChat("none", "text")).rejects.toThrow("There is no session none.");
		for (const wrong of ["file:///etc/passwd", "javascript:alert(1)", "mailto:someone@example.org"]) await shell.openLink(wrong).then(() => expect(wrong).toBe("refused"), () => {});
	});

	onWindows("a file on another computer is never looked at, but for the user's own folders there", async () => {
		const program = madeUpProgram([], { backend: { projects: async () => [{ id: "p", name: "P", folder: far(project) }] } });
		const { host, port, key } = await begin(program);
		const { shell } = page((await tab(host, port, key)).client);
		const [mine, project, other] = [tempFolder(), tempFolder(), tempFolder()];
		for (const folder of [mine, project, other]) writeFileSync(join(folder, "a.png"), "picture");
		program.list.push(madeUpSession({ id: "there", folder: far(mine) }));
		// It would be found: only its name keeps it out. One that isn't there gets the same word, so nobody looked.
		for (const path of [far(join(other, "a.png")), far(join(other, "none.png")), far(join(mine, "a.png")), "\\\\made-up.invalid\\share\\a.png", "file://made-up.invalid/a.png"]) {
			for (const call of ["fileUrl", "openFile", "showFile"] as const) await expect(shell[call](path, null)).rejects.toThrow(`${path} is on another computer`);
		}
		// The page Sessions opens a session's folder, with no session open.
		program.list.push(madeUpSession({ id: "gone", folder: far(join(mine, "none")) }));
		await expect(shell.openFile(far(join(mine, "none")), null)).rejects.toThrow("There is no");
		const url = await shell.fileUrl(far(join(project, "a.png")));
		expect((await get(port, url, { Host: host })).text).toBe("picture");
		await shell.shows({ page: "chat", session: "there" });
		expect((await get(port, await shell.fileUrl(far(join(mine, "a.png"))), { Host: host })).text).toBe("picture");
		await expect(shell.openFile(far(join(mine, "none.png")), null)).rejects.toThrow("There is no file");
		await expect(shell.fileUrl(far(join(other, "a.png")))).rejects.toThrow("another computer");
	});
});

test("a folder is shown in the system's window for files, and nothing that is opened is started", () => {
	const opener = (path: string, isFolder: boolean) => (["win32", "darwin", "linux"] as const).map((on) => openerOf(path, isFolder, on).flat().join(" "));
	expect(opener("/work/shop", true)).toEqual(["rundll32.exe url.dll,FileProtocolHandler /work/shop", "open -R /work/shop", "xdg-open /work/shop"]);
	expect(opener("/work/x.app", true)[1]).toBe("open -R /work/x.app");
	expect(opener("/work/a.png", false)).toEqual(["rundll32.exe url.dll,FileProtocolHandler /work/a.png", "open /work/a.png", "xdg-open /work/a.png"]);
	expect(opener("/work/a.cmd", false)).toEqual(["notepad.exe /work/a.cmd", "open -t /work/a.cmd", "xdg-open /work/a.cmd"]);
	expect(() => openerOf("/work/a.desktop", false, "linux")).toThrow("This is a program");
	expect(showerOf("C:\\a b\\c, d.txt", "win32")).toEqual(["explorer.exe", ['/select,"C:\\a b\\c, d.txt"']]);
	expect(showerOf("/work/a.cmd", "darwin")).toEqual(["open", ["-R", "/work/a.cmd"]]);
	expect(showerOf("/work/a.cmd", "linux")).toEqual(["xdg-open", ["/work"]]);
});

/** What comes back for these bytes, until the server closes or says no more. */
const raw = (port: number, bytes: string) => new Promise<string>((done) => {
	let got = "";
	const tcp = dial(port, "127.0.0.1", () => tcp.write(bytes));
	tcp.on("data", (chunk) => (got += chunk));
	tcp.on("error", () => {});
	tcp.on("close", () => done(got));
	tcp.setTimeout(500, () => tcp.destroy());
});

test("nothing that anybody sends ends the program or gets past the door", async () => {
	const { host, port, key } = await begin();
	const thrown: unknown[] = [];
	const hear = (error: unknown) => void thrown.push(error);
	process.on("uncaughtException", hear).on("unhandledRejection", hear);
	try {
		const socketHead = "Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\n";
		const paths = ["//", "///", "//evil.example/channel", "http://[", `http://evil.example/?key=${key}`, "*", "/%", "/%zz?key=%", "/channel?tab=%ff&key=%", "/\\\\", "/file/%00", "/chat/..", "/open?once=%"];
		for (const path of paths) {
			for (const head of [`Host: ${host}\r\nOrigin: http://${host}\r\n`, "Host: evil.example\r\nOrigin: http://evil.example\r\n", "Host:\r\n"]) {
				for (const more of ["Connection: close\r\n", socketHead]) {
					const answer = await raw(port, `GET ${path} HTTP/1.1\r\n${head}${more}\r\n`);
					expect([path, head, /^HTTP\/1\.1 40[034] /.test(answer) || answer]).toEqual([path, head, true]);
				}
			}
		}
		for (const bytes of ["\r\n\r\n", "GET\r\n\r\n", "nonsense \0 \xff\r\n\r\n", `GET / HTTP/1.1\r\nHost: ${host}\r\nX: ${"x".repeat(200_000)}\r\n\r\n`, "CONNECT evil.example:443 HTTP/1.1\r\nHost: evil.example\r\n\r\n"]) {
			expect(await raw(port, bytes)).not.toContain(" 200 ");
		}
		expect((await get(port, `/?key=${key}`, { Host: host })).status).toBe(302);
		expect(thrown).toEqual([]);
	} finally {
		process.off("uncaughtException", hear).off("unhandledRejection", hear);
	}
});

describe("the socket", () => {
	const ask = (ask: number, more = "") => JSON.stringify({ ask, of: "shell", call: "keep", args: [more] });
	const answered = (client: Client, id: number) => client.until(() => client.frames.some(({ kind, content }) => kind === 1 && JSON.parse(content.toString()).answer === id));

	test("frames in every size, in parts, joined, byte by byte, and before the answer", async () => {
		const { host, port, key } = await begin();
		const { client } = await tab(host, port, key, frame(1, ask(1)));
		await answered(client, 1);
		for (const [id, size] of [[2, 60], [3, 200], [4, 70_000], [5, 9_000_000]]) client.tcp.write(frame(1, ask(id, "x".repeat(size))));
		await answered(client, 5);
		const text = Buffer.from(ask(6, "مرحبا"));
		// Cut in the middle of a letter, with a ping between the parts.
		client.tcp.write(Buffer.concat([frame(1, text.subarray(0, 50), { last: false }), frame(9, "are you there"), frame(0, text.subarray(50))]));
		await answered(client, 6);
		expect(client.frames.find(({ kind }) => kind === 10)?.content.toString()).toBe("are you there");
		for (const byte of frame(1, ask(7))) {
			client.tcp.write(Buffer.from([byte]));
			await new Promise((done) => setImmediate(done));
		}
		await answered(client, 7);
		client.tcp.write(frame(8, Buffer.from([3, 232])));
		await client.until(() => client.closed);
		expect(client.code).toBe(1000);
	});

	test("what is wrong ends it, with the reason's number", async () => {
		const { host, port, key } = await begin();
		const big = Buffer.concat([Buffer.from([0x81, 0xff]), Buffer.from("0000000040000000", "hex"), Buffer.alloc(4)]);
		const cases: [Buffer, number][] = [
			[frame(1, ask(1), { masked: false }), 1002], [frame(1, ask(1), { bits: 64 }), 1002], [frame(0, "x"), 1002], [frame(9, "x".repeat(126)), 1002],
			[Buffer.concat([frame(1, "x", { last: false }), frame(1, "y")]), 1002], [frame(3, ""), 1002], [frame(2, "x"), 1003], [big, 1009],
			[frame(1, Buffer.from([0xc3, 0x28])), 1007], [frame(1, "no JSON"), 1007], [frame(1, "null"), 1007],
		];
		await Promise.all(cases.map(async ([bytes, code]) => {
			const { client } = await tab(host, port, key);
			client.tcp.write(bytes);
			await client.until(() => client.closed);
			expect([bytes.subarray(0, 4).toString("hex"), client.code]).toEqual([bytes.subarray(0, 4).toString("hex"), code]);
		}));
	});
});
