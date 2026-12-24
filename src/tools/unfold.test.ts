import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { madeUpContext } from "../testing";
import { slashes } from "./files";
import { lookAt } from "./guard";
import type { Copies } from "./losses";
import { readUnfolded } from "./unfold";

const context = madeUpContext();
const { folder } = context.session;
for (const name of ["src", "lib", "odd"]) mkdirSync(join(folder, name));
for (const name of ["a.txt", "b.txt", "src/a.ts", "src/b.ts", "odd/-x.txt"]) writeFileSync(join(folder, name), name);
const copies: Copies = { now: async () => "", without: async (_, paths) => paths.map(() => null) };
/** "" when it runs, "folder" when it asks only for a folder outside, else "asks". */
const judge = async (line: string) => {
	const { needs, inPlan } = await lookAt(line, "bash", context, copies);
	return !needs.length && inPlan === true ? "" : needs.every(({ why }) => why.startsWith("Reads outside")) ? "folder" : "asks";
};

/** `<n>` in a line is a line end. */
const all = async (wanted: string, lines: string) => {
	for (const line of lines.trim().split("\n").map((one) => one.trim().replaceAll("<n>", "\n"))) expect([line, await judge(line)]).toEqual([line, wanted]);
};

test("a longer line whose commands all only read runs without a question", () => all("", String.raw`
	cd src && grep -rn foo . && cd ..
	cd src && ls && cd .. && cat a.txt
	if grep -q foo a.txt; then echo yes; elif ls; then ls; else echo no; fi
	test -f a.txt && grep foo a.txt
	[ ! -f a.txt ] || cat a.txt
	[[ -f a.txt ]] && cat a.txt || echo none
	diff <(grep a a.txt) <(grep a b.txt)
	x=$(grep -c foo a.txt); echo "$x"
	n=$(grep -c foo a.txt); if [ "$n" -gt 0 ]; then echo "found $n"; fi
	echo "a: $(cat a.txt | head -5)"; echo "$(ls | wc -l) files"
	for f in src/*.ts; do grep -n export "$f"; done
	for f in src/*.ts; do echo "== $f: $(wc -l < "$f")"; head -5 "$f"; done | head -50
	for f in src/*.ts<n>do<n>  [ -f "$f" ] || continue # none<n>  grep -c foo "${"$"}{f}"<n>done 2>/dev/null
	for d in src lib; do ls $d/a.ts "$d"; done
	for i in 1 2 3; do sed -n "${"$"}{i}p" a.txt; done
	find . -type f -name "*.ts" -exec grep -l foo {} +
	find src lib -type f ! -path '*/node_modules/*' -exec grep -n foo {} \; | sort
	find . -name '*.ts' -type f -print0 | xargs -0 -n 5 grep -n foo | head -20
	{ ls; (cat a.txt); }
	! grep x a.txt
	time grep -rn foo .
	timeout 20 grep -rn foo .
	set -euo pipefail; ls
	wc -l < a.txt
	echo ---; ls; echo "- a"
	grep -rn foo --include=*.{ts,tsx} src
	grep "foo$" a.txt; grep "a \"b\"" a.txt; grep "\$x" a.txt
	echo "a\"; rm b; echo \"c"
	ls # a; rm b
`));

test("what leads out of the project asks for that folder", () => all("folder", `
	cd src && ls && cd .. && cat ../b.txt
	for f in ../*; do cat "$f"; done
	for f in a.txt; do cat "../$f"; done
	for f in ${slashes(homedir())}/none/*; do echo "$f"; done
	[ -f ../a.txt ] && ls
	cat a.txt < ../a.txt
	cat {a.txt,../b.txt}
	find .. -type f -exec grep -l foo {} +
`));

