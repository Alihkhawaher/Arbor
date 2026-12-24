import { expect, test } from "bun:test";
import { commandsOf } from "./line";
import type { Shell } from "./reading";

/** The commands as `name arg arg`, with `>file` and `.call`. */
function read(text: string, shell: Shell): string[] | string {
	const { commands, sure } = commandsOf(text, shell);
	if (!sure) return "?";
	return commands.map(({ words, writes, calls, value }) =>
		[value ? "=" : "", ...words.map((word) => word.text), ...writes.map(({ name, adds }) => `${adds ? ">>" : ">"}${name.text}`),
			...calls.map((call) => `.${call}`)].filter(Boolean).join(" "),
	);
}

test("bash", () => {
	const cases: [string, string[] | string][] = [
		["a b; c && d || e | f & g", ["a b", "c", "d", "e", "f", "g"]],
		["echo 'a;b' \"c;d\" e\\;f # g; h", ["echo a;b c;d e;f"]],
		["echo $(rm a; ls) \"x $(rm b)\" `rm c`", ["rm a", "ls", "rm b", "rm c", "echo $() x $() $()"]],
		["(cd a; rm b); { rm c; }", ["cd a", "rm b", "rm c", "}"]],
		["for f in *.txt; do rm \"$f\"; done", ["for f in *.txt", "do rm $f", "done"]],
		["ls >a 2>>b 2>&1 &>c <d", ["ls >a >>b >c"]],
		["cat <<EOF > a\nrm b\n$(rm c)\nEOF\nrm d", ["rm c", "cat >a", "rm d"]],
		["cat <<'EOF'\n$(rm c)\nEOF\nls", ["cat", "ls"]],
		["diff <(rm a) b", ["rm a", "diff b"]],
		["f() { rm a; }; f", ["f", "rm a", "}", "f"]],
		["function f { rm a; }", ["function f", "rm a", "}"]],
		["case $x in a) rm b;; esac", ["case $x in a", "rm b", "esac"]],
		["a \\\n b", ["a b"]], ["echo $'a\\'b'", ["echo a\\'b"]], ["A=1 b ${c}", ["A=1 b ${c}"]],
		["rm !(a|b).txt; !(c)", ["a", "b", "rm !().txt", "!", "c"]],
		["echo 'a", "?"], ["echo $(a", "?"], ["echo \"a", "?"], ["", []],
	];
	for (const [text, wanted] of cases) expect(read(text, "bash"), text).toEqual(wanted);
});

test("PowerShell", () => {
	const cases: [string, string[] | string][] = [
		["a b; c | d && e", ["a b", "c", "d", "e"]],
		["$x = rm a; $y += 1; $z=rm b", ["rm a", "= 1", "rm b"]],
		["if ($x) { rm a } else { rm b }; rm c", ["= $x", "rm a", "if () {}", "rm b", "else {}", "rm c"]],
		["if ($x) { rm a } rm c", ["= $x", "rm a", "if () {}", "rm c"]],
		["ls | % { $_.Delete() }", ["ls", "= $_.Delete() .delete", "% {}"]],
		["[IO.File]::WriteAllText('a', \"b $(rm c)\")", ["rm c", "= a b $()", "= [IO.File]::WriteAllText() .[io.file]::writealltext"]],
		["rm (Join-Path a b), c -Recurse", ["Join-Path a b", "rm () c -Recurse"]],
		["& 'C:\\a b\\c.exe' d 2>&1 > e *>$null", ["C:\\a b\\c.exe d >e >$null"]],
		["'x' | Set-Content a.txt", ["= x", "Set-Content a.txt"]],
		["echo 'it''s' \"a`\"b\" \"c\"\"d\" # rm\nrm <# x #> b", ["echo it's a\"b c\"d", "rm b"]],
		["$a = @'\nrm x\n'@\nrm b", ["= rm x", "rm b"]],
		["$a = @\"\n$(rm x)\n\"@", ["rm x", "= $(rm x)"]],
		["@{a = rm b}", ["rm b", "= @{}"]],
		["foreach ($f in ls) { rm $f }", ["= $f in ls", "rm $f", "foreach () {}"]],
		["echo “a;b”", ["echo a;b"]], ["git log --% a", "?"], ["ls )", "?"], ["ls 'a", "?"], ["{", "?"],
	];
	for (const [text, wanted] of cases) expect(read(text, "powershell"), text).toEqual(wanted);
});

test("cmd", () => {
	const cases: [string, string[] | string][] = [
		["del a & dir \"b & c\" ^& d", ["del a", "dir b & c & d"]],
		["if exist a (del a) else (del b) > nul", ["if exist a", "del a", "else", "del b", ">nul"]],
		["for %f in (*.txt) do del %f", ["for %f in", "*.txt", "do del %f"]],
		["echo 'a & del b'", ["echo 'a", "del b'"]],
	];
	for (const [text, wanted] of cases) expect(read(text, "cmd"), text).toEqual(wanted);
});

test("the time grows with the length only", () => {
	const parts = ["$(", "`", "(", "{", "'", '"', "a ", "<<A\n", "$x=", "@{", "bash -c ", "rm a;", "a>", "${", "\\", "$'", "{a,",
		"\"$(a)\" ", "@'\n", "#\n", "a.b(", "=", "&", "/a"];
	const start = process.cpuUsage().user; // Not the clock's: others may run beside it.
	for (const shell of ["bash", "powershell", "cmd"] as const) for (const part of parts) commandsOf(part.repeat(20_000), shell);
	expect(process.cpuUsage().user - start).toBeLessThan(6_000_000);
});
