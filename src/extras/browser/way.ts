/**
 * The only way out of a private page: a proxy of Arbor's own, for that page's context alone. All that the page asks for comes through it,
 * redirects, frames, workers and sockets too. It looks up each name itself and connects to just what it found, so that no name leads to
 * this computer or its network after all.
 */

import { createServer, request, type Server } from "node:http";
import { type AddressInfo, connect, type LookupFunction, type Socket, type TcpNetConnectOpts } from "node:net";
import { nearby } from "../../net";

type Found = { address: string; family: number }[];

export class Way {
	private server: Promise<Server> | null = null;

	/** Both are for tests: a made-up web is on this computer. */
	constructor(
		private readonly find = async (name: string): Promise<Found> => (await import("node:dns/promises")).lookup(name, { all: true }),
		private readonly to: (where: TcpNetConnectOpts) => Socket = connect,
	) {}

	/** The address that the browser is given. */
	async open(): Promise<string> {
		this.server ??= new Promise((done, fail) => {
			const server = createServer((ask, answer) => {
				const { "proxy-connection": _, ...headers } = ask.headers;
				const no = () => void (answer.headersSent ? answer.destroy() : answer.writeHead(502, { "content-type": "text/plain" }).end(NO));
				this.reach(ask.url ?? "").then((socket) => {
					const on = request(ask.url ?? "", { method: ask.method, headers: { ...headers, connection: "close" }, createConnection: () => socket }, (reply) => {
						answer.writeHead(reply.statusCode ?? 502, reply.rawHeaders);
						reply.pipe(answer);
					});
					ask.pipe(on.on("error", no));
					answer.on("close", () => socket.destroy());
				}).catch(no);
			});
			server.on("connect", (ask, socket: Socket, first: Buffer) => {
				socket.on("error", () => {});
				this.reach(`https://${ask.url}`).then((far) => {
					socket.write("HTTP/1.1 200 OK\r\n\r\n");
					far.write(first);
					far.pipe(socket).pipe(far);
					socket.on("close", () => far.destroy());
					far.on("close", () => socket.destroy());
				}).catch(() => socket.end("HTTP/1.1 502 No\r\n\r\n"));
			});
			server.on("error", fail).listen(0, "127.0.0.1", () => done(server));
		});
		return `http://127.0.0.1:${((await this.server).address() as AddressInfo).port}`;
	}

	/** A line to where an address of the internet leads; fails for all else. */
	private async reach(address: string): Promise<Socket> {
		const { protocol, hostname, port } = new URL(address);
		const host = hostname.replace(/^\[|\]$/g, "");
		const found = nearby(address) ? [] : await this.find(host);
		if (!found.length || found.some(({ address, family }) => nearby(`http://${family === 6 ? `[${address}]` : address}/`))) throw new Error(NO);
		const lookup: LookupFunction = (_name, { all }, done) => (all ? done(null, found) : done(null, found[0].address, found[0].family));
		return new Promise((done, fail) => {
			const socket = this.to({ host, port: Number(port) || (protocol === "https:" ? 443 : 80), lookup });
			socket.on("error", fail).once("connect", () => done(socket));
		});
	}

	async close(): Promise<void> {
		const server = await this.server?.catch(() => null);
		this.server = null;
		server?.closeAllConnections();
		server?.close();
	}
}

const NO = "This page wasn't opened: it can't be reached, or it is on this computer or in its network, where Secure opens nothing.";
