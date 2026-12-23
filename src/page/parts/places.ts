/** Where each row of a long list is: heights that are known, a guess for the others. */
export class Heights {
	private keys: string[] = [];
	private readonly at = new Map<string, number>();
	private readonly known = new Map<string, number>();
	/** `tops[i]`: where row i begins; the last one is where the list ends. Right up to `valid`. */
	private tops = new Float64Array(1);
	private valid = 0;

	constructor(private readonly guess: number) {}

	get count(): number {
		return this.keys.length;
	}
	get total(): number {
		return this.top(this.count);
	}

	/** The rows as they are now. Those with a key that was there before keep their height, also when they come back. */
	setKeys(keys: string[]): void {
		let same = 0;
		while (same < keys.length && keys[same] === this.keys[same]) {
			same++;
		}
		for (let index = same; index < this.keys.length; index++) {
			this.at.delete(this.keys[index]);
		}
		for (let index = same; index < keys.length; index++) {
			this.at.set(keys[index], index);
		}
		this.keys = keys;
		this.valid = Math.min(this.valid, same);
		if (this.tops.length <= keys.length) {
			const more = new Float64Array(Math.ceil(keys.length * 1.5) + 64);
			more.set(this.tops);
			this.tops = more;
		}
	}

	/** True when that is news. */
	setHeight(key: string, height: number): boolean {
		const index = this.at.get(key);
		if (index === undefined || this.known.get(key) === height) {
			return false;
		}
		this.known.set(key, height);
		this.valid = Math.min(this.valid, index);
		return true;
	}

	top(index: number): number {
		for (; this.valid < index; this.valid++) {
			this.tops[this.valid + 1] = this.tops[this.valid] + (this.known.get(this.keys[this.valid]) ?? this.guess);
		}
		return this.tops[index];
	}

	/** The row at this height of the list; the first or last one beyond its ends. */
	find(y: number): number {
		let low = 0;
		let high = this.count - 1;
		this.top(this.count);
		while (low < high) {
			const middle = (low + high + 1) >> 1;
			if (this.tops[middle] <= y) {
				low = middle;
			} else {
				high = middle - 1;
			}
		}
		return Math.max(0, low);
	}

	key(index: number): string {
		return this.keys[index];
	}
	index(key: string): number {
		return this.at.get(key) ?? -1;
	}
}

interface Box {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

/** Under the anchor, or over it where there is more room; never over the page's edge. */
export function placeBeside(
	anchor: Box,
	size: { width: number; height: number },
	room: { width: number; height: number },
	end = false,
	gap = 4,
): { left: number; top: number } {
	const left = end ? anchor.right - size.width : anchor.left;
	const below = room.height - anchor.bottom;
	const over = size.height + gap > below && anchor.top > below;
	const top = over ? anchor.top - size.height - gap : anchor.bottom + gap;
	const inside = (at: number, own: number, all: number) => Math.max(8, Math.min(at, all - own - 8));
	return { left: inside(left, size.width, room.width), top: inside(top, size.height, room.height) };
}
