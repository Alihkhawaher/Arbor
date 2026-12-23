/**
 * Shows that nothing of Cline's is left: `node arbor/own-words.mjs [folder or file ...]` compares this tree with Cline 4.1.30, from
 * which Arbor once began, and names every place where the same words stand in a row, and every "cline". Eight words of a sentence
 * count, wherever they stand. Of code it is thirteen: in Cline's 4,600 files everybody's idioms of eight to twelve words are all to be found
 * ("return Array.isArray(value) && value.every(...)"); `--all` names these, too, to be read once by a person. It ends with 1 when there is
 * a place that isn't allowed below. It needs the tag v4.1.30: git fetch https://github.com/cline/cline tag v4.1.30
 */

import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { once } from "node:events";

const TAG = "v4.1.30";
const RUN = 8;
/** So many words in a row are no idiom any more, also in code. */
const CODE = 13;

/** Files whose words are the same wherever they stand: the text of a license, the names and sums of packages; and this search. */
const SAME_ANYWHERE = /^arbor\/own-words\.mjs$|(^|\/)(LICENSE|NOTICE)[^/]*$|(^|\/)bun\.lock$/;
/** Longer ones that anybody writes so. Whoever adds one has looked at both places. */
const CHANCE = [
	/\b(png|jpg|jpeg|gif|webp|bmp|image|svg|xml|avif|mp3|mp4|wav)( (png|jpg|jpeg|gif|webp|bmp|image|svg|xml|avif|mp3|mp4|wav)){3,}/g,
	/\bdoctype html html lang en head meta charset utf 8 meta name viewport content width device width initial scale 1( title)?/g,
	/\bsvg xmlns http www w3 org 2000 svg width \d+ height \d+ viewbox 0 0( \d+ \d+)?/g,
	/\bone two three four five six seven eight nine( ten)?/g,
	// What the services themselves answer, in the tests of what Arbor makes of it.
	/\bapi key not valid please pass a valid api key/g,
	/\binput is too long for requested model/g,
];
/** Where the name may stand, as users have files that are called so. Every such line is listed. */
const NAMED = [
	[/^arbor\/own-words\.mjs$/, "this search"],
	[/^src\/vscode\/(old|move)[\w.-]*\.ts$/, "the reader of the old Arbor's data"],
];
const NAMES = /\.clinerules|\.clineignore|\.cline\/skills/gi;

const all = process.argv.includes("--all");
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
const root = git("rev-parse", "--show-toplevel").trim();
process.chdir(root);