test("each sign that may do more, or that isn't known, goes on asking", () => all("asks", String.raw`
	cd src && ls && cd ..; cat ../a.txt
	ls || cd src && cat ../a.txt
	timeout 20 cd src; cat ../a.txt
	(cd src); cat ../a.txt
	< none.txt cd src; cat ../a.txt
	if cd src; then ls; fi; cat ../../a.txt
	for f in src; do cd "$f"; done
	find . -type f -exec cat {} \; -exec rm {} \;
	find . -type f -exec echo {} + -delete -exec echo a \;
	find . -type f -exec cat '../{}' \;
	find . -type f -exec sh -c 'cat {}' \;
	find . -type f -exec uniq {} +
	find . -type f -exec sort -o a.txt {} +
	find . -type f -fprint a.txt -exec cat {} +
	find . -type f -execdir cat {} +
	find . -type f -o -name x -exec cat {} +
	find . ! -type f -exec cat {} +
	find -L . -type f -exec cat {} +
	find * -type f -exec cat {} +
	find . -name "*.ts" -exec cat {} +
	find . -name "*.ts" -print0 | xargs -0 cat
	find . -type f -print | xargs cat
	find . -type f -print0 | xargs -0 rm
	find . -type f -print0 | xargs -0 uniq
	find . -type f -print0 | xargs -0 -a a.txt cat
	grep -rl foo src | xargs grep -n bar
	for f in *; do cat $f; done
	for f in *; do "$f"; done
	for f in rm; do $f a.txt; done
	for f in *; do echo x > "$f"; done
	for f in *; do uniq "$f" b; done
	for f in odd/*; do sed -n "$f" a.txt; done
	for f in 1e; do sed -n "$f" a.txt; done
	for f in a; do f=$(cat a.txt); cat "$f"; done
	for f in $(ls); do cat "$f"; done
	for PATH in .; do ls; done
	for path in .; do ls; done
	for ((i=0;i<3;i++)); do ls; done
	while read -r f; do wc -l "$f"; done < a.txt
	if ls; then rm a.txt; fi
	if ls; then ls; else rm a.txt; fi
	[ -v 'x[$(rm a.txt)]' ]
	[[ 'x[$(rm a.txt)]' -eq 1 ]]
	[ "$(rm a.txt)" = b ]
	echo "$(rm a.txt)"
	echo "${"`"}rm a.txt${"`"}"
	echo "$((x[$(rm a.txt)]))"
	echo "${"$"}{x:-$(rm a.txt)}"
	echo "${"$"}{x@P}"
	echo "$x"
	echo $(cat a.txt)
	printf "$(cat a.txt)" b
	x=$(cat a.txt); cat "$x"
	x=$(cat a.txt) ls
	PATH=$(pwd); ls
	diff <(rm a.txt) a.txt
	bash <(cat a.txt)
	. <(cat a.txt)
	cat a.txt > >(tee b.txt)
	cat <<< "$(rm a.txt)"
	{ ls; } > a.txt
	time rm a.txt
	set -a; ls
	ls & rm a.txt
	ls |& tee a.txt
	echo "a\\"; rm b; echo "c"
	echo 'a\'; rm b; echo 'c'
	{rm,a.txt}
	echo $'a'; ls
	case a in a) rm b;; esac
	ls() { rm a; }; ls
	for f in a; do npm test; done
	env | grep PATH
`));

test("a line that never ends, or goes too deep, is given up at once", () => {
	const disk = { isFolder: () => true, isOwn: () => true };
	const many = "for a in 1 2 3 4 5 6 7 8 9; do ";
	for (const line of [`${many.repeat(9)}continue${"; done".repeat(9)}`, "( ".repeat(5_000), "! ".repeat(9_000), "{a,b}".repeat(3_000), `echo "${"$(echo \"".repeat(2_000)}`, "ls\n".repeat(9_000)]) {
		const start = performance.now();
		expect(() => readUnfolded(line, folder, disk), line.slice(0, 40)).toThrow();
		expect(performance.now() - start, line.slice(0, 40)).toBeLessThan(1_000);
	}
});
