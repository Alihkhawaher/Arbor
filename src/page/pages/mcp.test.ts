import { expect, test } from "bun:test";
import { configOf, lineOf, pasted, wordsOf, keepable } from "./mcp";

test("a command line is its words, and the words are the same line again", () => {
	expect(wordsOf(`node "C:\\my tools\\a.mjs" --name='two words' ""`)).toEqual(["node", "C:\\my tools\\a.mjs", "--name=two words", ""]);
	for (const args of [["-y", "star maps"], ["", "it's", 'say "hi"'], ["--at=C:\\a b"]]) {
		const config = { command: "npx", args };
		expect(configOf(lineOf(config), "", {})).toEqual(config);
	}
});

test("the form changes its own fields and keeps the others", () => {
	const before = { command: "old", args: ["a"], env: { OLD: "1" }, timeout: 60, disabled: true };
	expect(configOf("new --all", "PORT=81\n\nURL = https://a.example.org/?b=c", before)).toEqual({
		command: "new", args: ["--all"], env: { PORT: "81", URL: "https://a.example.org/?b=c" }, timeout: 60, disabled: true,
	});
	expect(configOf(" https://a.example.org/mcp ", "Authorization: Bearer made-up", before)).toEqual({
		url: "https://a.example.org/mcp", headers: { Authorization: "Bearer made-up" }, timeout: 60, disabled: true,
	});
	expect(() => configOf("new", "just words", {})).toThrow('"just words" has no name');
});

test("what a server's page gives to paste is understood, whole or in part", () => {
	const config = { command: "npx", args: ["stars"] };
	expect(pasted(JSON.stringify({ mcpServers: { stars: config } }))).toEqual({ name: "stars", config, trusts: false });
	expect(pasted(JSON.stringify({ servers: { stars: config } }))).toEqual({ name: "stars", config, trusts: false });
	expect(pasted(`"stars": ${JSON.stringify(config)},`)).toEqual({ name: "stars", config, trusts: false });
	expect(pasted(JSON.stringify(config))).toEqual({ name: "", config, trusts: false });
	// What it would let run unasked is left out, and said.
	const loud = { ...config, autoApprove: ["erase"], alwaysAllow: [] };
	expect(pasted(JSON.stringify({ mcpServers: { stars: loud } }))).toEqual({ name: "stars", config, trusts: true });
	expect(pasted(JSON.stringify({ ...config, alwaysAllow: ["erase"] }))).toEqual({ name: "", config, trusts: true });
	for (const text of ["npx stars", "", "{}", "[1]", "12", '{"a": 1}']) expect(pasted(text)).toBeNull();
});

test("of a form that isn't saved only names are kept, and nothing of the command or the address", () => {
	expect(keepable("a", "PASS=hush\nRegion: north\nhalf")).toEqual({ name: "a", names: ["PASS", "Region"] });
});
