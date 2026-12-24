import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { madeUpContext } from "../testing";
import { onWindows, slashes } from "./files";
import { lookAt } from "./guard";
import type { Shell } from "./reading";

const context = madeUpContext();
const { folder } = context.session;
for (const name of ["web/src", "from", ".arbor"]) mkdirSync(join(folder, name), { recursive: true });
for (const name of ["a", "b", "web/a", "from/b", ".arbor/hooks.json"]) writeFileSync(join(folder, name), name);
const copies = { now: async () => "", without: async (_: unknown, paths: string[]) => paths.map(() => null) };

/** The files and folders that such a command may write over, as the look at it finds them. */
async function over(line: string, shell: Shell): Promise<string> {
	const { copy, needs } = await lookAt(line, shell, context, copies);
	const asks = needs.find((need) => need.always)?.why;
	return asks ?? [...new Set(copy.map((path) => slashes(relative(folder, path)) || "."))].sort().join(" ");
}

async function all(shell: Shell, cases: Record<string, string[]>) {
	const wrong: string[] = [];
	for (const [wanted, lines] of Object.entries(cases)) for (const line of lines) {
		const is = await over(line, shell);
		if (is !== wanted) wrong.push(`${line}\n   writes over "${is}", not "${wanted}"`);
	}
	expect(wrong.join("\n")).toBe("");
}

test("what programs write over, however their options are written", () => all("bash", {
	b: ["cp a b", "cp -fr a b", "cp -va a b", "cp -s a b", "cp a b -S x", "cp a b --suf x", "cp -- a b", "mv a b", "mv -fv a b", "mv -n -f a b",
		"install -m 644 a b", "install a b -o root", "ln -sf a b", "rsync a b", "rsync -a a b --exclude x", "rsync -a from/ . -e ssh"],
	"web/a": ["cp a web", "cp -rt web a", "cp --target-directory=web a", "cp --target web a", "cp -tweb a", "mv -ft web a", "mv --target-directory=web a",
		"install -Dt web a", "curl --output-dir web -O https://example.com/a", "curl --output-dir web -oa https://example.com"],
	// Only the shell knows what is in the variable.
	".": ["cp $both", "robocopy from . //e", `robocopy ${slashes(folder)}/from ${slashes(folder)}`],
	web: ["rsync -a --del from/ web", "rsync --delete -a from/ web --exclude x", "unzip -oq x.zip -d web", "unzip -oqdweb x.zip", "tar -xf x.tar -Cweb"],
	a: ["curl -oa https://example.com", "curl -sLoa https://example.com", "curl --out a https://example.com", "curl -c a https://example.com",
		"wget -qO a https://example.com", "wget -Oa https://example.com", "sort -oa b", "sort -uo a b", "sort --out=a b", "sed --in-p s/x/y/ a", "tee a"],
	"": ["cp -n a b", "cp -fn a b", "cp --no-cl a b", "rsync -an --del from/ web", "rsync --ignore-existing a b", "curl -o - https://example.com",
		"curl -XPOST -d a https://example.com", "tee -ia a", "cp a new", "npx constructor", "curl -sLo /dev/null https://example.com"],
}));

test.if(onWindows)("what cmdlets write over: short names, values after a colon, and lists", () => all("powershell", {
	b: ["Copy-Item a b", "Copy-Item a b -Force -ea 0", "Copy-Item a b -wa 0", "Copy-Item a b -ErrorVariable x", "Copy-Item a b -ov x", "Copy-Item a -Destination:b",
		"Copy-Item a -Destination: b", "Copy-Item -Path:a -Destination:b", "Copy-Item -Path:a b", "Copy-Item a -dest b", "Copy-Item a b -Exclude x,y", "Copy-Item a b -fi x",
		"Copy-Item -Force:$true a b", "cp -r a b", "Move-Item a b -Force -ea 0", "Move-Item a -Destination:b -Force", "cp.exe -fr a b",
		// Without a target they go to the current folder.
		"Copy-Item from/b", "Move-Item from/b -Force"],
	"web/a": ["Copy-Item a, b web", "Copy-Item -Path b,a -Dest:web", "New-Item web -Name a -Force", "New-Item -Path:web/a -Force"],
	".": ["Copy-Item @p", "robocopy from . /e", "robocopy /e from .", "robocopy from . -e", "xcopy from . /y", "xcopy from . /e/y", "xcopy from ./e/y", "xcopy from /y"],
	web: ["robocopy /mir from web", "Expand-Archive x.zip -DestinationPath:web -Force", "Expand-Archive -ea 0 x.zip web -Force"],
	"a web": ["robocopy from web /log:a"],
	a: ["Set-Content -Path:a x", "Set-Content -ov x a y", "Out-File -FilePath:a", "Out-File -ea 0 a", "Tee-Object -FilePath:a", "Tee-Object -f a",
		"Invoke-WebRequest https://example.com -OutFile:a", "curl https://example.com -OutFile:a", "Compress-Archive from -Dest:a -Force", "Remove-Item -Path:a", "ri a -ea:0"],
	"a b": ["Set-Content -Path a,b -Value x", "Set-Content a,b x"],
	"": ["Out-File a -Append", "Out-File a -NoClobber", "robocopy from . /l", "robocopy from . /mir /l", "xcopy from .", "Remove-Item a -wh", "Tee-Object -Variable a"],
	"Changes the hooks that Arbor runs by itself: .arbor": ["Move-Item -Path:.arbor old", "Rename-Item -Path:.arbor old"],
}));

test.if(onWindows)("what cmd's own commands write over", () => all("cmd", {
	b: ["copy /y a b", "copy a b/y", "copy from\\b", "move from\\b", "copy /y a+b b", "move /y a b"],
	a: ["copy /y a+b", "curl -oa https://example.com"], "web/a": ["copy a+b web"], ".": ["xcopy from . /y", "robocopy from . /e"],
}));