/** The words of a text with their lines; what an import names is no sentence of anybody's. */
function wordsOf(text) {
	const words = [];
	const lines = [];
	/** Whether only a space, or a comma or a dot with one, stands before each: so it is in a sentence. */
	const flows = [];
	let line = 1;
	let from = 0;
	let before = 0;
	const kept = text.replace(/^\s*(import|export)\s[^;"'`]*?from\s*["'][^"'\n]*["'];?/gm, (all) => all.replace(/[^\n]/g, " "));
	for (const found of kept.matchAll(/[\p{L}\p{N}_$]+/gu)) {
		for (; from < found.index; from++) if (kept.charCodeAt(from) === 10) line++;
		words.push(found[0].toLowerCase());
		lines.push(line);
		flows.push(/^[,.]?\s+(?:\*\s+|\/\/\s+|#\s+)?$/.test(kept.slice(before, found.index)));
		before = found.index + found[0].length;
	}
	return { words, lines, flows };
}
const isText = (bytes) => !bytes.subarray(0, 8000).includes(0);

const own = new Map();
/** Each run of words of ours, with every place where it stands. */
const runs = new Map();
const files = git("ls-files", "--cached", "--others", "--exclude-standard", "--", ...process.argv.slice(2).filter((word) => word !== "--all")).split("\n").filter(Boolean);
for (const file of new Set(files)) {
	let bytes;
	try {
		bytes = readFileSync(file);
	} catch {
		continue; // Removed, but not yet in a commit.
	}
	if (!isText(bytes)) continue;
	const text = bytes.toString("utf8");
	const { words, lines, flows } = wordsOf(text);
	own.set(file, { text, words, lines, flows, from: new Array(words.length) });
	for (let at = 0; at + RUN <= words.length; at++) {
		const run = words.slice(at, at + RUN);
		// Numbers and single letters, as in a drawing or a table, say nothing.
		if (new Set(run.filter((word) => /\p{L}{2}/u.test(word))).size < RUN / 2) continue;
		const key = run.join(" ");
		if (!runs.has(key)) runs.set(key, []);
		runs.get(key).push([file, at]);
	}
}

const theirs = git("ls-tree", "-r", TAG).split("\n").filter(Boolean).map((line) => /^\S+ blob (\S+)\t(.*)$/.exec(line)).filter(Boolean);
const reader = spawn("git", ["cat-file", "--batch"], { stdio: ["pipe", "pipe", "inherit"] });
reader.stdin.end(theirs.map(([, sum]) => sum).join("\n"));
let rest = Buffer.alloc(0);
let chunks = [];
let need = 0;
let size = 0;
let at = 0;
reader.stdout.on("data", (chunk) => {
	chunks.push(chunk);
	size += chunk.length;
	if (size < need) return;
	rest = Buffer.concat(chunks);
	for (;;) {
		const end = rest.indexOf(10);
		need = end < 0 ? 0 : end + 2 + Number(rest.subarray(0, end).toString().split(" ")[2]);
		if (end < 0 || rest.length < need) break;
		compare(theirs[at++][2], rest.subarray(end + 1, need - 1));
		rest = rest.subarray(need);
	}
	chunks = [rest];
	size = rest.length;
});
await once(reader, "close");

function compare(name, bytes) {
	if (!isText(bytes)) return;
	const { words } = wordsOf(bytes.toString("utf8"));
	for (let from = 0; from + RUN <= words.length; from++) {
		for (const [file, place] of runs.get(words.slice(from, from + RUN).join(" ")) ?? []) own.get(file).from[place] ??= name;
	}
}

/** Whether fewer than eight words in a row are left when what anybody writes so is taken out. */
function byChance(run) {
	const left = CHANCE.reduce((text, phrase) => text.replace(phrase, "\n"), run.join(" "));
	return left.split("\n").every((part) => part.split(" ").filter(Boolean).length < RUN);
}

/** Eight words in a row with hardly more than spaces between them. */
function isSentence(flows) {
	return flows.some((_, at) => at + RUN <= flows.length && flows.slice(at + 1, at + RUN).filter(Boolean).length >= RUN - 2);
}

let short = 0;
const named = new Map();
let wrong = 0;
const totals = [];
for (const [file, { text, words, lines, flows, from }] of own) {
	const allowed = SAME_ANYWHERE.test(file);
	let same = 0;
	for (let begin = 0; begin < words.length; begin++) {
		if (!from[begin]) continue;
		let end = begin;
		while (from[end + 1]) end++;
		const run = words.slice(begin, end + RUN);
		if (!allowed && !byChance(run) && !all && run.length < CODE && !isSentence(flows.slice(begin, end + RUN))) short++;
		else if (!allowed && !byChance(run)) {
			same += run.length;
			wrong++;
			console.log(`${file}:${lines[begin]}: ${run.length} words as in ${from[begin]}: ${run.slice(0, 24).join(" ")}${run.length > 24 ? " ..." : ""}`);
		}
		begin = end + RUN - 1;
	}
	if (same) totals.push([file, same, words.length]);
	const reader = NAMED.find(([path]) => path.test(file))?.[1];
	for (const [number, line] of text.split("\n").entries()) {
		if (!/cline/i.test(line.replace(/\b(in|de|re)cline/gi, ""))) continue;
		const reason = reader ?? (/cline/i.test(line.replace(NAMES, "")) ? "" : "a file that users have");
		if (reason) {
			named.set(`${file}: ${reason}`, [...(named.get(`${file}: ${reason}`) ?? []), number + 1]);
			continue;
		}
		wrong++;
		console.log(`${file}:${number + 1}: the name: ${line.trim().slice(0, 120)}`);
	}
}
for (const [file, same, count] of totals.filter(([, same, count]) => same > 50 || same > count / 10).sort((a, b) => b[1] / b[2] - a[1] / a[2])) {
	console.log(`${file}: ${Math.round((100 * same) / count)}% of its ${count} words stand in a run that Cline has`);
}
for (const [place, lines] of named) console.log(`Allowed, the name in ${place}, line ${lines.join(", ")}`);
console.log(`${own.size} files of Arbor's compared with ${theirs.length} of Cline's: ${wrong} places to look at${short ? `, and ${short} short idioms of code (--all)` : ""}.`);
process.exitCode = wrong ? 1 : 0;
