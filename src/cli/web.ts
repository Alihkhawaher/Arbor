/**
 * The page in a browser. Only this computer reaches it (127.0.0.1), and only with the random word that stands in its address:
 * whoever has the page can let Arbor run any command. A page of another site can't get at it: `Host` and `Origin` are looked at.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { extname, join } from "node:path";
import { noSpelling, type Place, serve, type Shell, type ToPage, type ToProgram, type Port } from "../api";
import { isStrange } from "../net";
import { GUIDE, NEWS } from "../program";
import type { Core } from "./follow";
import { Socket } from "./socket";
import { openFile, openLink, pick, showFile, wholeFile } from "./system";

/** What a page may load by `Shell.fileUrl`. */
const MEDIA: Record<string, string> = {
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".bmp": "image/bmp",
	".svg": "image/svg+xml", ".ico": "image/x-icon", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".opus": "audio/ogg",
	".flac": "audio/flac", ".m4a": "audio/mp4", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".pdf": "application/pdf",
};
const HOME: Place = { page: "chat", session: null };
/** An address that was given to the system's browser works once and for this long: other programs may see it on its way. */
const ONCE = 60_000;

const word = () => randomBytes(24).toString("base64url");

export interface Web {
	/** With the word: it works until the program ends. */
	address: string;
	/** Opens a new page of the browser at this place. */
	open(place: Place): Promise<void>;
	close(): Promise<void>;
}

export interface WebOptions {
	version: string; folder: string; port: number;
	/** The folder with `page.js`. */
	files: string;
	/** Opens an address; null: there is no browser on this computer. */
	browser?: ((url: string) => Promise<void>) | null;
}

