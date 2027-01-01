import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { ModelInfo, Models, Server } from "../api";
import { madeUpClaude, madeUpCodex } from "../testing";
import { models } from ".";
import { patience } from "./accounts";

const folder = mkdtempSync(join(tmpdir(), "arbor-accounts-"));
const open: Models[] = [];
afterAll(async () => {
	for (const one of open) await one.close?.();
	await sleep(500); // Windows keeps a folder where a program runs.
	rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const BIRCH: ModelInfo = { id: "birch", name: "Birch", context: 200_000, maxOutput: 0, takes: [], tools: true, thinking: [], price: null };
const KINDS = [
	{ known: "claude-plan", make: madeUpClaude, page: "https://claude.ai/oauth/authorize?state=made-up-state", code: true, here: { email: "anna@example.com" }, out: ["auth", "logout"].join(" ") },
	{ known: "chatgpt-plan", make: madeUpCodex, page: "https://auth.openai.com/oauth/authorize?state=made-up-state", code: false, here: { account: { type: "chatgpt", planType: "plus", email: "anna@example.com" } }, out: "account/logout" },
] as const;
let count = 0;
function begin({ known, make, here }: (typeof KINDS)[number], login: object = { as: "ben@example.com" }) {
	const at = join(folder, String(++count));
	const own = join(at, "data", "accounts");
	const program = make(join(at, "program"), { ...here, login });
	const isClaude = known === "claude-plan";
	const api = models(() => (isClaude ? program.command : null), () => (isClaude ? null : program.command), own);
	open.push(api);
	return {
		...program, api, own, accounts: api.accounts!, signAs: (login: object) => program.become({ ...here, login }),
		homes: () => (existsSync(own) ? readdirSync(own).filter((name) => name !== ".gitignore") : []),
		did: () => program.heard().flatMap(({ args, line }) => line?.method ?? (args?.[0] === "auth" ? args.join(" ") : [])),
		async send(id: string, account?: string) {
			const server: Server = { provider: { id, name: id, known, values: {}, secrets: [], account }, secrets: {} };
			return (await api.send(server, { model: BIRCH, system: "", tools: [], messages: [{ role: "user", text: "Hello", files: [] }], thinking: "default",
				maxOutput: null, session: "s", folder }, new AbortController().signal, () => {})).text;
		},
	};
}
const why = (work: Promise<unknown>): Promise<string> => work.then(() => "It passed.", (error) => String(error.message));

for (const kind of KINDS) {
	const { known } = kind;
	test(`${known}: a sign-in of Arbor's own works beside the one of this computer, and goes alone`, async () => {
		const it = begin(kind);
		const signIn = async () => {
			const started = await it.accounts.start(known);
			expect(started).toEqual({ account: started.account, page: kind.page, code: kind.code });
			expect(started.account).toMatch(/^[0-9a-f]{24}$/);
			expect(it.api.take!(started.account, known)).toBe(false); // Not yet.
			await it.accounts.done(started.account);
			expect(it.api.take!(started.account, "another-plan")).toBe(false);
			expect(it.api.take!(started.account, known)).toBe(true);
			expect(it.api.take!(started.account, known)).toBe(false); // Once.
			return started.account;
		};
		const ben = await signIn();
		it.signAs({ as: "eve@example.com" });
		const eve = await signIn();
		const names = () => Promise.all([undefined, ben, eve].map(async (account) => (await it.accounts.of(known, account))?.name));
		expect(await names()).toEqual(["anna@example.com", "ben@example.com", "eve@example.com"]);
		// Each chat runs a program of its own in its own folder, and asking who is signed in to one ends none of another.
		const all = async () => [await it.send("one"), await it.send("two", ben), await it.send("three", eve)];
		const pids = (await all()).map((text) => Number(/ of (\d+)\.$/.exec(text)?.[1]));
		const variable = known === "claude-plan" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME";
		expect(pids.map((pid) => it.heard().find((one) => one.pid === pid && one.env)?.env[variable])).toEqual([process.env[variable], join(it.own, ben), join(it.own, eve)]);

		await it.api.forget!(ben, known);
		expect(it.homes()).toEqual([eve]);
		expect(it.did().filter((what) => what === kind.out)).toHaveLength(1);
		expect(await names()).toEqual(["anna@example.com", undefined, "eve@example.com"]);
		expect(await why(it.send("two", ben))).toContain('two: its account isn\'t signed in any more. Press "Use another account"');
	});

	test(`${known}: nothing is left of a sign-in that is refused, cancelled, never ends, or that Arbor ends before`, async () => {
		const it = begin(kind, { does: "refused" });
		const refused = await it.accounts.start(known);
		expect(await why(it.accounts.done(refused.account))).toBe("Nobody was signed in with a subscription. Try it again.");
		expect(it.api.take!(refused.account, known)).toBe(false);
		await it.accounts.cancel(refused.account);

		it.signAs({ does: "never" });
		const { account } = await it.accounts.start(known);
		const waits = why(it.accounts.done(account));
		expect(it.homes()).toEqual([account]);
		await it.accounts.cancel(account);
		expect([await waits, it.homes()]).toEqual(["The sign-in was cancelled.", []]);
		expect(await why(it.accounts.done(account))).toContain("is over");

		const before = patience.signIn;
		patience.signIn = 1_500;
		try {
			expect(await why(it.accounts.start(known).then(({ account }) => it.accounts.done(account)))).toContain("so Arbor stopped waiting");
		} finally {
			patience.signIn = before;
		}
		const last = await it.accounts.start(known);
		const over = why(it.accounts.done(last.account));
		// Signed in, but no provider was saved with it.
		it.signAs({ as: "ben@example.com" });
		await it.accounts.done((await it.accounts.start(known)).account);
		await it.api.close!();
		expect([await over, it.homes()]).toEqual(["The sign-in was cancelled.", []]);
		expect(it.did().filter((what) => what === kind.out)).toHaveLength(1);
	}, 60_000);

	test(`${known}: only a page of the maker's is given on, and no error has it`, async () => {
		for (const page of ["https://claude.ai.example/oauth", "http://claude.ai/oauth", "https://openai.com@shop.example/", "file:///a", "https://notopenai.com/"]) {
			const before = patience.page;
			patience.page = 1_000;
			try {
				const it = begin(kind, { does: "never", page });
				const given = await it.accounts.start(known).then(({ page }) => page, ({ message }) => message);
				if (known === "claude-plan") expect(given).toBe("");
				else expect(given).toBe("Codex gave a page for the sign-in that isn't OpenAI's, so Arbor didn't open it.");
				await it.api.close!();
			} finally {
				patience.page = before;
			}
		}
	}, 60_000);

	test(`${known}: a name that Arbor didn't make leads nowhere`, async () => {
		const it = begin(kind);
		const beside = join(it.own, "..", "beside");
		mkdirSync(beside, { recursive: true });
		writeFileSync(join(beside, "a.txt"), "a");
		for (const name of ["../beside", "..", ".", beside, "x", "0123456789abcdef0123456/"]) {
			await it.api.forget!(name, known);
			expect(await why(it.accounts.of(known, name))).toContain("Arbor doesn't know the account");
			expect(await why(it.send("one", name))).toContain("Arbor doesn't know the account");
			expect(it.api.take!(name, known)).toBe(false);
		}
		expect([existsSync(join(beside, "a.txt")), it.heard()]).toEqual([true, []]);
	});
}

/** Whether a program runs. */
const lives = (pid: number) => {
	try {
		return process.kill(pid, 0);
	} catch {
		return false;
	}
};
for (const kind of KINDS) test(`${kind.known}: a cancelled sign-in ends the program itself, and not the browser that it opened`, async () => {
	const browser = join(folder, "browser.mjs");
	writeFileSync(browser, "setInterval(() => {}, 1000);");
	const it = begin(kind, { does: "never", ...(kind === KINDS[0] && { browser }) });
	const { account } = await it.accounts.start(kind.known);
	const opened = it.heard().find((one) => one.browser)?.browser;
	try {
		await it.accounts.cancel(account);
		const own = new Set<number>(it.heard().map(({ pid }) => pid));
		for (const until = Date.now() + 10_000; [...own].some(lives) && Date.now() < until;) await sleep(50);
		expect([[...own].filter(lives), it.homes()]).toEqual([[], []]);
		if (kind === KINDS[0]) expect(lives(opened)).toBe(true);
	} finally {
		if (opened && lives(opened)) process.kill(opened);
	}
}, 30_000);

test("Claude Code: when the browser didn't open, the code that the page gives is typed in", async () => {
	const it = begin(KINDS[0], { as: "ben@example.com", does: "code" });
	const { account } = await it.accounts.start("claude-plan");
	await it.accounts.code(account, "two\nlines"); // It is one word, and goes nowhere else.
	await it.accounts.code(account, " good-code ");
	await it.accounts.done(account);
	expect((await it.accounts.of("claude-plan", account))?.name).toBe("ben@example.com");
});

test("without the program, or with one that is too old, nothing is begun and that is said", async () => {
	const own = join(folder, "none");
	for (const known of ["claude-plan", "chatgpt-plan"]) expect(await why(models(() => null, () => null, own).accounts!.start(known))).toContain("isn't on this computer");
	expect(existsSync(own) && readdirSync(own)).toEqual([".gitignore"]);
	for (const [kind, version] of [[KINDS[0], "2.1.99"], [KINDS[1], "0.179.0"]] as const) {
		const it = begin(kind);
		it.become({ version, login: {} });
		expect(await why(it.accounts.start(kind.known))).toContain("too old for Arbor");
		expect([it.homes(), it.did().some((what) => /login/.test(what))]).toEqual([[], false]);
	}
});
