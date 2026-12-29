/** The page's own elements: how the properties a component gives become attributes, styles and field values. */

import type { Props } from "./element";

const SVG = "http://www.w3.org/2000/svg";

const words = (list: string) => new Set(list.split(" "));

/** Attributes that are there or not. */
const FLAGS = words(
	"allowFullScreen async autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope inert",
);
/** Set as a property: the attribute only gives what they start with. */
const PROPERTIES = words("multiple muted selected");
/** Written out as "true" or "false". */
const SPELLED = words("contentEditable draggable spellCheck value autoReverse externalResourcesRequired focusable preserveAlpha");
/** Not attributes: dealt with elsewhere, or for the component only. */
const OWN = words(
	"children key ref style autoFocus defaultValue defaultChecked checked suppressContentEditableWarning suppressHydrationWarning",
);
const UNITLESS = words(
	"animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns fillOpacity flex flexGrow flexShrink floodOpacity fontWeight gridArea gridColumn gridColumnEnd gridColumnStart gridRow gridRowEnd gridRowStart lineClamp lineHeight opacity order orphans scale stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth tabSize widows WebkitLineClamp WebkitBoxFlex zIndex zoom",
);

const ATTRIBUTES: Record<string, string> = {
	className: "class",
	htmlFor: "for",
	acceptCharset: "accept-charset",
	httpEquiv: "http-equiv",
	xlinkHref: "xlink:href",
	xmlSpace: "xml:space",
	xmlLang: "xml:lang",
};
for (const name of "alignment-baseline baseline-shift clip-path clip-rule color-interpolation color-interpolation-filters color-rendering dominant-baseline fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-orientation-horizontal glyph-orientation-vertical image-rendering letter-spacing lighting-color marker-end marker-mid marker-start paint-order pointer-events shape-rendering stop-color stop-opacity stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering transform-origin unicode-bidi vector-effect word-spacing writing-mode".split(
	" ",
)) {
	ATTRIBUTES[name.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase())] = name;
}

/** The handlers' names that were ever given, without "Capture": events nobody asks for cost nothing. */
export const asked = new Set<string>();

const isHandler = (name: string) => name.length > 2 && name[0] === "o" && name[1] === "n" && name[2] >= "A" && name[2] <= "Z";

export function createHost(type: string, svg: boolean): Element {
	return svg ? document.createElementNS(SVG, type) : document.createElement(type);
}

function setAttribute(dom: Element, type: string, name: string, value: any): void {
	if (PROPERTIES.has(name)) {
		(dom as any)[name] = Boolean(value);
		return;
	}
	const custom = type.includes("-");
	const attribute = custom ? name : (ATTRIBUTES[name] ?? name);
	let text: string | null;
	if (value == null || typeof value === "function" || typeof value === "symbol") {
		text = null;
	} else if (typeof value === "boolean") {
		if (custom || SPELLED.has(name) || /^(aria|data)-/.test(name)) {
			text = `${value}`;
		} else {
			text = value && (FLAGS.has(name) || name === "download" || name === "capture") ? "" : null;
		}
	} else {
		text = FLAGS.has(name) ? (value ? "" : null) : `${value}`;
	}
	if (text === null) {
		dom.removeAttribute(attribute);
	} else if (attribute === "xlink:href") {
		dom.setAttributeNS("http://www.w3.org/1999/xlink", attribute, text);
	} else {
		dom.setAttribute(attribute, text);
	}
}

function setStyle(style: CSSStyleDeclaration, name: string, value: any): void {
	const text =
		value == null || typeof value === "boolean" || value === ""
			? ""
			: typeof value === "number" && value !== 0 && !name.startsWith("--") && !UNITLESS.has(name)
				? `${value}px`
				: `${value}`.trim();
	if (name.startsWith("--")) {
		style.setProperty(name, text);
	} else {
		(style as any)[name === "float" ? "cssFloat" : name] = text;
	}
}

function applyStyle(dom: HTMLElement, before: Props | null | undefined, next: Props | null | undefined): void {
	if (before === next) {
		return;
	}
	for (const name in before) {
		if (next?.[name] == null) {
			setStyle(dom.style, name, null);
		}
	}
	for (const name in next) {
		if (before?.[name] !== next[name]) {
			setStyle(dom.style, name, next[name]);
		}
	}
}

