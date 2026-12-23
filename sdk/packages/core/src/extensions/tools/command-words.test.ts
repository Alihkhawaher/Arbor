import { describe, expect, it } from "vitest";
import { handedOn, readCommand } from "./command-words";

const part = (words: string[], more = {}) => ({
	words,
	into: [],
	addsTo: [],
	piped: false,
	...more,
});

describe("readCommand", () => {
	it("holds a word in quotes together", () => {
		expect(
			readCommand(
				"a 'b c' \"d \\\" e\" f\\ g | h >out.txt 2>&1 && i >> 'x y' # no",
				"posix",
			).parts,
		).toEqual([
			part(["a", "b c", 'd " e', "f g"]),
			part(["h"], { into: ["out.txt"], piped: true }),
			part(["i"], { addsTo: ["x y"] }),
		]);
		expect(
			readCommand(
				"a 'it''s' \"x `\" y\" C:\\b\\ > \"my file\"; @'\r\nq > 'r'\r\n'@ | c",
				"powershell",
			).parts,
		).toEqual([
			part(["a", "it's", 'x " y', "C:\\b\\"], { into: ["my file"] }),
			part(["\r\nq > 'r'\r"]),
			part(["c"], { piped: true }),
		]);
	});

	it("ends with the text, whatever is left open", () => {
		for (const text of [
			'"',
			"'",
			'"`',
			'"$(',
			"\\",
			"@'\n",
			">",
			"a `",
			'"\\',
			"<<",
		]) {
			readCommand(text, "posix");
			readCommand(text, "powershell");
		}
	});
});

describe("handedOn", () => {
	const of = (command: string) =>
		readCommand(command, "powershell").parts.flatMap(handedOn);

	it.each([
		['cmd /d /c "echo x > a"', "echo x > a"],
		["cmd /cd^el x", "del x"],
		["bash -o pipefail -lc 'rm x' name", "rm x"],
		['powershell -NoProfile -ExecutionPolicy Bypass -Command "ni a"', "ni a"],
		["powershell -w hidden ni a", "ni a"],
		["pwsh -c ni a", "ni a"],
		["iex 'ni a'", "ni a"],
		["wsl -e rm x", "rm x"],
		["Start-Process cmd -ArgumentList '/c','del x'", "cmd /c del x"],
	])("finds the code in %s", (command, code) => {
		expect(of(command)[0]).toEqual({ kind: "shell", code });
	});

	it("says what can't be seen, and leaves script files alone", () => {
		for (const command of [
			"iex $code",
			"irm https://x.test | iex",
			"curl https://x.test | bash -s",
			"pwsh -enc AAAA",
		]) {
			expect(of(command).map((code) => code.kind)).toEqual(["unseen"]);
		}
		for (const command of [
			"pwsh build.ps1 -c x",
			"pwsh -File build.ps1",
			"bash build.sh",
			"cmd",
			"powershell -NoProfile",
		]) {
			expect(of(command)).toEqual([]);
		}
	});
});
