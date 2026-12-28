import { afterEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { madeUpContext, madeUpHost, tempFolder } from "../testing";
import { openConnect } from "./index";

// Only then it lets go of a closed database.
afterEach(() => (globalThis as unknown as { Bun: { gc(now: boolean): void } }).Bun.gc(true));

test("the practice shop: only its task has it, the vault opens it, and its API wants the key that a visit gets", async () => {
	const data = tempFolder(), folder = join(data, "tasks", "website-to-connector");
	mkdirSync(folder, { recursive: true });
	const { source, vault } = openConnect({ data, files: join(import.meta.dirname, "files"), openLink: async () => {} });
	try {
		const host = madeUpHost({ data }), context = madeUpContext({ folder }, host);
		const toolIn = (folder: string) => source.tools({ ...context.session, folder }).find(({ name }) => name === "practice_shop");
		expect(toolIn(data)).toBeUndefined();
		const tool = toolIn(folder)!;
		expect((await tool.check({}, context)).needs).toEqual([]);
		const said = (await tool.run({}, context)).text, site = /http:\/\/127\.0\.0\.1:\d+/.exec(said)![0];
		expect((await tool.run({}, context)).text).toBe(said); // It is the same one.
		expect(said).toContain('"practice-shop/mira"');
		expect((await vault.list()).map(({ name, kind, open, ask }) => [name, kind, open, ask])).toEqual([["practice-shop/mira", "login", { site, user: "mira" }, false]]);
		const password = await vault.reveal("practice-shop/mira", "password");
		expect(said).not.toContain(password);

		const sign = (password: string) => fetch(`${site}/sign-in`, { method: "POST", redirect: "manual", body: new URLSearchParams({ user: "mira", password }) });
		expect((await sign("another")).headers.get("location")).toBe("/?wrong");
		expect(await (await fetch(site)).text()).toContain('type="password"');
		expect((await fetch(`${site}/session`)).status).toBe(401);
		const cookie = (await sign(password)).headers.get("set-cookie")!.split(";")[0];
		expect(await (await fetch(site, { headers: { cookie } })).text()).toContain("What is in stock");
		const { apiKey } = await (await fetch(`${site}/session`, { headers: { cookie } })).json() as { apiKey: string };

		const stock = async (query: string, key = apiKey) => (await fetch(`${site}/api/stock?${query}`, { headers: { "X-Shop-Key": key } })).json() as Promise<{ hats: { colour: string }[]; pages: number; total: number; error?: string }>;
		expect((await stock("", "another")).error).toContain("X-Shop-Key");
		expect(await stock("page=1")).toMatchObject({ pages: 4, total: 10 });
		const black = [...(await stock("colour=black")).hats, ...(await stock("colour=black&page=2")).hats];
		expect([black.length, black.every(({ colour }) => colour === "black"), (await stock("colour=black")).total]).toEqual([4, true, 4]);
	} finally {
		await source.stop?.();
	}
}, 30_000);
