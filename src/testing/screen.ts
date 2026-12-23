import { EventEmitter } from "node:events";

/** A terminal in memory: it takes what a program writes, does what the steering in it says, and has the lines a user would see. */
export class MadeUpScreen extends EventEmitter {
	isTTY = true;
	lines: string[][] = [[]];
	row = 0;
	column = 0;
	raw = false;
	/** All that was written, as it came. */
	written = "";
	readonly input = Object.assign(new EventEmitter(), {
		isTTY: true, setEncoding: () => {}, resume: () => {}, pause: () => {}, setRawMode: (on: boolean) => void (this.raw = on),
	});
	constructor(public columns = 80, public rows = 24) { super(); }

	/** The first line that is on the screen; those before have scrolled away and can't be reached. */
	get #top() { return Math.max(0, this.lines.length - this.rows); }
	get text(): string { return this.lines.map((line) => line.join("").trimEnd()).join("\n").trimEnd(); }

	press(...keys: string[]): void {
		for (const key of keys) this.input.emit("data", key);
	}

	/** Until the text is there. */
	async shows(wanted: string | RegExp, within = 1500): Promise<void> {
		const end = Date.now() + within;
		while (!(typeof wanted === "string" ? this.text.includes(wanted) : wanted.test(this.text))) {
			if (Date.now() > end) throw new Error(`The screen doesn't show ${wanted}:\n${this.text}`);
			await new Promise((done) => setTimeout(done, 5));
		}
	}

	write = (text: string): boolean => {
		this.written += text;
		for (const [part, number, letter] of text.matchAll(/\x1b\[(\?[\d;]*|[\d;]*)([A-Za-z])|\x1b\][^\x07]*\x07|[^\x1b]/gu)) {
			if (letter) this.#steer(number, letter);
			else if (part === "\n") this.#down();
			else if (part === "\r") this.column = 0;
			else if (part >= " " && part[0] !== "\x1b") this.#put(part);
		}
		return true;
	};

	#down() {
		this.column = 0;
		if (++this.row === this.lines.length) this.lines.push([]);
	}

	#put(letter: string) {
		if (this.column >= this.columns) this.#down();
		const line = this.lines[this.row];
		while (line.length < this.column) line.push(" ");
		line[this.column++] = letter;
	}

	#steer(number: string, letter: string) {
		const by = Number(number) || 1;
		if (letter === "A") this.row = Math.max(this.#top, this.row - by);
		else if (letter === "C") this.column += by;
		else if (letter === "H") {
			const [row = 1, column = 1] = number.split(";").map(Number);
			this.row = this.#top + (row || 1) - 1;
			this.column = (column || 1) - 1;
			while (this.lines.length <= this.row) this.lines.push([]);
		} else if (letter === "K") this.lines[this.row].length = Math.min(this.column, this.lines[this.row].length);
		else if (letter === "J" && number === "2") this.lines = this.lines.slice(0, this.#top).concat([[]]);
		else if (letter === "J") {
			this.lines.length = this.row + 1;
			this.lines[this.row].length = this.column;
		} else if (!["m", "h", "l", "t"].includes(letter)) throw new Error(`The made-up terminal doesn't know ${letter}.`);
	}
}