export async function startWeb(program: Core, { version, folder, port, files, browser = openLink }: WebOptions): Promise<Web> {
	const key = word();
	const keyBytes = Buffer.from(key);
	/** What each tab of the browser shows and wanted kept, for when it is loaded again. */
	const tabs = new Map<string, { place: Place; kept: unknown }>();
	const once = new Map<string, { place: Place; until: number }>();
	const media = new Map<string, string>();
	const byPath = new Map<string, string>();
	const chats = new Map<string, { name: string; text: string }>();
	const sockets = new Set<Socket>();
	let hosts: string[] = [];

	const newTab = (place: Place) => {
		const tab = randomBytes(6).toString("hex");
		tabs.set(tab, { place, kept: null });
		return `/?key=${key}&tab=${tab}`;
	};
	/** Null: no path of this server. As such a text comes from anybody, it must not be able to break anything: `//` is no address. */
	const targetOf = ({ url = "" }: IncomingMessage) => {
		const target = `http://${hosts[0]}${url}`;
		return url.startsWith("/") && URL.canParse(target) ? new URL(target) : null;
	};
	const knows = (url: URL) => {
		const given = Buffer.from(url.searchParams.get("key") ?? "");
		return given.length === keyBytes.length && timingSafeEqual(given, keyBytes);
	};

	const open = async (place: Place) => {
		if (!browser) throw new Error("Arbor was started without a browser: open its address in another tab.");
		const now = Date.now();
		for (const [old, { until }] of once) if (until < now) once.delete(old);
		const pass = word();
		once.set(pass, { place, until: now + ONCE });
		await browser(`http://${hosts[0]}/open?once=${pass}`);
	};

	const shellFor = (tab: string): Shell => {
		const own = tabs.get(tab)!;
		/** Before anything looks at the file. A browser has no box to ask in, so a click is refused too, with the whole path. */
		const stay = async (path: string) => {
			const { place } = own;
			const session = place.page === "chat" || place.page === "stats" ? place.session : null;
			if (await isStrange(path, program, session, [folder])) throw new Error(`${path} is on another computer: Arbor opens only what is in your own folders there.`);
		};
		return {
			...noSpelling,
			begin: async () => ({ where: "browser", version, place: own.place, kept: own.kept, folders: [folder] }),
			shows: async (place) => void (own.place = place),
			keep: async (state) => void (own.kept = state),
			openPlace: open,
			openFile: async (path) => {
				await stay(path);
				await openFile(path);
			},
			showFile: async (path) => {
				await stay(path);
				await showFile(path);
			},
			openChange: () => Promise.reject(new Error("There is no editor beside a browser: the change is shown in the page.")),
			openLink,
			pickFolder: async () => (await pick(true))[0] ?? null,
			pickFiles: () => pick(false),
			brought: async () => null,
			async fileUrl(path) {
				if (!MEDIA[extname(path).toLowerCase()]) throw new Error("The page shows only pictures, sound, video and PDF.");
				await stay(path);
				await wholeFile(path);
				const id = byPath.get(path) ?? word();
				byPath.set(path, id);
				media.set(id, path);
				return `/file/${id}`;
			},
			news: async () => NEWS, guide: async () => GUIDE,
			async saveChat(session, as) {
				const id = word();
				// Made now, so that the page hears what goes wrong with it.
				chats.set(id, await program.backend.chatFile(session, as));
				setTimeout(() => chats.delete(id), ONCE).unref();
				return `/chat/${id}`;
			},
		};
	};

	async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
		const say = (status: number, text: string, headers: Record<string, string> = {}) => {
			response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", ...headers }).end(request.method === "HEAD" ? undefined : text);
		};
		response.setHeader("Cache-Control", "no-store");
		response.setHeader("X-Content-Type-Options", "nosniff");
		response.setHeader("Referrer-Policy", "no-referrer");
		response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
		response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
		const { host = "" } = request.headers;
		// Another name that leads here is some site's try to be taken for this one.
		if (!hosts.includes(host)) return say(403, "This is not an address of Arbor.");
		if (request.method !== "GET" && request.method !== "HEAD") return say(405, "Arbor's page only reads.");
		const url = targetOf(request);
		if (!url) return say(400, "This is no address.");
		if (url.pathname === "/open") {
			const pass = url.searchParams.get("once") ?? "";
			const known = once.get(pass);
			once.delete(pass);
			if (!known || known.until < Date.now()) return say(403, "This address worked once. Arbor's terminal shows the one that goes on working.");
			return say(302, "", { Location: newTab(known.place) });
		}
		if (url.pathname === "/page.js" || url.pathname === "/page.css") {
			const css = url.pathname === "/page.css";
			// The page may do without a stylesheet of its own, but not without its program.
			const text = await readFile(join(files, url.pathname), "utf8").catch(() => (css ? "" : null));
			if (text === null) return say(404, "Arbor's page is missing beside its program: install it anew.");
			return say(200, text, { "Content-Type": `text/${css ? "css" : "javascript"}; charset=utf-8` });
		}
		if (url.pathname.startsWith("/chat/")) {
			const chat = chats.get(url.pathname.slice(6));
			if (!chat) return say(404, "This address worked for a minute: save the chat again.");
			const name = encodeURIComponent(chat.name).replace(/['()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`);
			return say(200, chat.text, { "Content-Type": `text/${extname(chat.name) === ".txt" ? "plain" : extname(chat.name) === ".md" ? "markdown" : "html"}; charset=utf-8`, "Content-Security-Policy": "sandbox", "Content-Disposition": `attachment; filename*=UTF-8''${name}` });
		}
		if (url.pathname.startsWith("/file/")) return sendFile(request, response, media.get(url.pathname.slice(6)), say);
		if (url.pathname !== "/") return say(404, "There is nothing here.");
		if (!knows(url)) return say(403, "This address doesn't work (any more). Arbor's terminal shows the one that does.");
		if (!tabs.has(url.searchParams.get("tab") ?? "")) return say(302, "", { Location: newTab(HOME) });
		say(200, PAGE, {
			"Content-Type": "text/html; charset=utf-8",
			"Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; " +
				`frame-src 'self'; connect-src ws://${host}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
		});
	}

	/** An error that nobody catches would end the program, and with it all that works. */
	const server = createServer((request, response) => {
		response.on("error", () => response.destroy());
		answer(request, response).catch(() => (response.headersSent ? response.destroy() : response.writeHead(500).end()));
	});
	const refuse = (stream: Duplex, status: string) => void stream.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
	server.on("upgrade", (request, stream, head) => {
		stream.on("error", () => stream.destroy());
		try {
			talk(request, stream, head);
		} catch {
			refuse(stream, "400 Bad Request");
		}
	});
	function talk(request: IncomingMessage, stream: Duplex, head: Buffer): void {
		const { host = "", origin } = request.headers;
		if (!hosts.includes(host) || origin !== `http://${host}`) return refuse(stream, "403 Forbidden");
		const url = targetOf(request);
		if (url?.pathname !== "/channel" || !knows(url) || !tabs.has(url.searchParams.get("tab") ?? "")) return refuse(stream, "403 Forbidden");
		const socket = Socket.accept(request, stream, head);
		if (!socket) return;
		sockets.add(socket);
		const port: Port<ToPage, ToProgram> = { send: (message) => socket.send(JSON.stringify(message)), receive() {} };
		const leave = serve({ ...program, shell: shellFor(url.searchParams.get("tab")!) }, port);
		socket.text = (text) => {
			let message: ToProgram;
			try {
				message = JSON.parse(text);
				if (typeof message?.ask !== "number" || !Array.isArray(message.args)) throw new Error();
			} catch {
				return socket.close(1007);
			}
			port.receive(message);
		};
		socket.gone = () => {
			sockets.delete(socket);
			leave();
		};
	}
	await new Promise<void>((done, fail) => {
		server.once("error", (error: NodeJS.ErrnoException) => fail(error.code === "EADDRINUSE" ? new Error(`Another program has the port ${port}.`) : error));
		server.listen(port, "127.0.0.1", done);
	});
	// Such as too many connections at once.
	server.on("error", () => {});
	const at = (server.address() as AddressInfo).port;
	hosts = [`127.0.0.1:${at}`, `localhost:${at}`];
	return {
		address: `http://${hosts[0]}/?key=${key}`,
		open,
		close: () => new Promise((done) => {
			for (const socket of sockets) socket.close(1001);
			server.close(() => done());
			setTimeout(() => server.closeAllConnections(), 200);
		}),
	};
}

/** Arbor's logo for a tab: `docs/pictures/logo-small.svg`. */
const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="4 4 120 120"><linearGradient id="a" x2="1" y2="1"><stop stop-color="#1f8a5b"/><stop offset="1" stop-color="#0e4d6b"/></linearGradient>
<rect x="4" y="4" width="120" height="120" rx="26" fill="url(#a)"/><g transform="translate(16 16) scale(4)" fill="#fff" stroke="#fff" stroke-width="1.5"><circle cx="12" cy="12" r="8.6" fill="none"/>
<circle cx="14.94" cy="3.92" r="2.4"/><circle cx="20.59" cy="11.7" r="1"/><circle cx="16.3" cy="19.45" r="1.8"/><circle cx="6.25" cy="18.39" r="1"/><circle cx="4.03" cy="8.78" r="1.9"/>
<circle cx="12" cy="12" r="3.3" fill="#ffc857"/></g></svg>`;

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Arbor</title>
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(LOGO)}">
<link rel="stylesheet" href="/page.css">
<script src="/page.js" defer></script>
</head>
<body></body>
</html>
`;

/** A file for the page, whole or the part it asks for: a video is played and wound by parts. */
async function sendFile(request: IncomingMessage, response: ServerResponse, path: string | undefined, say: (status: number, text: string) => void): Promise<void> {
	const found = path ? await stat(path).catch(() => null) : null;
	if (!path || !found?.isFile()) return say(404, "This file is not there.");
	const { size } = found;
	const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "");
	let from = 0;
	let to = size - 1;
	if (range && (range[1] || range[2])) {
		from = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
		if (range[1] && range[2]) to = Math.min(to, Number(range[2]));
		if (from > to) return void response.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
		response.setHeader("Content-Range", `bytes ${from}-${to}/${size}`);
	}
	response.writeHead(response.hasHeader("Content-Range") ? 206 : 200, {
		"Content-Type": MEDIA[extname(path).toLowerCase()], "Content-Length": to - from + 1, "Accept-Ranges": "bytes",
		// A drawing may hold a script: opened on its own it must not have Arbor's rights.
		...(/\.svg$/i.test(path) ? { "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" } : {}),
	});
	if (request.method === "HEAD" || size === 0) return void response.end();
	const file = createReadStream(path, { start: from, end: to });
	file.on("error", () => response.destroy());
	response.on("close", () => file.destroy());
	file.pipe(response);
}
