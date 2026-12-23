/** What the terminal sends for the keys, read into names. */

export type KeyName =
	| "text" | "paste" | "enter" | "newline" | "escape" | "tab" | "backTab" | "up" | "down" | "left" | "right" | "home" | "end" | "pageUp"
	| "pageDown" | "wordLeft" | "wordRight" | "back" | "delete" | "backWord" | "deleteWord" | "toStart" | "toEnd" | "interrupt" | "endOfInput" | "redraw" | "suspend";
export type Key = { name: KeyName; text: string };

const NAMES: Partial<Record<KeyName, string[]>> = {
	enter: ["\r"], tab: ["\t"], backTab: ["\x1b[Z"],
	// Ctrl+J, Alt+Enter, and Shift+Enter where the terminal tells it apart.
	newline: ["\n", "\x1b\r", "\x1b\n", "\x1b[13;2u", "\x1b[27;2;13~"],
	up: ["\x1b[A", "\x1bOA"], down: ["\x1b[B", "\x1bOB"], right: ["\x1b[C", "\x1bOC"], left: ["\x1b[D", "\x1bOD"],
	home: ["\x1b[H", "\x1bOH", "\x1b[1~", "\x1b[7~", "\x01"], end: ["\x1b[F", "\x1bOF", "\x1b[4~", "\x1b[8~", "\x05"],
	pageUp: ["\x1b[5~"], pageDown: ["\x1b[6~"],
	wordLeft: ["\x1b[1;5D", "\x1b[1;3D", "\x1bb"], wordRight: ["\x1b[1;5C", "\x1b[1;3C", "\x1bf"],
	back: ["\x7f", "\b"], delete: ["\x1b[3~"], backWord: ["\x17", "\x1b\x7f", "\x1b\b"], deleteWord: ["\x1b[3;5~", "\x1b[3;3~", "\x1bd"],
	toStart: ["\x15"], toEnd: ["\x0b"], interrupt: ["\x03"], endOfInput: ["\x04"], redraw: ["\x0c"], suspend: ["\x1a"],
};
const BY_CODE = new Map(Object.entries(NAMES).flatMap(([name, codes]) => codes.map((code) => [code, name as KeyName] as const)));

const SEQUENCE = /^\x1b(?:\[[0-?]*[ -/]*[@-~]|O[A-Za-z]|[^[O\x1b])/u;
const PASTE = "\x1b[200~";
const PASTE_END = "\x1b[201~";
/** A lone Escape and the first byte of an arrow key look the same: the rest of a key comes within this time. */
const REST_OF_KEY = 40;

export class Keys {
	#rest = "";
	#pasting = false;
	#timer: NodeJS.Timeout | undefined;
	constructor(private readonly give: (key: Key) => void) {}

	feed(chunk: string): void {
		clearTimeout(this.#timer);
		this.#rest += chunk;
		let lines = false;
		while (this.#rest) {
			if (this.#pasting) {
				const end = this.#rest.indexOf(PASTE_END);
				if (end < 0) return;
				this.#pasting = false;
				this.#take("paste", end);
				this.#rest = this.#rest.slice(PASTE_END.length);
			} else if (this.#rest.startsWith(PASTE)) {
				this.#pasting = true;
				this.#rest = this.#rest.slice(PASTE.length);
			} else if (this.#rest[0] === "\x1b") {
				const code = SEQUENCE.exec(this.#rest)?.[0];
				if (!code && this.#rest[1] !== "\x1b") {
					this.#timer = setTimeout(() => this.#take("escape", this.#rest.length), REST_OF_KEY);
					return;
				}
				this.#take(code ? BY_CODE.get(code) : "escape", code?.length ?? 1);
			} else if (this.#rest[0] < " " || this.#rest[0] === "\x7f") {
				// A terminal that doesn't mark what is pasted sends its lines as so many Enters: with more in one go, it is no key.
				const inPaste: boolean = this.#rest[0] === "\r" && (lines || this.#rest.length > 1);
				lines ||= inPaste;
				this.#take(inPaste ? "newline" : BY_CODE.get(this.#rest[0]), inPaste && this.#rest[1] === "\n" ? 2 : 1);
			} else {
				this.#take("text", /^[^\x00-\x1f\x7f]+/.exec(this.#rest)![0].length);
			}
		}
	}

	#take(name: KeyName | undefined, length: number): void {
		const text = this.#rest.slice(0, length);
		this.#rest = this.#rest.slice(length);
		if (name) this.give({ name, text });
	}
}
