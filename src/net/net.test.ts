import { afterAll, expect, test } from "bun:test";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { type AddressInfo, createServer as createSocketServer } from "node:net";
import { gzipSync } from "node:zlib";
import { type Ask, eventsOf, linesOf, NetError, nearby, request, webAddress } from ".";

type Answer = (got: IncomingMessage & { body: string }, reply: ServerResponse) => void;
const pages: Record<string, Answer> = {};
const server = createServer(async (got, reply) => {
	let body = "";
	for await (const part of got) body += part;
	pages[(got.url ?? "").split("?")[0]](Object.assign(got, { body }), reply);
});
await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
const port = (server.address() as AddressInfo).port;
const at = `http://127.0.0.1:${port}`;
afterAll(() => {
	server.closeAllConnections();
	server.close();
});

const failure = async (work: Promise<unknown>): Promise<NetError> => {
	const error = await work.then(() => null, (error) => error);
	expect(error).toBeInstanceOf(NetError);
	return error;
};
const drain = async (address: string, ask: Ask = {}) => (await request(address, ask)).text();
const pieces = async function* (...parts: Uint8Array[]) {
	yield* parts;
};
const gather = async <T>(from: AsyncIterable<T>) => {
	const all: T[] = [];
	for await (const one of from) all.push(one);
	return all;
};

test("events are the same wherever their bytes are cut", async () => {
	const text = "\ufeff: hello\nevent: a\nid: 7\ndata: é\u200d😀 سلام\ndata:two\r\n\r\ndata\n\nevent: none\n\ndata: x\r\rdata: last";
	const bytes = new TextEncoder().encode(text);
	const want = [["a", "é\u200d😀 سلام\ntwo"], ["", ""], ["", "x"], ["", "last"]].map(([event, data]) => ({ event, data, id: "7" }));
	expect(await gather(eventsOf(pieces(bytes)))).toEqual(want);
	expect(await gather(eventsOf(pieces(...[...bytes].map((byte) => Uint8Array.of(byte)))))).toEqual(want);
	for (let cut = 0; cut <= bytes.length; cut++) {
		expect(await gather(eventsOf(pieces(bytes.slice(0, cut), bytes.slice(cut)))), `cut at ${cut}`).toEqual(want);
	}
});

test("lines are the same wherever their bytes are cut", async () => {
	const bytes = new TextEncoder().encode('{"a":"é😀"}\r\n\n{"b":2}\n{"c":3}');
	for (let cut = 0; cut <= bytes.length; cut++) {
		const lines = await gather(linesOf(pieces(bytes.slice(0, cut), bytes.slice(cut))));
		expect(lines, `cut at ${cut}`).toEqual(['{"a":"é😀"}', '{"b":2}', '{"c":3}']);
	}
});

test("an event is given at its last byte, before anything follows", async () => {
	const encode = (text: string) => new TextEncoder().encode(text);
	let asked = 0;
	const slow = async function* () {
		for (const part of ["data: x\r\n\r", "\ndata: y\n", "\n"]) {
			asked++;
			yield encode(part);
		}
	};
	const events = eventsOf(slow());
	expect((await events.next()).value.data).toBe("x");
	expect(asked).toBe(1);
	expect((await events.next()).value.data).toBe("y");
	expect(asked).toBe(3);
});

test("a line that never ends is no reason to fill the memory", async () => {
	const part = new Uint8Array(1_000_000).fill(120);
	const endless = async function* () {
		for (;;) yield part;
	};
	expect((await failure(gather(linesOf(endless())))).kind).toBe("broken");
	const lines = new TextEncoder().encode(`data: ${"x".repeat(1_000_000)}\n`);
	const more = async function* () {
		for (;;) yield lines;
	};
	expect((await failure(gather(eventsOf(more())))).kind).toBe("broken");
});

