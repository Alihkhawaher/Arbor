import { afterEach, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fits, isOutside } from "../api";
import { madeUpContext, madeUpHost, tempFolder } from "../testing";
import { openConnect } from "./index";
import { SERVICES } from "./mcp/search";

delete (SERVICES as Partial<typeof SERVICES>).firecrawl; // It is real, and a new Arbor asks it for its tools.

// Only then it lets go of a closed database.
afterEach(() => (globalThis as unknown as { Bun: { gc(now: boolean): void } }).Bun.gc(true));

const files = join(import.meta.dirname, "files");
const run = (program: string, args: string[]) =>
	new Promise<string>(
		(done, fail) => void execFile(
			program, args, { cwd: import.meta.dirname }, (error, out, errors) => (error ? fail(new Error(errors)) : done(out)),
		)
	);

test("the parts together: their settings, their tools, and an end", async () => {
	const data = tempFolder();
	const { source, secrets, vault, mcp, connectors } = openConnect({ data, files, openLink: async () => {} });
	const settings = source.settings ?? [];
	expect(settings.every((setting) => fits(setting, setting.default) && setting.help.length > 20)).toBe(true);
	expect(new Set(settings.map(({ key }) => key)).size).toBe(settings.length);
	const host = madeUpHost({ data, settings: Object.fromEntries(settings.map((setting) => [setting.key, setting.default])) });
	host.providers = () => [];
	writeFileSync(join(data, "one"), "");
	// Nobody asks a real server for its tools here.
	await mcp.save("exa", { url: "http://127.0.0.1:9/mcp", disabled: true }, "exa").catch(() => {});
	source.start?.(host);
	const context = madeUpContext({}, host);
	source.changed?.("providers");
	await source.ready?.(context.session);
	const tools = source.tools(context.session);
	expect(tools.map(({ name }) => name).slice(0, 8)).toEqual([
		"connectors_find", "connectors_guide", "connectors_read", "connectors_act", "connectors_test", "vault_list", "vault_ask",
		"read_media",
	]);
	expect(tools.filter(({ beyond }) => beyond).map(({ name }) => name)).toEqual(["vault_list", "vault_ask"]); // Secure has none of them.
	// What they say of themselves is no word from outside; what a connector answers is, and what its tests print.
	expect(tools.filter(isOutside).map(({ name }) => name)).toEqual(["connectors_read", "connectors_act", "connectors_test"]);
	const names = tools.flatMap(({ name, also = [] }) => [name, ...also]);
	expect(new Set(names).size).toBe(names.length);
	expect(
		tools.every(({ name, about, schema }) => /^[a-zA-Z0-9_-]{1,64}$/.test(name) && about && schema.type === "object")
	).toBe(true);
	await secrets.set("provider/made-up/key", "made-up-value", "the test");
	expect(host.told.some((event) => event.type === "changed" && event.what === "vault")).toBe(true);
	expect((await vault.list()).map(({ name }) => name)).toEqual(["provider/made-up/key"]);
	expect(
		await tools.find(({ name }) => name === "vault_list")?.run({}, context)
	).toEqual({ ok: true, text: "There is nothing for you in the vault yet." });
	for (let turn = 0; turn < 300 && !(await connectors.list()).length; turn++) await new Promise((done) => setTimeout(done, 50));
	expect((await connectors.list())[0].name).toBe("quick-checks");
	expect(await source.prompt?.(context.session)).toContain("connectors");
	await source.stop?.();
	expect(readdirSync(data).sort()).toEqual(["connect", "connectors", "one"]);
}, 30_000);

test("the MCP servers of a new user, and of one who had an Arbor before", async () => {
	const all: ReturnType<typeof openConnect>[] = [];
	const open = (data: string, old?: string) => {
		all.push(openConnect({ data, files, openLink: async () => {}, old: old ? { folder: old } : undefined }));
		return all.at(-1)!.mcp;
	};
	expect((await open(tempFolder()).list()).map(({ name }) => name)).toEqual(["exa"]);

	const data = tempFolder();
	mkdirSync(join(data, "data", "settings"), { recursive: true });
	writeFileSync(join(data, "data", "settings", "old_mcp_settings.json"), "{}");
	expect(await open(data, data).list()).toEqual([]);
	expect(await open(tempFolder(), data).list()).toEqual([]); // In another folder than Arbor's own.
	// It is decided once. What the move brings is as it was, also turned off.
	rmSync(join(data, "data"), { recursive: true });
	const mcp = open(data);
	expect(await mcp.list()).toEqual([]);
	const key = "made-up-exa-key-123";
	await mcp.save("exa", { url: `http://127.0.0.1:9/mcp?exaApiKey=${key}`, headers: { "x-api-key": key }, disabled: true }, null);
	expect((await mcp.list()).map(({ name, state }) => [name, state])).toEqual([["exa", "off"]]);
	expect(readFileSync(join(data, "connect", "mcp.json"), "utf8")).not.toContain(key);
	const { secrets } = all.at(-1)!;
	for (const name of ["exaApiKey", "x-api-key"]) expect(await secrets.get(`mcp/exa/${name}`, "a test")).toBe(key);
	for (const { source } of all) await source.stop?.();
}, 30_000);

test("bundled as the program is, it runs on Node", async () => {
	const folder = tempFolder();
	writeFileSync(join(folder, "try.ts"), `
		import { openConnect } from ${JSON.stringify(join(import.meta.dirname, "index.ts"))};
		async function main() {
		const { source, secrets, connectors, mcp } = openConnect({
			data: process.argv[2], files: process.argv[3], openLink: async () => {},
		});
		const values = { ...Object.fromEntries(source.settings.map(({ key, default: value }) => [key, value])), "search.level": "off" };
		const session = { id: "one", folder: process.argv[2], model: null };
		await mcp.save("exa", { url: "http://127.0.0.1:9/mcp", disabled: true }, "exa").catch(() => {});
		const host = { data: process.argv[2], secrets, setting: (key) => values[key],
			providers: () => [], attached: () => [], allowed: () => false, tell() {} };
		source.start(host);
		await secrets.set("a", "made-up-value", "a try");
		const tools = new Map(source.tools(session).map((tool) => [tool.name, tool]));
		const context = { session, host, signal: new AbortController().signal, output() {} };
		while (!(await connectors.list())[0]?.actions.length) await new Promise((done) => setTimeout(done, 50));
		const call = { name: "quick-checks", action: "time_now", args: { timezone: "Asia/Tokyo" } };
		await tools.get("connectors_read").check(call, context);
		const { text } = await tools.get("connectors_read").run(call, context);
		console.log(await secrets.get("a", "a try"), text.includes("Asia/Tokyo"), process.versions.bun ?? "node");
		await source.stop();
		}
		void main();
	`);
	for (const [format, ending] of [["cjs", "cjs"], ["esm", "mjs"]]) {
		const data = tempFolder();
		await run(
			process.execPath,
			[
				"build", join(folder, "try.ts"), "--target=node", `--format=${format}`, "--minify", `--outdir=${folder}`,
				`--entry-naming=made.${ending}`,
			],
		);
		expect((await run("node", [join(folder, `made.${ending}`), data, files])).trim()).toBe("made-up-value true node");
		expect(existsSync(join(data, "connect", "vault.db"))).toBe(true);
	}
}, 60_000);
