/** Files as text: their encoding and line ends, and how two texts differ. */

export interface Decoded {
	text: string;
	encoding: string; // "UTF-8", else what it is shown from.
	mark: boolean; // It begins with a byte order mark.
}

/** Null: it is no text. */
export function decode(bytes: Buffer): Decoded | null {
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: bytes.toString("utf16le", 2), encoding: "UTF-16", mark: true };
	if (bytes[0] === 0xfe && bytes[1] === 0xff) {
		return { text: new TextDecoder("utf-16be").decode(bytes), encoding: "UTF-16 (big-endian)", mark: true };
	}
	if (bytes.subarray(0, 8_000).includes(0)) return null;
	const mark = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
	try {
		return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "UTF-8", mark };
	} catch {
		return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "an older Windows encoding", mark: false };
	}
}

/** The line end most of a text has. */
export function lineEnd(text: string): "\r\n" | "\n" {
	const both = text.split("\r\n").length - 1;
	return both > (text.split("\n").length - 1) / 2 ? "\r\n" : "\n";
}

export const withEnds = (text: string, end: string) => text.replace(/\r?\n/g, end);

/** The lines of a text; the end of its last line begins no new one. */
export function linesOf(text: string): string[] {
	const lines = text.split(/\r?\n/);
	if (lines.at(-1) === "") lines.pop();
	return lines;
}

/** Lines `from` to `to` (not itself) of the old text became `begin` to `end` of the new one. */
export type Edit = { from: number; to: number; begin: number; end: number };

/** Beyond so many differences the middle is taken as one change: nobody reads it line by line. */
const MOST_STEPS = 1_500;

/** Myers' way to the shortest difference. */
export function compare(old: string[], now: string[]): Edit[] {
	let start = 0;
	while (start < old.length && start < now.length && old[start] === now[start]) start++;
	let [oldEnd, nowEnd] = [old.length, now.length];
	while (oldEnd > start && nowEnd > start && old[oldEnd - 1] === now[nowEnd - 1]) {
		oldEnd--;
		nowEnd--;
	}
	const [n, m] = [oldEnd - start, nowEnd - start];
	if (!n && !m) return [];
	const whole = [{ from: start, to: oldEnd, begin: start, end: nowEnd }];
	if (!n || !m) return whole;
	const most = Math.min(n + m, MOST_STEPS);
	const far = new Int32Array(2 * most + 3);
	const trail: Int32Array[] = [];
	for (let d = 0; d <= most; d++) {
		trail.push(far.slice(most - d, most + d + 3));
		for (let k = -d; k <= d; k += 2) {
			const at = most + 1 + k;
			let x = k === -d || (k !== d && far[at - 1] < far[at + 1]) ? far[at + 1] : far[at - 1] + 1;
			while (x < n && x - k < m && old[start + x] === now[start + x - k]) x++;
			far[at] = x;
			if (x >= n && x - k >= m) return back(trail, d, n, m, start);
		}
	}
	return whole;
}

function back(trail: Int32Array[], steps: number, n: number, m: number, start: number): Edit[] {
	const edits: Edit[] = [];
	let [x, y] = [n, m];
	for (let d = steps; d > 0; d--) {
		const k = x - y;
		// `trail[d]` begins at the diagonal -d - 1.
		const at = (diagonal: number) => trail[d][diagonal + d + 1];
		const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
		const before = down ? at(k + 1) : at(k - 1);
		const [px, py] = [before, before - (down ? k + 1 : k - 1)];
		const [from, begin] = [start + px, start + py];
		const [to, end] = down ? [from, begin + 1] : [from + 1, begin];
		const next = edits[0];
		if (next && next.from === to && next.begin === end) Object.assign(next, { from, begin });
		else edits.unshift({ from, to, begin, end });
		[x, y] = [px, py];
	}
	return edits;
}

const SHOWN = 400; // Lines of a difference: more is nothing to read.

/** How two texts differ, in the unified form without its head; empty when they don't. */
export function diffOf(before: string, after: string, around = 3): string {
	const [old, now] = [linesOf(before), linesOf(after)];
	const out: string[] = [];
	const edits = compare(old, now);
	for (let n = 0; n < edits.length; ) {
		let last = n;
		while (last + 1 < edits.length && edits[last + 1].from - edits[last].to <= 2 * around) last++;
		const from = Math.max(0, edits[n].from - around);
		const to = Math.min(old.length, edits[last].to + around);
		const begin = edits[n].begin - (edits[n].from - from);
		const end = edits[last].end + (to - edits[last].to);
		const place = (at: number, count: number) => `${count ? at + 1 : at}${count === 1 ? "" : `,${count}`}`;
		out.push(`@@ -${place(from, to - from)} +${place(begin, end - begin)} @@`);
		let at = from;
		for (const edit of edits.slice(n, last + 1)) {
			out.push(...old.slice(at, edit.from).map((line) => ` ${line}`), ...old.slice(edit.from, edit.to).map((line) => `-${line}`));
			out.push(...now.slice(edit.begin, edit.end).map((line) => `+${line}`));
			at = edit.to;
		}
		out.push(...old.slice(at, to).map((line) => ` ${line}`));
		n = last + 1;
	}
	return out.length > SHOWN ? `${out.slice(0, SHOWN).join("\n")}\n… ${out.length - SHOWN} more lines` : out.join("\n");
}

export function sizeOf(edits: Edit[]): { added: number; removed: number } {
	const sum = (one: (edit: Edit) => number) => edits.reduce((all, edit) => all + one(edit), 0);
	return { added: sum(({ begin, end }) => end - begin), removed: sum(({ from, to }) => to - from) };
}