test("a request brings its method, headers and body, and the reply its own", async () => {
	pages["/echo"] = (got, reply) => {
		reply.setHeader("X-Made-Up", "yes");
		reply.end(JSON.stringify([got.method, got.headers["x-key"], got.headers["content-length"], got.body]));
	};
	const reply = await request(`${at}/echo`, { headers: { "X-Key": "k" }, body: "é" });
	expect([reply.status, reply.headers["x-made-up"], reply.url]).toEqual([200, "yes", `${at}/echo`]);
	expect(JSON.parse(await reply.text())).toEqual(["POST", "k", "2", "é"]);
	expect(JSON.parse(await drain(`${at}/echo`))[0]).toBe("GET");
});

test("an answer that came packed is unpacked, a long one is refused", async () => {
	pages["/packed"] = (_, reply) => reply.setHeader("content-encoding", "gzip").end(gzipSync("made-up text"));
	expect(await drain(`${at}/packed`)).toBe("made-up text");
	pages["/long"] = (_, reply) => reply.end("x".repeat(5000));
	const long = await failure(request(`${at}/long`).then((reply) => reply.text(4999)));
	expect(long.message).toContain("longer than 4999");
	expect(await request(`${at}/long`).then((reply) => reply.text(5000))).toHaveLength(5000);
});

test("a refusal has the status, the headers and what was said, without the key", async () => {
	pages["/no"] = (got, reply) => {
		reply.writeHead(429, { "retry-after": "7" }).end(`slow down, ${got.headers.authorization} aka made-up-key-1234`);
	};
	const error = await failure(request(`${at}/no?key=made-up`, { headers: { authorization: "Bearer made-up-key-1234" } }));
	expect([error.kind, error.status, error.headers["retry-after"], error.body]).toEqual(["refused", 429, "7", "slow down, … aka …"]);
	expect(error.message).toBe(`127.0.0.1:${port} refused the request (429).`);
	pages["/endless"] = (_, reply) => {
		reply.writeHead(500);
		const more = setInterval(() => reply.write("x".repeat(30_000)), 1);
		reply.on("close", () => clearInterval(more));
	};
	expect((await failure(request(`${at}/endless`))).body).toHaveLength(64_000);
});

test("redirects are followed, and a key stays with its server", async () => {
	const other = createServer((got, reply) => reply.end(JSON.stringify([got.method, got.headers["x-key"], got.headers.accept])));
	await new Promise<void>((ready) => other.listen(0, "127.0.0.1", ready));
	pages["/there"] = (_, reply) => reply.writeHead(307, { location: "/echo" }).end("moved");
	pages["/form"] = (_, reply) => reply.writeHead(302, { location: "echo" }).end();
	pages["/away"] = (_, reply) => reply.writeHead(302, { location: `http://127.0.0.1:${(other.address() as AddressInfo).port}/` }).end();
	pages["/round"] = (_, reply) => reply.writeHead(302, { location: "/round" }).end();
	const ask = { headers: { "x-key": "made-up", accept: "text/plain" }, body: "b" };
	expect(JSON.parse(await drain(`${at}/there`, ask))).toEqual(["POST", "made-up", "1", "b"]);
	expect(JSON.parse(await drain(`${at}/form`, ask)).slice(0, 2)).toEqual(["GET", "made-up"]);
	expect(JSON.parse(await drain(`${at}/away`, ask))).toEqual(["GET", null, "text/plain"]);
	expect((await failure(request(`${at}/round`))).kind).toBe("address");
	expect((await request(`${at}/there`, { ...ask, redirects: false })).status).toBe(307);
	other.closeAllConnections();
	other.close();
});

test("a server that isn't there, and one that never answers", async () => {
	const gone = createSocketServer();
	await new Promise<void>((ready) => gone.listen(0, "127.0.0.1", ready));
	const { port: free } = gone.address() as AddressInfo;
	await new Promise((closed) => gone.close(closed));
	const error = await failure(request(`http://127.0.0.1:${free}/secret-path?key=1`));
	expect(error.kind).toBe("unreached");
	expect(error.message).toContain(`Nothing answers at 127.0.0.1:${free}`);
	expect(error.message).not.toContain("secret");

	pages["/silent"] = () => {};
	const silent = await failure(request(`${at}/silent`, { silence: 60 }));
	expect([silent.kind, silent.message.includes("said nothing")]).toEqual(["broken", true]);
});