/** Brings the page's element from the properties it had to those it has now. Its children are there already. */
export function applyProps(dom: any, type: string, before: Props | null, next: Props, _svg: boolean): void {
	const field = type === "input" || type === "textarea" || type === "select";
	if (before !== next) {
		for (const name in before) {
			if (!(name in next) && !OWN.has(name) && !isHandler(name) && !(field && name === "value")) {
				setAttribute(dom, type, name, null);
			}
		}
		for (const name in next) {
			const value = next[name];
			if (isHandler(name)) {
				if (typeof value === "function") {
					asked.add(name.endsWith("Capture") && !name.endsWith("PointerCapture") ? name.slice(0, -7) : name);
				}
			} else if (
				!OWN.has(name) &&
				!(field && name === "value") &&
				before?.[name] !== value &&
				!(value == null && before?.[name] == null)
			) {
				setAttribute(dom, type, name, value);
			}
		}
		applyStyle(dom, before?.style, next.style);
	}
	if (field) {
		if (!before) {
			startField(dom, type, next);
		} else {
			holdField(dom, type, next);
			if (
				type !== "select" &&
				next.value == null &&
				next.defaultValue != null &&
				next.defaultValue !== before.defaultValue
			) {
				dom.defaultValue = `${next.defaultValue}`;
			}
		}
	}
}

// ---- Fields ----

const KEPT = Symbol("arbor.kept");
const isTick = (dom: any) => dom.type === "checkbox" || dom.type === "radio";

/** Notes what a program puts in a field, so that only what the user changes counts as a change. */
function watch(dom: any): void {
	const name = isTick(dom) ? "checked" : "value";
	const own = Object.getOwnPropertyDescriptor(dom.constructor.prototype, name);
	if (!own?.get || !own.set || Object.hasOwn(dom, name)) {
		return;
	}
	const { get, set } = own;
	dom[KEPT] = `${dom[name]}`;
	Object.defineProperty(dom, name, {
		configurable: true,
		enumerable: own.enumerable,
		get() {
			return get.call(this);
		},
		set(value) {
			set.call(this, value);
			this[KEPT] = `${get.call(this)}`;
		},
	});
}

/** Has the user changed this field since we last looked? */
export function hasChanged(dom: any): boolean {
	const now = `${isTick(dom) ? dom.checked : dom.value}`;
	if (dom[KEPT] === now) {
		return false;
	}
	dom[KEPT] = now;
	return true;
}

function choose(dom: HTMLSelectElement, value: any): void {
	if (dom.multiple) {
		const chosen = new Set((Array.isArray(value) ? value : [value]).map((each) => `${each}`));
		for (const option of dom.options) {
			option.selected = chosen.has(option.value);
		}
		return;
	}
	let first: HTMLOptionElement | undefined;
	for (const option of dom.options) {
		if (option.value === `${value}`) {
			option.selected = true;
			return;
		}
		if (!option.disabled) {
			first ??= option;
		}
	}
	if (first) {
		first.selected = true;
	}
}

function startField(dom: any, type: string, props: Props): void {
	if (type === "select") {
		const value = props.value ?? props.defaultValue;
		if (value != null) {
			choose(dom, value);
		}
		return;
	}
	const value = props.value ?? props.defaultValue ?? (type === "textarea" ? props.children : undefined);
	if (value != null) {
		dom.defaultValue = `${value}`;
		if (dom.type !== "file" && dom.value !== `${value}`) {
			dom.value = `${value}`;
		}
	}
	if (type === "input") {
		const checked = Boolean(props.checked ?? props.defaultChecked);
		dom.defaultChecked = checked;
		dom.checked = checked;
	}
	watch(dom);
}

/** A field shows what its component says, whatever was typed. */
export function holdField(dom: any, type: string, props: Props): void {
	if (type === "select") {
		if (props.value != null) {
			choose(dom, props.value);
		}
		return;
	}
	if (type === "input" && props.checked != null && dom.checked !== Boolean(props.checked)) {
		dom.checked = Boolean(props.checked);
	}
	const { value } = props;
	if (value == null || dom.type === "file") {
		return;
	}
	const text = `${value}`;
	if (dom.type === "number") {
		// "1." and "1" are the same number: leave what is being typed.
		// Not "===": "1.0" and 1 are the same here.
		if ((value === 0 && dom.value === "") || dom.value != value) {
			dom.value = text;
		}
	} else if (dom.value !== text) {
		dom.value = text;
	}
	if (dom.defaultValue !== text && (dom.type !== "number" || dom.ownerDocument.activeElement !== dom)) {
		dom.defaultValue = text;
	}
}

/** Does the new element take the keyboard? */
export function finishHost(dom: Element, props: Props): boolean {
	return Boolean(props.autoFocus) && /^(button|input|select|textarea)$/i.test(dom.tagName);
}

export function forgetHost(dom: any): void {
	dom[KEPT] = undefined;
}

/**
 * For what begins with the keyboard. A page may be drawn before its window has the keyboard, or after the user went on to another one, and `focus`
 * would take it from there: then it waits until the window has it. By then the user may have pressed or scrolled something else here.
 */
export function takeKeys(dom: HTMLElement): void {
	if (document.hasFocus()) dom.focus();
	else addEventListener("focus", () => document.activeElement === document.body && dom.focus({ preventScroll: true }), { once: true });
}
