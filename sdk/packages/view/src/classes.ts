/** Class names: joined, chosen by a component's kind, and the later of two that set the same thing wins. */

export type ClassValue =
	| string
	| number
	| bigint
	| boolean
	| null
	| undefined
	| ClassValue[]
	| Record<string, unknown>;

function join(value: ClassValue): string {
	if (!value || value === true) {
		return "";
	}
	if (Array.isArray(value)) {
		return value.map(join).filter(Boolean).join(" ");
	}
	if (typeof value === "object") {
		return Object.keys(value)
			.filter((name) => value[name])
			.join(" ");
	}
	return `${value}`;
}

/** What a class sets, by the first rule it fits. Two classes with the same answer can't both hold. */
const SETS: [RegExp, string][] = [
	[
		/^(block|inline|inline-block|flex|inline-flex|grid|inline-grid|table|contents|hidden|list-item|flow-root)$/,
		"display",
	],
	[/^(static|fixed|absolute|relative|sticky)$/, "position"],
	[/^(visible|invisible|collapse)$/, "visibility"],
	[
		/^(inset-x|inset-y|inset|top|right|bottom|left|start|end|z|order)-(?=[\d[(]|(px|auto|full|first|last|none)$)/,
		"$1",
	],
	[/^(basis|grow|shrink|columns|aspect)(-|$)/, "$1"],
	[/^flex-(row|col)/, "flex-direction"],
	[/^flex-(wrap|nowrap)/, "flex-wrap"],
	[/^flex-(shrink|grow)-/, "$1"],
	[/^flex-(\d|\[|auto$|initial$|none$)/, "flex"],
	[
		/^(grid-cols|grid-rows|grid-flow|auto-cols|auto-rows|col-start|col-end|row-start|row-end|gap-x|gap-y|gap)-/,
		"$1",
	],
	[/^(col|row)-/, "$1"],
	[
		/^(justify-items|justify-self|justify|items|self|content|place-items|place-content|place-self)-/,
		"$1",
	],
	[
		/^([pm][xytrblse]?|space-[xy]|scroll-[mp][xytrbl]?)-(?=[\d[(]|(px|auto|reverse)$)/,
		"$1",
	],
	[/^(min-w|max-w|min-h|max-h|size|w|h)-/, "$1"],
	[/^text-(left|center|right|justify|start|end)$/, "text-align"],
	[/^(truncate|text-ellipsis|text-clip)$/, "text-overflow"],
	[/^text-(wrap|nowrap|balance|pretty)$/, "text-wrap"],
	[
		/^text-(xs|sm|base|lg|xl|\dxl|\[(length:|-?[\d.]+(px|r?em|%|[a-z]{2,4})|calc|clamp|min|max)[^\]]*\]|\(length:[^)]*\))(\/|$)/,
		"font-size",
	],
	[/^text-/, "color"],
	[
		/^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black|\[\d+\])$/,
		"font-weight",
	],
	[/^font-/, "font-family"],
	[
		/^(leading|tracking|indent|align|line-clamp|whitespace|hyphens|list-image|content)-/,
		"$1",
	],
	[/^break-(all|words|normal|keep)$/, "break"],
	[/^wrap-(anywhere|break-word|normal)$/, "wrap"],
	[/^list-(inside|outside)$/, "list-position"],
	[/^list-/, "list-style"],
	[/^(italic|not-italic)$/, "font-style"],
	[/^(underline|overline|line-through|no-underline)$/, "text-decoration"],
	[/^(uppercase|lowercase|capitalize|normal-case)$/, "text-transform"],
	[/^underline-offset-/, "underline-offset"],
	[/^(antialiased|subpixel-antialiased)$/, "smoothing"],
	[/^bg-(fixed|local|scroll)$/, "bg-attachment"],
	[/^bg-(\[length:|cover$|contain$|auto$)/, "bg-size"],
	[/^bg-(clip|origin|blend|repeat)-/, "bg-$1"],
	[
		/^bg-(none|gradient|linear|radial|conic|\[(url|image:|linear-gradient))/,
		"bg-image",
	],
	[/^bg-/, "bg-color"],
	[
		/^(from|via|to|fill|accent|caret|opacity|cursor|resize|appearance|will-change|touch|transition|duration|ease|delay|animate|object|origin|backdrop-blur|blur)(-|$)/,
		"$1",
	],
	[/^pointer-events-/, "pointer-events"],
	[/^select-(none|text|all|auto)$/, "select"],
	[/^scroll-(auto|smooth)$/, "scroll"],
	[/^(overflow-x|overflow-y|overflow|overscroll)-/, "$1"],
	[/^rounded-(tl|tr|bl|br|t|r|b|l|s|e)(-|$)/, "rounded-$1"],
	[/^rounded(-|$)/, "rounded"],
	[/^border-(solid|dashed|dotted|double|hidden|none)$/, "border-style"],
	[/^border-(collapse|separate)$/, "border-collapse"],
	[/^border-([xytrblse])(-\d+|-\[-?[\d.]+(px|r?em)?\])?$/, "border-width-$1"],
	[/^border(-\d+|-\[-?[\d.]+(px|r?em)?\])?$/, "border-width"],
	[/^border-([xytrblse])-/, "border-color-$1"],
	[/^border-/, "border-color"],
	[/^(outline)(-\d+|-\[-?[\d.]+(px|r?em)?\])?$/, "outline-width"],
	[/^outline-(solid|dashed|dotted|double|hidden|none)$/, "outline-style"],
	[/^outline-offset-/, "outline-offset"],
	[/^outline-/, "outline-color"],
	[/^ring(-\d+|-inset|-\[-?[\d.]+(px|r?em)?\])?$/, "ring-width"],
	[/^ring-offset-(\d+)$/, "ring-offset-width"],
	[/^ring-offset-/, "ring-offset-color"],
	[/^ring-/, "ring-color"],
	[/^shadow(-(2?xs|sm|md|lg|xl|2xl|none|inner)|-\[[\d-][^\]]*\])?$/, "shadow"],
	[/^shadow-/, "shadow-color"],
	[/^stroke-(\d+|\[[\d.]+(px)?\])$/, "stroke-width"],
	[/^stroke-/, "stroke"],
	[
		/^-?(rotate|scale-x|scale-y|scale|translate-x|translate-y|translate|skew-x|skew-y)-/,
		"$1",
	],
	[/^(sr-only|not-sr-only)$/, "sr"],
	// A style written out sets what it names: `[direction:rtl]`.
	[/^\[([\w-]+):/, "[$1]"],
];

/** Setting the first also settles the others: `p-2` after `px-4` leaves nothing of it. */
const ALSO: Record<string, string[]> = {
	inset: [
		"inset-x",
		"inset-y",
		"top",
		"right",
		"bottom",
		"left",
		"start",
		"end",
	],
	"inset-x": ["right", "left"],
	"inset-y": ["top", "bottom"],
	flex: ["basis", "grow", "shrink"],
	gap: ["gap-x", "gap-y"],
	size: ["w", "h"],
	overflow: ["overflow-x", "overflow-y"],
	"font-size": ["leading"],
	"line-clamp": ["display", "overflow"],
	translate: ["translate-x", "translate-y"],
	scale: ["scale-x", "scale-y"],
	rounded: ["tl", "tr", "bl", "br", "t", "r", "b", "l", "s", "e"].map(
		(side) => `rounded-${side}`,
	),
	"rounded-t": ["rounded-tl", "rounded-tr"],
	"rounded-r": ["rounded-tr", "rounded-br"],
	"rounded-b": ["rounded-bl", "rounded-br"],
	"rounded-l": ["rounded-tl", "rounded-bl"],
	"border-width": [..."xytrblse"].map((side) => `border-width-${side}`),
	"border-color": [..."xytrblse"].map((side) => `border-color-${side}`),
};
for (const box of ["p", "m"]) {
	ALSO[box] = [..."xytrblse"].map((side) => box + side);
	ALSO[`${box}x`] = [`${box}r`, `${box}l`];
	ALSO[`${box}y`] = [`${box}t`, `${box}b`];
}
for (const kind of ["border-width", "border-color"]) {
	ALSO[`${kind}-x`] = [`${kind}-r`, `${kind}-l`];
	ALSO[`${kind}-y`] = [`${kind}-t`, `${kind}-b`];
}

const known = new Map<string, [when: string, what: string] | null>();

/** `hover:!p-2` sets `p`, when `hover` and `!`. */
function meaning(name: string): [when: string, what: string] | null {
	let found = known.get(name);
	if (found === undefined) {
		const parts = name.match(/(?:\[[^\]]*\]|\([^)]*\)|[^:[(])+/g) ?? [name];
		let last = parts.pop() ?? "";
		const strong = last.startsWith("!") || last.endsWith("!");
		last = last.replace(/^!|!$/g, "");
		const rule = SETS.find(
			([form]) => form.test(last) || form.test(last.replace(/^-/, "")),
		);
		const what = rule && last.replace(/^-/, "").match(rule[0]);
		found = what
			? [
					`${parts.sort().join(":")}${strong ? "!" : ""}`,
					rule[1].replace("$1", what[1]),
				]
			: null;
		known.set(name, found);
	}
	return found;
}

const done = new Map<string, string>();

export function cn(...values: ClassValue[]): string {
	const names = join(values);
	let result = done.get(names);
	if (result === undefined) {
		const settled = new Set<string>();
		const kept: string[] = [];
		for (const name of names.split(/\s+/).filter(Boolean).reverse()) {
			const [when, what] = meaning(name) ?? [];
			if (what !== undefined) {
				if (settled.has(`${when} ${what}`)) {
					continue;
				}
				for (const each of [what, ...(ALSO[what] ?? [])]) {
					settled.add(`${when} ${each}`);
				}
			}
			kept.push(name);
		}
		result = kept.reverse().join(" ");
		if (done.size > 2000) {
			done.clear();
		}
		done.set(names, result);
	}
	return result;
}

type Kinds = Record<string, Record<string, string>>;
type Chosen<K extends Kinds> = {
	[N in keyof K]?:
		| (K[N] extends { true: string } ? boolean : never)
		| keyof K[N]
		| null;
};

/** The classes of a component that comes in several kinds: `kinds("a", { variants: { size: { big: "b" } } })({ size: "big" })`. */
export function kinds<K extends Kinds>(
	base: string,
	options?: { variants?: K; defaultVariants?: Chosen<K> },
) {
	return (chosen?: Chosen<K> & { className?: ClassValue }): string => {
		const names = [base];
		for (const kind in options?.variants) {
			const value = chosen?.[kind] ?? options?.defaultVariants?.[kind];
			if (value != null) {
				names.push(options?.variants?.[kind][`${value as string}`] ?? "");
			}
		}
		return join([...names, chosen?.className]);
	};
}

export type KindsOf<C extends (chosen?: any) => string> = Omit<
	NonNullable<Parameters<C>[0]>,
	"className"
>;