test("an answer that goes silent, breaks off, or is stopped", async () => {
	pages["/begins"] = (_, reply) => void reply.write("data: 1\n\n");
	const silent = await failure(drain(`${at}/begins`, { silence: 60 }));
	expect([silent.kind, silent.message.includes("said nothing")]).toEqual(["broken", true]);

	const breaks = createSocketServer((socket) => {
		socket.on("error", () => {});
		socket.write("HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n9\r\ndata: 1\n\n\r\n");
		setTimeout(() => socket.destroy(), 30);
	});
	await new Promise<void>((ready) => breaks.listen(0, "127.0.0.1", ready));
	const reply = await request(`http://127.0.0.1:${(breaks.address() as AddressInfo).port}/`);
	breaks.close();
	const seen: string[] = [];
	const broken = await failure((async () => {
		for await (const { data } of eventsOf(reply.bytes)) seen.push(data);
	})());
	expect([seen, broken.kind]).toEqual([["1"], "broken"]);

	for (const page of ["/silent", "/begins"]) {
		const stop = new AbortController();
		setTimeout(() => stop.abort(), 30);
		const begun = Date.now();
		expect((await failure(drain(`${at}${page}`, { signal: stop.signal }))).kind).toBe("stopped");
		expect(Date.now() - begun).toBeLessThan(500);
	}
	expect((await failure(request(`${at}/echo`, { signal: AbortSignal.abort() }))).kind).toBe("stopped");
});

test("who stops reading closes the connection, or keeps it when the end was near", async () => {
	let closed = false;
	pages["/goes-on"] = (_, reply) => {
		reply.on("close", () => (closed = true));
		reply.write("data: 1\n\n");
	};
	for await (const _ of eventsOf((await request(`${at}/goes-on`)).bytes)) break;
	await new Promise((done) => setTimeout(done, 200));
	expect(closed).toBe(true);

	const ports = new Set<number | undefined>();
	pages["/ends"] = (got, reply) => {
		ports.add(got.socket.remotePort);
		reply.write("data: 1\n\n");
		setTimeout(() => reply.end(), 5);
	};
	for (let turn = 0; turn < 3; turn++) {
		for await (const _ of eventsOf((await request(`${at}/ends`)).bytes)) break;
		await new Promise((done) => setTimeout(done, 30));
	}
	expect(ports.size).toBe(1);
});

