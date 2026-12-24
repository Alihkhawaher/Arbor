import { expect, test } from "bun:test";
import { join, normalize } from "node:path";
import { isInside, onWindows } from "./files";
import { readLine, Unknown } from "./reading";
import list from "./reading/commands.json";
import lines from "./reading/lines.json";

/** The bash lines name `/work/app`, which Windows takes for a folder of the current drive. */
const roots = { powershell: lines.project.powershell, bash: normalize(lines.project.posix) };

function answer(line: string, shell: "powershell" | "bash"): string {
	const root = roots[shell];
	const folders = ["", ...lines.project.folders].map((name) => normalize(join(root, name)));
	try {
		const isOwn = (path: string) => isInside(root, path) || isInside(shell === "bash" && onWindows ? process.cwd().slice(0, 2) + root : root, path);
		const { does, paths } = readLine(line, shell, root, { isOwn, isFolder: (path) => folders.includes(path)
			|| folders.includes(path.replace(/^[A-Z]:/i, "")) });
		return does !== "reads" ? does : paths.every(isOwn) ? "reads" : "outside";
	} catch (error) {
		if (error instanceof Unknown) return "no";
		throw error;
	}
}

for (const [group, shells] of [["any", ["powershell", "bash"]], ["powershell", ["powershell"]], ["posix", ["bash"]]] as const) {
	for (const shell of shells) {
		test.if(onWindows || shell === "bash")(`every line of the list "${group}" gets its answer in ${shell}`, () => {
			const wrong: string[] = [];
			for (const [known, all] of Object.entries(lines[group])) {
				for (const line of all) {
					// Of the lines for every shell, those with an option after a slash aren't known in Git Bash.
					const wanted = shell === "bash" && line.startsWith("findstr ") ? "no" : known;
					const got = answer(line, shell);
					if (got !== wanted) wrong.push(`${JSON.stringify(line)}: ${got}, not ${wanted}`);
				}
			}
			expect(wrong).toEqual([]);
		});
	}
}

test("a word that stands for many files is never the one file that a program takes: it would write the second", () => {
	const both = ["uniq", "uniq -c", "xxd", "xxd -p", "python -m json.tool", "base64", "cmp a.txt", "git stash show", "terraform fmt",
		"grep x -f", "rg --ignore-file"];
	for (const shell of ["powershell", "bash"] as const) {
		for (const start of both) for (const word of ["src/*", "./a?", "src/[ab].txt"]) expect(answer(`${start} ${word}`, shell), `${shell}: ${start} ${word}`).toBe("no");
		for (const line of ["uniq a.txt", "xxd -p a.bin", "wc -l src/*", "grep -n x src/*", "cat ./a?"]) {
			expect(answer(line, shell), `${shell}: ${line}`).toBe("reads");
		}
	}
	expect(["src/*", "a.json"].map((word) => answer(`python -m json.tool ${word}`, "bash"))).toEqual(["no", "runs"]);
	// Quotes keep a word whole in bash. Of PowerShell a program gets it without them.
	expect(answer("uniq 'src/*'", "bash")).toBe("reads");
	expect(answer("uniq 'src/*'", "powershell")).toBe("no");
	expect(answer("Get-Content src/*", "powershell")).toBe("reads");
	// In Git Bash `/s` is a path.
	expect(answer("findstr /s x a.txt", "powershell")).toBe("reads");
	expect(answer("findstr /s x a.txt", "bash")).toBe("no");
	expect(answer("sed -n '1,5 p' a.txt", "bash")).toBe("reads");
});

test("curl that asks this computer only, and what is counted", () => {
	for (const line of ["curl http://LOCALHOST:80/a", "curl http://app.localhost/a", "curl -s -m 5 http://127.0.0.1/a http://localhost/b"]) expect(answer(line, "bash"), line).toBe("reads");
	for (const line of ["curl -Ls http://localhost/a", "curl --location http://localhost", "curl -s -L http://localhost", "curl http://localhost.", "curl http://127.0.0.1.x.test",
		"curl -H 'Referer: https://x.test/a' http://localhost/a"]) expect(answer(line, "bash"), line).not.toBe("reads");
	expect(["(ls).count", " (ls src).Length\n", "(npm test).Count"].map((line) => answer(line, "powershell"))).toEqual(["reads", "reads", "runs"]);
	for (const line of ["().Count", "((ls)).Count", "(ls\n).Count", "(ls).Count.Delete()", "(ls > a.txt).Count", "(ls).Count; (ls).Count", "x (ls).Count"]) {
		expect(answer(line, "powershell"), line).toBe("no");
	}
	expect(answer("(ls).Count", "bash")).toBe("no");
});

test("the list is whole", () => {
	const keys = `name also shell is does flags attached values optional pairs alone joined numbers slash words instead named needs after block pipe stars
		starts commands with`.split(/\s+/);
	const wrong: string[] = [];
	const names = new Set<string>();
	const look = (name: string, of: Record<string, unknown>) => {
		for (const key of Object.keys(of)) if (!keys.includes(key)) wrong.push(`${name}: ${key}`);
		for (const [sub, entry] of Object.entries((of.commands ?? {}) as Record<string, Record<string,
			unknown>>)) look(`${name} ${sub}`, entry);
	};
	for (const program of list.programs as Record<string, unknown>[]) {
		look(String(program.name), program);
		for (const name of `${program.name} ${program.also ?? ""}`.trim().split(" ")) {
			const key = `${name.toLowerCase()} ${program.shell ?? ""}`;
			if (names.has(key)) wrong.push(`${key} is there twice`);
			names.add(key);
		}
	}
	expect(wrong).toEqual([]);
});

test("the reason names what isn't known, and what a program starts is named with it", () => {
	const reason = (line: string) => {
		try {
			return readLine(line, "powershell", roots.powershell, { isFolder: () => true, isOwn: () => true }).starts;
		} catch (error) {
			return (error as Error).message;
		}
	};
	const cases = {
		"deploy now": "`deploy`", "git log --output=a.txt": "`--output=a.txt` of `git log`", "git push": "`git push`",
		"git branch new": "`new` after `git branch`", "cargo fmt": "`cargo fmt` without `--check`",
		"npx tsc --noEmit": "`npx` without `--no-install` or `--no`", "'git' status": "`git` in quotes",
			"ls > a.txt": "the sign `>` here",
		'echo "$x"': '`"$x"`', "npm --prefix ../b test": "`../b`, outside the project,",
		"npx --no-install tsc --noEmit": "npx tsc", "python -m pytest -q": "python -m pytest",
	};
	expect(Object.fromEntries(Object.keys(cases).map((line) => [line, reason(line)]))).toEqual(cases);
});
