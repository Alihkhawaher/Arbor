/**
 * Pictures of the demo's screens, drawn by the installed Edge or Chrome without a window.
 * bun src/testing/pictures.ts [part of a picture's name], into .tools/look/.
 */
import { join } from "node:path";
import { Browser, buildDemo } from "./browser";

const OUT = join(import.meta.dirname, "../../.tools/look");
const SIZES = { wide: [900, 800], narrow: [300, 800], big: [900, 800] } as const;
const SCREENS = ["chat", "busy", "question", "answer", "arabic", "new", "first", "settings", "chats", "parts"];
/** Opened first, then photographed. */
const OPENED: Record<string, (browser: Browser) => Promise<void>> = {
	menu: (browser) => browser.click(".mine", "right"),
	model: (browser) => browser.click(".choice[role=combobox]"),
	delete: (browser) => browser.click(".button.risky"),
};
const on: Record<string, string> = { menu: "chat", model: "chat", delete: "parts" };

const only = process.argv[2] ?? "";
type Size = keyof typeof SIZES;
const wanted: [screen: string, theme: string, size: Size][] = [];
for (const screen of [...SCREENS, ...Object.keys(OPENED)]) {
	for (const theme of ["code-light", "code-dark", "contrast"]) {
		wanted.push([screen, theme, "wide"], [screen, theme, "narrow"]);
	}
	wanted.push([screen, "light", "big"], [screen, "dark", "big"]);
}
for (const theme of ["contrast-light", "solarized", "purple"]) {
	wanted.push(["chat", theme, "wide"], ["answer", theme, "wide"]);
}
const list = wanted.filter((each) => nameOf(...each).includes(only));
const address = await buildDemo(OUT);
let count = 0;

function nameOf(screen: string, theme: string, size: Size): string {
	return `${screen}-${size}-${theme}`;
}

/** Takes one after the other until none is left; three do so side by side. */
async function work(): Promise<void> {
	const browser = await Browser.start();
	await browser.prefer({ "prefers-reduced-motion": "reduce" });
	while (count < list.length) {
		const at = count++;
		const [screen, theme, size] = list[at];
		const [width, height] = SIZES[size];
		await browser.size(width, height, size === "big" ? 1.5 : 1);
		await browser.open(`${address}?${at}#${on[screen] ?? screen},${theme},${size === "narrow" ? "side" : "editor"}`);
		await OPENED[screen]?.(browser);
		await browser.picture(join(OUT, `${nameOf(screen, theme, size)}.png`));
	}
	if (browser.complaints.length) {
		console.log(browser.complaints.join("\n"));
	}
	await browser.close();
}
await Promise.all([work(), work(), work()]);
console.log(`${list.length} pictures in ${OUT}`);
