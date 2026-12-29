/**
 * Readable in every theme. look.css mixes the colours of what is written from the theme's ground and text; here each is
 * moved, as little as it takes, until it has 4.5 : 1 on every ground it stands on.
 */

export type Color = [red: number, green: number, blue: number];

/** What is written, and what it is written on. In this order: the grounds are mixed from --text. */
const WRITTEN: [name: string, grounds: string][] = [
	["text", "ground raised hover field soft wait-ground add del"],
	["quiet", "ground raised hover field wait-ground"],
	["faint", "ground raised hover field"],
	["accent", "ground raised hover field soft wait-ground add inline-ground"],
	["inline", "inline-ground"],
	["wait", "ground raised hover field wait-ground"],
	["fail", "ground raised hover field del"],
	["on", "accent"],
	["code-word", "raised add del wait-ground"],
	["code-string", "raised add del wait-ground"],
	["code-number", "raised add del wait-ground"],
	["code-name", "raised add del wait-ground"],
	["code-remark", "raised add del wait-ground"],
];
const ENOUGH = 4.5;

function light([red, green, blue]: Color): number {
	const part = (value: number) => {
		const share = value / 255;
		return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * part(red) + 0.7152 * part(green) + 0.0722 * part(blue);
}

/** From 1, the same, to 21, black on white. */
export function contrast(one: Color, other: Color): number {
	const [low, high] = [light(one), light(other)].sort((a, b) => a - b);
	return (high + 0.05) / (low + 0.05);
}

const toward = (from: Color, to: Color, share: number) =>
	from.map((value, at) => Math.round(value + (to[at] - value) * share)) as Color;

/** The colour, or the nearest one to it, towards white or black, that can be read on all these grounds. */
export function fit(color: Color, grounds: Color[], enough = ENOUGH): Color {
	const worst = (tried: Color) => Math.min(...grounds.map((ground) => contrast(tried, ground)));
	let best = color;
	for (let step = 0; step <= 25; step++) {
		for (const end of [[255, 255, 255] as Color, [0, 0, 0] as Color]) {
			const tried = toward(color, end, step / 25);
			if (worst(tried) >= enough) {
				return tried;
			}
			if (worst(tried) > worst(best)) {
				best = tried;
			}
		}
	}
	return best;
}

/** What the page makes of a colour: `rgb(1, 2, 3)`, or `color(srgb 0.1 0.2 0.3)` for a mixed one. */
export function readColor(text: string): Color {
	const [red, green, blue] = (text.replace(/^\w+\((srgb)?/, "").match(/-?[\d.]+(e-?\d+)?/g) ?? []).map(Number);
	const scale = text.startsWith("color(") ? 255 : 1;
	return [red * scale, green * scale, blue * scale];
}

export function fitLook(): void {
	const { body } = document;
	for (const [name] of WRITTEN) {
		body.style.removeProperty(`--${name}`);
	}
	const probe = body.appendChild(document.createElement("i"));
	const read = (name: string) => {
		probe.style.color = `var(--${name})`;
		return readColor(getComputedStyle(probe).color);
	};
	for (const [name, grounds] of WRITTEN) {
		const is = read(name);
		const fitted = fit(is, grounds.split(" ").map(read));
		if (fitted.some((value, at) => Math.abs(value - is[at]) >= 1)) {
			body.style.setProperty(`--${name}`, `rgb(${fitted.join(" ")})`);
		}
	}
	probe.remove();
}

/** Fits the colours now and whenever the theme changes. */
export function watchLook(): () => void {
	const watch = new MutationObserver(fitLook);
	const dark = matchMedia("(prefers-color-scheme: dark)");
	fitLook();
	// VS Code tells of a new theme by the body's class, and of its colours by the root's style.
	watch.observe(document.body, { attributeFilter: ["class", "data-look", "data-place"] });
	watch.observe(document.documentElement, { attributeFilter: ["style"] });
	dark.addEventListener("change", fitLook);
	return () => {
		watch.disconnect();
		dark.removeEventListener("change", fitLook);
	};
}
