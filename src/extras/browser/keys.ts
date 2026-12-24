/** The keys of a keyboard, as a page knows them (`key`, `code`) and as Windows numbers them, which DevTools wants for all systems. */

export const ALT = 1;
export const CONTROL = 2;
export const META = 4;
export const SHIFT = 8;

const NAMED: Record<string, number> = {
	Backspace: 8, Tab: 9, Enter: 13, Shift: 16, Control: 17, Alt: 18, Pause: 19, CapsLock: 20, Escape: 27, PageUp: 33, PageDown: 34, End: 35, Home: 36,
	ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Insert: 45, Delete: 46, Meta: 91, ContextMenu: 93,
	...Object.fromEntries(Array.from({ length: 12 }, (_, n) => [`F${n + 1}`, 112 + n])),
};
const SIGNS: Record<string, number> = {
	Semicolon: 186, Equal: 187, Comma: 188, Minus: 189, Period: 190, Slash: 191, Backquote: 192, BracketLeft: 219, Backslash: 220, BracketRight: 221,
	Quote: 222, Space: 32, NumpadMultiply: 106, NumpadAdd: 107, NumpadSubtract: 109, NumpadDecimal: 110, NumpadDivide: 111,
};
const SAME: Record<string, string> = {
	return: "Enter", esc: "Escape", del: "Delete", ctrl: "Control", cmd: "Meta", command: "Meta", win: "Meta", option: "Alt", up: "ArrowUp", down: "ArrowDown",
	left: "ArrowLeft", right: "ArrowRight", space: " ",
};
const HELD: Record<string, number> = { Alt: ALT, Control: CONTROL, Meta: META, Shift: SHIFT };

/** The parameters of `Input.dispatchKeyEvent`. With Control or Alt held a letter is a command, not text; both together are AltGr. */
export function keyEvent(what: "down" | "up", key: string, code: string, keys: number) {
	const letter = /^(?:Key([A-Z])|(?:Digit|Numpad)(\d))$/.exec(code);
	const number = NAMED[key] ?? SIGNS[code] ?? (letter?.[1] ?? letter?.[2] ?? "").charCodeAt(0);
	const command = keys & META || (keys & (ALT | CONTROL)) % 3 !== 0;
	const text = key === "Enter" ? "\r" : [...key].length === 1 && !command ? key : "";
	return {
		type: what === "up" ? "keyUp" : text ? "keyDown" : "rawKeyDown", key, code, modifiers: keys, windowsVirtualKeyCode: number || 0,
		...(what === "down" && text && { text }),
	};
}

/** The events of "Enter" or "Control+Shift+K". */
export function press(combination: string): ReturnType<typeof keyEvent>[] {
	const names = combination.trim().split(/\s*\+\s*(?=.)/).map((name) => {
		const known = [...Object.keys(NAMED)].find((known) => known.toLowerCase() === name.toLowerCase());
		return SAME[name.toLowerCase()] ?? known ?? name;
	});
	const key = names.pop() ?? "";
	const wrong = names.find((name) => !HELD[name]) ?? ([...key].length === 1 || NAMED[key] ? undefined : key);
	if (wrong !== undefined) {
		throw new Error(`There is no key "${wrong}". Name one as Enter, Tab, Escape, ArrowDown, F5, a letter, or several as Control+A.`);
	}
	let keys = 0;
	const down = names.map((name) => keyEvent("down", name, `${name}Left`, (keys |= HELD[name])));
	const code = /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key === " " ? "Space" : NAMED[key] ? key : "";
	const typed = keys & SHIFT ? key : [...key].length === 1 && keys ? key.toLowerCase() : key;
	const up = names.reverse().map((name) => keyEvent("up", name, `${name}Left`, (keys &= ~HELD[name])));
	const held = names.reduce((sum, name) => sum | HELD[name], 0);
	return [...down, keyEvent("down", typed, code, held), keyEvent("up", typed, code, held), ...up];
}
