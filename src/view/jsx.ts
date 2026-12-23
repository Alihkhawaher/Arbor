/** What may stand in JSX. The names are the page's own properties (`className`, `tabIndex`), handlers begin with "on". */

import type { ViewElement } from "./element";

/** An event as a handler gets it: the page's own, with the element whose handler it is. */
export type Happening<E = Event, D = Element> = Omit<E, "currentTarget" | "target"> & {
	readonly currentTarget: D;
	readonly target: any;
	readonly nativeEvent: E;
};
type On<E, D> = (event: Happening<E, D>) => void;

/** Numbers are pixels where a unit is needed. */
export type Style = { [K in keyof CSSStyleDeclaration]?: string | number } & { [own: `--${string}`]: string | number };

type Kinds<D> = {
	[K in "Click" | "DoubleClick" | "ContextMenu" | "MouseDown" | "MouseUp" | "MouseMove" | "MouseEnter" | "MouseLeave"]: On<MouseEvent, D>;
} & { [K in "KeyDown" | "KeyUp"]: On<KeyboardEvent, D> } & { [K in "Focus" | "Blur"]: On<FocusEvent, D> } & {
	[K in "PointerDown" | "PointerUp" | "PointerMove" | "PointerCancel"]: On<PointerEvent, D>;
} & { [K in "DragEnter" | "DragOver" | "DragLeave" | "Drop"]: On<DragEvent, D> } & { [K in "Copy" | "Cut" | "Paste"]: On<ClipboardEvent, D> } & {
	[K in "Input" | "Change" | "Select" | "Scroll" | "Submit" | "Load" | "Error" | "Toggle" | "Close" | "Cancel"]: On<Event, D>;
} & { Wheel: On<WheelEvent, D> };
type Handlers<D> = { [K in keyof Kinds<D> as `on${K}` | `on${K}Capture`]?: Kinds<D>[K] };

export type Attributes<D = Element> = Handlers<D> & {
	key?: string | number;
	ref?: ((element: D | null) => void) | { current: D | null } | null;
	className?: string;
	style?: Style;
	children?: unknown;
	/** The page's other attributes are not listed one by one. */
	[attribute: string]: any;
};

export namespace JSX {
	export type Element = ViewElement;
	/** Functions, what `memo` gives, contexts, and the page's own elements. */
	export type ElementType = any;
	export interface ElementChildrenAttribute {
		children: unknown;
	}
	export interface IntrinsicAttributes {
		key?: string | number;
	}
	export type IntrinsicElements = { [T in keyof HTMLElementTagNameMap]: Attributes<HTMLElementTagNameMap[T]> } & {
		[T in Exclude<keyof SVGElementTagNameMap, keyof HTMLElementTagNameMap>]: Attributes<SVGElementTagNameMap[T]>;
	};
}