test("whatever a server names its answer, it is read or refused, and nothing else ends", async () => {
	const says = async (text: string) => {
		const server = createSocketServer((socket) => {
			socket.on("error", () => {});
			socket.once("data", () => socket.end(text));
		});
		await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
		const work = drain(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
		const late = new Promise<string>((done) => setTimeout(done, 2000, "never settled"));
		return Promise.race([work, late]).finally(() => server.close());
	};
	for (const word of ["constructor", "__proto__", "toString", "zstd"]) {
		expect(await says(`HTTP/1.1 200 OK\r\nContent-Encoding: ${word}\r\nContent-Length: 2\r\n\r\nhi`), word).toBe("hi");
	}
	expect((await failure(says("HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\nhello"))).kind).toBe("broken");
});

test("connecting may take as long as was said, not twice that", async () => {
	// It takes the connection and never begins with https.
	const server = createSocketServer((socket) => socket.on("error", () => {}));
	await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
	const begun = performance.now();
	const error = await failure(request(`https://127.0.0.1:${(server.address() as AddressInfo).port}/`, { connect: 400 }));
	expect(error.kind).toBe("unreached");
	expect(performance.now() - begun).toBeLessThan(750);
	server.close();
});

test("https for a server that speaks plain http is said so, and isn't tried again", async () => {
	pages["/plain"] = (_, reply) => reply.end("hi");
	const error = await failure(request(`https://127.0.0.1:${port}/plain`));
	expect(error.message).toContain("speak plain http");
	expect(error.kind).toBe("address");
});

test("with its addresses given, nobody is asked for the name, and no other connection is used", async () => {
	const hosts: (string | undefined)[] = [];
	const ports = new Set<number | undefined>();
	pages["/given"] = (got, reply) => {
		hosts.push(got.headers.host);
		ports.add(got.socket.remotePort);
		reply.end("here");
	};
	const own = { address: "127.0.0.1", family: 4 };
	const given = (name: string, ...at: NonNullable<Ask["at"]>) => drain(`http://${name}:${port}/given`, { at, redirects: false, connect: 2000 });
	expect(await given("made-up.example", own)).toBe("here");
	// Any of them will do, also when one of another family comes first.
	expect(await given("made-up.example", { address: "::1", family: 6 }, own)).toBe("here");
	// A connection to the same name is kept from before: these don't use it, nor is theirs kept.
	expect(await drain(`http://localhost:${port}/given`)).toBe("here");
	expect(await given("localhost", own)).toBe("here");
	expect(await given("localhost", own)).toBe("here");
	expect(hosts).toEqual([...Array(2).fill(`made-up.example:${port}`), ...Array(3).fill(`localhost:${port}`)]);
	expect(ports.size).toBe(5);
	// The name leads to this server, and nobody is at the address that was given.
	const elsewhere = { at: [{ address: "127.0.0.2", family: 4 }], redirects: false };
	expect((await failure(drain(`http://localhost:${port}/given`, elsewhere))).kind).toBe("unreached");
	for (const ask of [{ at: [own] }, { at: [], redirects: false }]) {
		expect(await request(`${at}/given`, ask).catch(({ message }) => message)).toContain("redirects: false");
	}

	// With https the server is asked for the name, too, and has to prove it.
	let hello = "";
	const secure = createSocketServer((socket) => socket.on("error", () => {}).once("data", (data) => {
		hello = data.toString("latin1");
		socket.destroy();
	}));
	await new Promise<void>((ready) => secure.listen(0, "127.0.0.1", ready));
	await failure(drain(`https://made-up.example:${(secure.address() as AddressInfo).port}/`, { at: [own], redirects: false }));
	expect(hello).toContain("made-up.example");
	secure.close();
});

test("only a web address will do", async () => {
	for (const bad of ["", "made-up", "ftp://a.b", "file:///etc/passwd", "http://", "http://u:p@a.b/"]) {
		const error = await failure(request(bad));
		expect(error.kind, bad).toBe("address");
		expect(error.message).not.toContain("u:p");
	}
});

test("one's own network is told from everything that only looks like it", () => {
	for (const own of [
		"http://localhost:8080/v1", "http://box", "http://box.local", "http://nas.LAN:80", "http://[::1]:9", "http://127.0.0.1:1/v1",
		"http://10.1.2.3/x", "http://192.168.1.9", "http://100.100.1.1", "http://[fd00::1]:8080", "http://[fe80::1]", "http://[::ffff:127.0.0.1]",
		"http://0x7f000001", "http://a:b@localhost", "http://127.0.0.1\\@made-up.example",
	]) expect(nearby(own), own).toBe(true);
	for (const other of [
		"", "http://", "box", "http://localhost:x@made-up.example/", "http://localhost.made-up.example", "http://172.32.0.1", "http://16843009/",
		"http://0x01010101", "http://[2001:db8::1]", "http://8.8.8.8", "http://100.1.1.1", "http://10.0.0.1.example.com", "http://[::ffff:8.8.8.8]",
	]) expect(nearby(other), other).toBe(false);
});

test("an address is read as people type it, and nothing but the web counts as one", () => {
	const read = (typed: string) => webAddress(typed)?.href ?? null;
	for (const [typed, whole] of [
		["localhost:1234", "http://localhost:1234/"], [" 192.168.1.5:1234/v1 ", "http://192.168.1.5:1234/v1"],
		["one.example:8443/v1", "https://one.example:8443/v1"], ["One.Example/V1", "https://one.example/V1"],
		["HTTP://one.example", "http://one.example/"], ["[::1]:8080", "http://[::1]:8080/"],
		["", null], ["file:///etc", null], ["odd://one.example", null], ["one example", null],
	] as const) expect(read(typed), typed).toBe(whole);
});
