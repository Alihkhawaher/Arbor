/**
 * The practice shop of the task "Turn a website into a connector": a small made-up site on this computer with a sign-in, and an API behind its
 * page. So the first connector needs no account anywhere. Its password and its key are other ones each time it opens.
 */

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { SessionInfo, Tool } from "../api";
import type { VaultStore } from "./vault/store";

/** The task's folder in Arbor's `tasks`: only a session there has the tool. */
const TASK = "website-to-connector";
const PORT = 47_615; // Where it is free, so that a connector of an earlier time finds the shop again.
const ENTRY = "practice-shop/mira";
const USER = "mira";
const ON_A_PAGE = 3;

const STOCK = ([
	["Sun hat", "red", 14, "A1"], ["Sun hat", "green", 2, "A1"], ["Wool cap", "black", 31, "A3"], ["Wool cap", "red", 0, "A3"],
	["Top hat", "black", 5, "B2"], ["Beret", "red", 18, "B4"], ["Beret", "green", 7, "B4"], ["Rain hat", "green", 11, "C1"],
	["Rain hat", "black", 3, "C1"], ["Bowler", "black", 9, "C2"],
] as const).map(([hat, colour, pieces, shelf]) => ({ hat, colour, pieces, shelf }));

export class PracticeShop {
	private open: Promise<string> | null = null;
	private server: Server | null = null;

	constructor(private readonly data: string, private readonly files: string, private readonly vault: VaultStore) {}

	tools({ folder }: SessionInfo): Tool[] {
		if (folder !== join(this.data, "tasks", TASK)) return [];
		return [{
			name: "practice_shop", kind: "question", beyond: "the vault",
			about: "Opens the practice shop of this task, a made-up site on this computer, and puts its sign-in into the user's vault. Gives its address and the name of that sign-in. It stays open until Arbor closes.",
			schema: { type: "object", properties: {}, additionalProperties: false },
			check: () => ({ title: "Open the practice shop", inPlan: "In Plan mode the shop stays closed: it writes into the vault.", needs: [] }),
			run: async () => {
				this.open ??= this.begin().catch((error) => { this.open = null; throw error; });
				return { ok: true, text: `The practice shop is open at ${await this.open}. Its sign-in is in the vault as "${ENTRY}".` };
			},
		}];
	}

	stop(): void {
		this.server?.close();
		this.server?.closeAllConnections();
		this.server = null;
	}

	private async begin(): Promise<string> {
		const [password, key, visit] = [randomBytes(9), randomBytes(18), randomBytes(18)].map((bytes) => bytes.toString("base64url"));
		const page = (name: string) => readFileSync(join(this.files, "practice", `${name}.html`));
		const server = createServer((ask, answer) => void this.answer(ask, answer, { password, key, visit, page }).catch(() => answer.destroy()));
		const listen = (port: number) => new Promise<void>((done, fail) => void server.once("error", fail).listen(port, "127.0.0.1", done));
		await listen(PORT).catch(() => listen(0));
		this.server = server;
		const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		const entry = { kind: "login" as const, label: "Practice shop", fields: { site: address, user: USER, password }, ask: false };
		const isThere = (await this.vault.list()).some(({ name }) => name === ENTRY);
		await this.vault.keep(ENTRY, "the practice shop", isThere ? () => entry : entry);
		return address;
	}

	private async answer(ask: IncomingMessage, answer: ServerResponse, shop: { password: string; key: string; visit: string; page(name: string): Buffer }): Promise<void> {
		const { pathname, searchParams } = new URL(ask.url ?? "/", "http://shop");
		const isIn = (ask.headers.cookie ?? "").split("; ").includes(`visit=${shop.visit}`);
		const give = (status: number, body: Buffer | object, headers = {}) => void (body instanceof Buffer
			? answer.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...headers }).end(body)
			: answer.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(body)));
		const go = (to: string, headers = {}) => void answer.writeHead(303, { Location: to, ...headers }).end();
		if (pathname === "/sign-in" && ask.method === "POST") {
			let body = "";
			for await (const piece of ask) if ((body += piece).length > 4_000) return void answer.destroy();
			const form = new URLSearchParams(body);
			const isRight = form.get("user") === USER && form.get("password") === shop.password;
			return isRight ? go("/", { "Set-Cookie": `visit=${shop.visit}; HttpOnly; SameSite=Strict; Path=/` }) : go("/?wrong");
		}
		if (ask.method !== "GET") return give(405, { error: "This shop is only to be read." });
		if (pathname === "/") return give(200, shop.page(isIn ? "stock" : "sign-in"));
		if (pathname === "/session") return isIn ? give(200, { user: USER, apiKey: shop.key }) : give(401, { error: "Sign in first." });
		if (pathname !== "/api/stock") return give(404, { error: "There is nothing here." });
		if (ask.headers["x-shop-key"] !== shop.key) return give(401, { error: "The header X-Shop-Key is missing or has another key." });
		const colour = searchParams.get("colour") ?? "", page = Math.max(1, Math.floor(Number(searchParams.get("page"))) || 1);
		const hats = STOCK.filter((one) => !colour || one.colour === colour);
		return give(200, { hats: hats.slice((page - 1) * ON_A_PAGE, page * ON_A_PAGE), page, pages: Math.ceil(hats.length / ON_A_PAGE), total: hats.length });
	}
}
