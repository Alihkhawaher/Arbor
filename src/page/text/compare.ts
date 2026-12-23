/** What changed between two texts, line by line. */

export interface Line {
	kind: "same" | "added" | "removed";
	/** Its number in the old text, and in the new one. */
	old: number;
	now: number;
	text: string;
}
/** Lines that are the same and not shown. */
export interface Hidden {
	kind: "hidden";
	lines: Line[];
}

/** With more differences than this the texts have nothing to do with each other: all out, all in. */
const MOST = 1000;

/** The shortest way from one to the other (Myers 1986): which lines of `a` stay, as pairs of indexes. */
function common(a: string[], b: string[]): [number, number][] {
	const most = Math.min(MOST, a.length + b.length);
	const ends = new Int32Array(2 * most + 3);
	const trace: Int32Array[] = [];
	const middle = most + 1;
	for (let steps = 0; steps <= most; steps++) {
		trace.push(ends.slice(middle - steps - 1, middle + steps + 2));
		for (let k = -steps; k <= steps; k += 2) {
			const down = k === -steps || (k !== steps && ends[middle + k - 1] < ends[middle + k + 1]);
			let x = down ? ends[middle + k + 1] : ends[middle + k - 1] + 1;
			while (x < a.length && x - k < b.length && a[x] === b[x - k]) {
				x++;
			}
			ends[middle + k] = x;
			if (x >= a.length && x - k >= b.length) {
				return back(trace, a.length, b.length);
			}
		}
	}
	return [];
}

function back(trace: Int32Array[], x: number, y: number): [number, number][] {
	const pairs: [number, number][] = [];
	for (let steps = trace.length - 1; steps >= 0; steps--) {
		const ends = trace[steps];
		const k = x - y;
		const at = (which: number) => ends[which + steps + 1];
		const before = k === -steps || (k !== steps && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
		const oldX = steps ? at(before) : 0;
		const oldY = steps ? oldX - before : 0;
		while (x > oldX && y > oldY) {
			pairs.push([--x, --y]);
		}
		x = oldX;
		y = oldY;
	}
	return pairs.reverse();
}

/** `from`: the number of the first line, for a piece out of a file. */
export function compare(before: string, after: string, from = 1): Line[] {
	const split = (text: string) => (text ? text.replace(/\r?\n$/, "").split(/\r?\n/) : []);
	const [a, b] = [split(before), split(after)];
	let head = 0;
	while (head < a.length && head < b.length && a[head] === b[head]) {
		head++;
	}
	let tail = 0;
	while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) {
		tail++;
	}
	const lines: Line[] = [];
	let [x, y] = [0, 0];
	const add = (kind: Line["kind"]) => {
		lines.push({ kind, old: x + from, now: y + from, text: kind === "added" ? b[y] : a[x] });
		x += kind === "added" ? 0 : 1;
		y += kind === "removed" ? 0 : 1;
	};
	const until = (toX: number, toY: number) => {
		while (x < toX) {
			add("removed");
		}
		while (y < toY) {
			add("added");
		}
	};
	while (x < head) {
		add("same");
	}
	for (const [atX, atY] of common(a.slice(head, a.length - tail), b.slice(head, b.length - tail))) {
		until(atX + head, atY + head);
		add("same");
	}
	until(a.length - tail, b.length - tail);
	while (x < a.length) {
		add("same");
	}
	return lines;
}

export const count = (lines: Line[]): { added: number; removed: number } => ({
	added: lines.filter(({ kind }) => kind === "added").length,
	removed: lines.filter(({ kind }) => kind === "removed").length,
});

/** The changes with a few lines around each; the rest in one piece that can be opened. */
export function fold(lines: Line[], around = 3): (Line | Hidden)[] {
	const near = new Uint8Array(lines.length);
	lines.forEach(({ kind }, index) => {
		if (kind !== "same") {
			near.fill(1, Math.max(0, index - around), index + around + 1);
		}
	});
	const list: (Line | Hidden)[] = [];
	for (let index = 0; index < lines.length; index++) {
		if (near[index]) {
			list.push(lines[index]);
			continue;
		}
		let end = index;
		while (end < lines.length && !near[end]) {
			end++;
		}
		// A line that says "1 line" is no shorter than the line.
		list.push(...(end - index > 1 ? [{ kind: "hidden" as const, lines: lines.slice(index, end) }] : [lines[index]]));
		index = end - 1;
	}
	return list;
}
