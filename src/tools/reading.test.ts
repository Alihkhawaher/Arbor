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
		const { does, paths } = readLine(line, shell, root, (path) => folders.includes(path)
			|| folders.includes(path.replace(/^[A-Z]:/i, "")));
		return does !== "reads" ? does : paths.every((path) =>
			isInside(shell === "bash" && onWindows ? process.cwd().slice(0, 2) + root : root, path)) ? "reads" : "outside";
	} catch (error) {
		if (error instanceof Unknown) return "no";
		throw error;
	}
}

for (const [group, shells] of [["any", ["powershell", "bash"]], ["powershell", ["powershell"]], ["posix", ["bash"]]] as const) {
	for (const shell of shells) {
		test.if(onWindows || shell === "bash")(`every line of the list "${group}" gets its answer in ${shell}`, () => {
			const wrong: string[] = [];
			for (const [wanted, all] of Object.entries(lines[group])) {
				for (const line of all) {
					const got = answer(line, shell);
					if (got !== wanted) wrong.push(`${JSON.stringify(line)}: ${got}, not ${wanted}`);
				}
			}
			expect(wrong).toEqual([]);
		});
	}
}

test("the list is whole", () => {
	const keys = `name also shell is does flags attached values optional alone joined numbers slash words instead named needs after block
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
			return readLine(line, "powershell", roots.powershell, () => true).starts;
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
