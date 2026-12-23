/**
 * The terminal: lines that are out for good and scroll away, and below them a few live rows that are drawn anew: what is being
 * written, what runs, and the box. Nothing takes the whole screen, so what was said stays in the terminal's own history.
 */

import { Box } from "./box";
import { type Key, Keys } from "./keys";
import { columns, cut, oneLine, paint, type Span } from "./text";

export interface Live { rows: string[]; cursor: [row: number, column: number] | null }

/** What is drawn below the lines and has the keys. The last one shown has both; of the first, `above` stays to be seen. */
export interface View {
	above?(width: number): string[];
	draw(width: number, height: number): Live;
	key(key: Key): void;
}

/** What it needs of `process.stdin` and `process.stdout`. */
interface Stream { isTTY?: boolean; on(event: string, hear: (...given: any[]) => void): unknown; off(event: string, hear: (...given: any[]) => void): unknown }
export interface Input extends Stream { setEncoding(encoding: "utf8"): unknown; resume(): unknown; pause(): unknown; setRawMode?(on: boolean): unknown }
export interface Output extends Stream { columns?: number; rows?: number; write(text: string): unknown }

const FRAME = 25;
const SGR = /\x1b\[[\d;]*m/g;

export class Terminal {
	#views: View[] = [];
	#lines = "";
	#timer: NodeJS.Timeout | undefined;
	/** The width of each live row that is on the screen, and where the cursor stands in them. */
	#drawn: number[] = [];
	#cursor: [number, number] = [0, 0];
	#on = false;
	/** When the last key was pressed. */
	touched = 0;
	#keys = new Keys((key) => {
		this.touched = Date.now();
		if (key.name === "redraw") {
			this.#erase();
			this.#write("\x1b[2J\x1b[H");
		} else if (key.name === "suspend") this.#suspend();
		else this.#views.at(-1)?.key(key);
	});
	#feed = (text: string) => {
		this.#keys.feed(text);
		this.#flush();
	};

	constructor(private readonly input: Input, private readonly output: Output) {}

	get width() { return Math.max(20, this.output.columns ?? 80); }
	get height() { return Math.max(5, this.output.rows ?? 24); }

	open(): void {
		this.#on = true;
		this.input.setEncoding("utf8");
		this.input.setRawMode?.(true);
		this.input.on("data", this.#feed);
		this.input.resume();
		this.output.on("resize", this.draw);
		this.#write("\x1b[22;0t\x1b[?2004h");
		this.draw();
	}

	/** Leaves the terminal as it was, with all lines out. */
	close(): void {
		if (!this.#on) return;
		this.#on = false;
		clearTimeout(this.#timer);
		this.#write(`${this.#erase()}${this.#lines}\x1b[?2004l\x1b[?25h\x1b[23;0t`);
		this.#lines = "";
		this.input.off("data", this.#feed);
		this.output.off("resize", this.draw);
		this.input.setRawMode?.(false);
		this.input.pause();
	}

	/** Lines that stay. */
	print(...lines: string[]): void {
		if (!lines.length) return;
		this.#lines += `${lines.join("\n")}\n`;
		if (this.#on) return this.draw();
		this.#write(this.#lines);
		this.#lines = "";
	}

	/** The live rows have changed. Many changes in a short time are drawn once. */
	draw = (): void => {
		if (this.#on) this.#timer ??= setTimeout(() => this.#flush(), FRAME);
	};

	/** Shows a view on top of the others until the function it returns is called. */
	show(view: View): () => void {
		this.#views.push(view);
		this.draw();
		return () => {
			this.#views = this.#views.filter((other) => other !== view);
			this.draw();
		};
	}

	/** The name of the terminal's window or tab. */
	title(text: string): void {
		if (this.#on) this.#write(`\x1b]0;${oneLine(text).slice(0, 80)}\x07`);
	}

	bell(): void {
		if (this.#on) this.#write("\x07");
	}

	#write(text: string): void {
		this.output.write(text);
	}

	/** Back to where the live rows begin, and all from there on gone. A terminal made narrower has broken the rows anew. */
	#erase(): string {
		const { width } = this;
		const [row, column] = this.#cursor;
		const above = this.#drawn.slice(0, row).reduce((sum, wide) => sum + Math.max(1, Math.ceil(wide / width)), Math.floor(column / width));
		this.#drawn = [];
		this.#cursor = [0, 0];
		return `\r${above ? `\x1b[${above}A` : ""}\x1b[J`;
	}

	#flush(): void {
		clearTimeout(this.#timer);
		this.#timer = undefined;
		if (!this.#on) return;
		const { width, height } = this;
		const view = this.#views.at(-1);
		const live = view?.draw(width, height) ?? { rows: [], cursor: null };
		// The box and what is asked count more than what is above them, when not all has room.
		const all = this.#views[0]?.above?.(width) ?? [];
		const above = all.slice(Math.max(0, all.length - Math.max(0, height - 1 - live.rows.length)));
		const spare = Math.max(0, live.rows.length - (height - 1));
		const rows = [...above, ...live.rows.slice(spare)];
		const cursor: [number, number] = live.cursor ? [Math.max(0, above.length + live.cursor[0] - spare), live.cursor[1]] : [Math.max(0, rows.length - 1), 0];
		// Drawn at once where the terminal knows how, and without the cursor running about.
		let out = `\x1b[?2026h\x1b[?25l${this.#erase()}${this.#lines}${rows.join("\n")}`;
		const up = rows.length - 1 - cursor[0];
		out += `${up > 0 ? `\x1b[${up}A` : ""}\r${cursor[1] ? `\x1b[${cursor[1]}C` : ""}${live.cursor ? "\x1b[?25h" : ""}\x1b[?2026l`;
		this.#lines = "";
		this.#drawn = rows.map((row) => columns(row.replace(SGR, "")));
		this.#cursor = cursor;
		this.#write(out);
	}

	/** Ctrl+Z, where the system has it. */
	#suspend(): void {
		if (process.platform === "win32") return;
		this.close();
		process.once("SIGCONT", () => this.open());
		process.kill(process.pid, "SIGTSTP");
	}
}

/** One row of the live part: never wider than the terminal, or it would take two. */
export const fit = (spans: Span[], width: number) => cut(spans, width - 1).map(([style, text]) => paint(style, text)).join("");

export interface Choice<T> { label: string; about?: string; value: T }

/** Lets the user choose from a list: by typing a part of a name, the arrows and Enter. Null: none, by Escape. */
export function choose<T>(terminal: Terminal, title: string, choices: Choice<T>[]): Promise<T | null> {
	return new Promise((done) => {
		const box = new Box();
		let at = 0;
		const found = () => {
			const words = box.text.toLowerCase().split(/\s+/).filter(Boolean);
			return choices.filter(({ label, about }) => words.every((word) => `${label} ${about ?? ""}`.toLowerCase().includes(word)));
		};
		const end = (value: T | null) => {
			close();
			done(value);
		};
		const close = terminal.show({
			draw(width, height) {
				const rows = found();
				const most = Math.max(3, Math.min(12, height - 5));
				at = Math.max(0, Math.min(at, rows.length - 1));
				const first = Math.max(0, Math.min(at - (most >> 1), rows.length - most));
				const typed = box.draw(width, "a part of its name");
				const wide = Math.min(width >> 1, Math.max(0, ...rows.map(({ label }) => columns(oneLine(label)))));
				const list = rows.slice(first, first + most).map(({ label, about }, index) => {
					const now = first + index === at;
					const [name] = cut([["", oneLine(label)]], wide);
					const space = " ".repeat(Math.max(0, wide - columns(name?.[1] ?? "")) + 2);
					return fit([[now ? "good" : "", `${now ? "›" : " "} ${name?.[1] ?? ""}${space}`], ["quiet", oneLine(about ?? "")]], width);
				});
				const more = rows.length > most ? `, ${at + 1} of ${rows.length}` : "";
				const help = fit([["strong", title], ["quiet", `  Enter takes it, Esc leaves${more}`]], width);
				return { rows: [help, ...(list.length ? list : [fit([["quiet", "  Nothing has this name."]], width)]), ...typed.rows], cursor: [1 + Math.max(1, list.length) + typed.cursor[0], typed.cursor[1]] };
			},
			key(key) {
				const step = { up: -1, down: 1, pageUp: -10, pageDown: 10 }[key.name as string];
				if (step) at += step;
				else if (key.name === "enter") {
					const row = found()[at];
					if (row) end(row.value);
				} else if (key.name === "escape" || key.name === "interrupt") end(null);
				else if (key.name !== "newline" && box.key(key)) at = 0;
			},
		});
	});
}

/** Asks for one line. Null: Escape. `secret`: only dots are shown. */
export function enter(terminal: Terminal, title: string, options: { help?: string; secret?: boolean; text?: string } = {}): Promise<string | null> {
	return new Promise((done) => {
		const box = new Box(options.secret);
		box.set(options.text ?? "");
		const end = (value: string | null) => {
			close();
			done(value);
		};
		const close = terminal.show({
			draw(width) {
				const typed = box.draw(width);
				const head = fit([["strong", title], ["quiet", `  ${options.help ?? "Enter takes it, Esc leaves"}`]], width);
				return { rows: [head, ...typed.rows], cursor: [1 + typed.cursor[0], typed.cursor[1]] };
			},
			key(key) {
				if (key.name === "enter") end(box.text.trim());
				else if (key.name === "escape" || key.name === "interrupt") end(null);
				else box.key(key);
			},
		});
	});
}
