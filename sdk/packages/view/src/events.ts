/**
 * Events go along the tree of components, not of the page: what happens in a dialog, drawn at the end of the page, also
 * reaches the component that opened it. The containers listen; the elements themselves have no listeners.
 */

import type { Props } from "./element";
import { asked, hasChanged, holdField } from "./host";
import {
	batch,
	flushSync,
	isQuiet,
	Kind,
	type Node,
	nodeOf,
	onContainer,
} from "./tree";

const NAMES: Record<string, string> = {
	dblclick: "onDoubleClick",
	focusin: "onFocus",
	focusout: "onBlur",
};
for (const [type, name] of Object.entries({
	animationend: "AnimationEnd",
	animationiteration: "AnimationIteration",
	animationstart: "AnimationStart",
	auxclick: "AuxClick",
	beforeinput: "BeforeInput",
	compositionend: "CompositionEnd",
	compositionstart: "CompositionStart",
	compositionupdate: "CompositionUpdate",
	contextmenu: "ContextMenu",
	dragend: "DragEnd",
	dragenter: "DragEnter",
	dragleave: "DragLeave",
	dragover: "DragOver",
	dragstart: "DragStart",
	gotpointercapture: "GotPointerCapture",
	keydown: "KeyDown",
	keypress: "KeyPress",
	keyup: "KeyUp",
	lostpointercapture: "LostPointerCapture",
	mousedown: "MouseDown",
	mousemove: "MouseMove",
	mouseout: "MouseOut",
	mouseover: "MouseOver",
	mouseup: "MouseUp",
	pointercancel: "PointerCancel",
	pointerdown: "PointerDown",
	pointermove: "PointerMove",
	pointerout: "PointerOut",
	pointerover: "PointerOver",
	pointerup: "PointerUp",
	touchcancel: "TouchCancel",
	touchend: "TouchEnd",
	touchmove: "TouchMove",
	touchstart: "TouchStart",
	transitionend: "TransitionEnd",
})) {
	NAMES[type] = `on${name}`;
}
for (const type of [
	"click",
	"copy",
	"cut",
	"drag",
	"drop",
	"input",
	"paste",
	"reset",
	"submit",
	"wheel",
]) {
	NAMES[type] = `on${type[0].toUpperCase()}${type.slice(1)}`;
}

/** These don't bubble on the page, so a container only sees them on their way in. */
const SILENT: Record<string, string> = {
	canplay: "onCanPlay",
	canplaythrough: "onCanPlayThrough",
	durationchange: "onDurationChange",
	loadeddata: "onLoadedData",
	loadedmetadata: "onLoadedMetadata",
	loadstart: "onLoadStart",
	ratechange: "onRateChange",
	timeupdate: "onTimeUpdate",
	volumechange: "onVolumeChange",
};
for (const type of "abort cancel close emptied ended error invalid load pause play playing progress scroll seeked seeking stalled suspend toggle waiting".split(
	" ",
)) {
	SILENT[type] = `on${type[0].toUpperCase()}${type.slice(1)}`;
}

/** What a handler is given: the page's event, and the element whose handler it is. */
export class ViewEvent {
	currentTarget: any = null;
	private stopped = false;

	constructor(
		readonly type: string,
		readonly nativeEvent: any,
		readonly target: any,
	) {}

	preventDefault(): void {
		this.nativeEvent.preventDefault();
	}
	stopPropagation(): void {
		this.stopped = true;
		this.nativeEvent.stopPropagation();
	}
	isDefaultPrevented(): boolean {
		return this.nativeEvent.defaultPrevented;
	}
	isPropagationStopped(): boolean {
		return this.stopped;
	}
	persist(): void {}
}
for (const name of "altKey animationName bubbles button buttons cancelable changedTouches charCode clientX clientY clipboardData code ctrlKey data dataTransfer defaultPrevented deltaMode deltaX deltaY deltaZ detail elapsedTime eventPhase height inputType isPrimary isTrusted key keyCode locale location metaKey movementX movementY offsetX offsetY pageX pageY pointerId pointerType pressure propertyName relatedTarget repeat screenX screenY shiftKey tangentialPressure targetTouches tiltX tiltY timeStamp touches twist view which width x y".split(
	" ",
)) {
	Object.defineProperty(ViewEvent.prototype, name, {
		configurable: true,
		get(this: ViewEvent) {
			return this.nativeEvent[name];
		},
	});
}
(ViewEvent.prototype as any).getModifierState = function (
	this: ViewEvent,
	key: string,
) {
	return this.nativeEvent.getModifierState?.(key) ?? false;
};

/** The part of the tree an element of the page belongs to: its own, or that of the nearest element around it. */
function nearest(target: any): Node | null {
	for (let dom = target; dom; dom = dom.parentNode) {
		const node = nodeOf(dom);
		if (node) {
			return node.kind === Kind.Text ? above(node) : node;
		}
	}
	return null;
}

function above(node: Node): Node | null {
	let up = node.parent;
	while (up && up.kind !== Kind.Host) {
		up = up.parent;
	}
	return up;
}

function pathOf(node: Node | null): Node[] {
	const path: Node[] = [];
	for (let up = node; up; up = above(up)) {
		path.push(up);
	}
	return path;
}

const MOUSE = /^on(Click|DoubleClick|Mouse(Down|Move|Up|Enter))(Capture)?$/;

function handlerOf(
	node: Node,
	name: string,
): ((event: ViewEvent) => void) | undefined {
	const props = node.props as Props;
	const handler = props[name];
	if (
		typeof handler !== "function" ||
		(props.disabled &&
			MOUSE.test(name) &&
			/^(button|input|select|textarea)$/.test(node.type))
	) {
		return undefined;
	}
	return handler;
}

/** Calls the handlers along the path; an error in one doesn't keep the others from running. */
function call(path: Node[], name: string, event: ViewEvent): void {
	let failed: { error: unknown } | undefined;
	// Collected first: a handler may change the tree.
	const calls = path.map((node) => [node.dom, handlerOf(node, name)] as const);
	for (const [dom, handler] of calls) {
		if (handler) {
			event.currentTarget = dom;
			try {
				handler(event);
			} catch (error) {
				failed ??= { error };
			}
			if (event.isPropagationStopped()) {
				break;
			}
		}
	}
	event.currentTarget = null;
	if (failed) {
		throw failed.error;
	}
}

function send(
	path: Node[],
	name: string,
	native: Event,
	target: any,
	inward: boolean,
	type = native.type,
): void {
	if (asked.has(name) && path.length > 0) {
		const event = new ViewEvent(type, native, target);
		call(
			inward ? [...path].reverse() : path,
			inward ? `${name}Capture` : name,
			event,
		);
	}
}

/** Going from one element to another: those that are left, from the inside out, then those that are entered. */
function cross(native: any, kind: "Mouse" | "Pointer"): void {
	if (!asked.has(`on${kind}Enter`) && !asked.has(`on${kind}Leave`)) {
		return;
	}
	const out = native.type.endsWith("out");
	const other = nearest(native.relatedTarget);
	if (!out && other) {
		// Told by the "out" event already.
		return;
	}
	const target = nearest(native.target);
	const from = pathOf(out ? target : null);
	const to = pathOf(out ? other : target);
	const both = new Set(from.filter((node) => to.includes(node)));
	const each = (nodes: Node[], name: string, type: string) => {
		for (const node of nodes) {
			const event = new ViewEvent(type, native, node.dom);
			call([node], name, event);
		}
	};
	const lower = kind.toLowerCase();
	each(
		from.filter((node) => !both.has(node)),
		`on${kind}Leave`,
		`${lower}leave`,
	);
	each(
		to.filter((node) => !both.has(node)).reverse(),
		`on${kind}Enter`,
		`${lower}enter`,
	);
}

/** onChange: at every key for a text, at the click for a tick, and when chosen for a list or a file. */
function changes(native: Event, dom: any): boolean {
	const tag = dom?.nodeName;
	if (tag === "SELECT" || (tag === "INPUT" && dom.type === "file")) {
		return native.type === "change";
	}
	if (tag === "INPUT" && (dom.type === "checkbox" || dom.type === "radio")) {
		return native.type === "click" && hasChanged(dom);
	}
	return (
		(tag === "INPUT" || tag === "TEXTAREA") &&
		(native.type === "input" || native.type === "change") &&
		hasChanged(dom)
	);
}

/** After onChange the field shows what the component says: the others of a group of round ticks too. */
function hold(dom: any): void {
	const node = nodeOf(dom);
	if (!node || node.gone) {
		return;
	}
	holdField(dom, node.type, node.props);
	if (dom.type === "radio" && dom.name) {
		const root = dom.form ?? dom.getRootNode();
		for (const other of root.querySelectorAll('input[type="radio"]')) {
			const its = nodeOf(other);
			if (
				other !== dom &&
				other.name === dom.name &&
				other.form === dom.form &&
				its
			) {
				hasChanged(other);
				holdField(other, its.type, its.props);
			}
		}
	}
}

const SELECTS = new Set([
	"keydown",
	"keyup",
	"mouseup",
	"dragend",
	"contextmenu",
	"focusin",
	"selectionchange",
]);
let selected: { dom: any; start: number; end: number } | undefined;

/** onSelect: the cursor or the selection in the field with the keyboard has moved. */
function selects(native: Event): void {
	const dom: any = asked.has("onSelect")
		? (native.target as any)?.ownerDocument?.activeElement
		: null;
	if (
		!dom ||
		!/^(INPUT|TEXTAREA)$/.test(dom.nodeName) ||
		dom.selectionStart == null
	) {
		return;
	}
	const now = { dom, start: dom.selectionStart, end: dom.selectionEnd };
	if (
		selected?.dom === dom &&
		selected?.start === now.start &&
		selected?.end === now.end
	) {
		return;
	}
	const first = selected?.dom !== dom;
	selected = now;
	if (!first || native.type !== "focusin") {
		send(pathOf(nearest(dom)), "onSelect", native, dom, false, "select");
	}
}

function receive(native: Event, inward: boolean): void {
	const { type } = native;
	const target: any = native.target;
	const silent = SILENT[type];
	const name = silent ?? NAMES[type];
	const path = pathOf(nearest(target));
	let changed = false;
	try {
		batch(() => {
			if (name) {
				send(path, name, native, target, inward);
				if (silent) {
					// A list's scrolling is its own; the rest goes up through the components.
					send(
						type === "scroll" ? path.slice(0, nodeOf(target) ? 1 : 0) : path,
						silent,
						native,
						target,
						false,
					);
				}
			}
			if (inward) {
				return;
			}
			if (type === "mouseover" || type === "mouseout") {
				cross(native, "Mouse");
			} else if (type === "pointerover" || type === "pointerout") {
				cross(native, "Pointer");
			} else if (
				(type === "input" || type === "change" || type === "click") &&
				changes(native, target)
			) {
				changed = true;
				send(path, "onChange", native, target, true, "change");
				send(path, "onChange", native, target, false, "change");
			}
			if (SELECTS.has(type)) {
				selects(native);
			}
		});
	} finally {
		if (changed) {
			flushSync();
			hold(target);
		}
	}
}

const seen: [WeakSet<Event>, WeakSet<Event>] = [new WeakSet(), new WeakSet()];
const PASSIVE = new Set(["wheel", "touchstart", "touchmove"]);
const listening = new WeakSet<Element>();

export function listen(container: Element): void {
	if (listening.has(container)) {
		return;
	}
	listening.add(container);
	const on = (type: string, inward: boolean) =>
		container.addEventListener(
			type,
			(native) => {
				const done = seen[inward ? 0 : 1];
				// One container may be in another: the first to hear of it does it all.
				if (!isQuiet() && !done.has(native) && nearest(native.target)) {
					done.add(native);
					receive(native, inward);
				}
			},
			{ capture: inward, passive: PASSIVE.has(type) },
		);
	for (const type of [...Object.keys(NAMES), "change", "selectionchange"]) {
		on(type, false);
		on(type, true);
	}
	for (const type of Object.keys(SILENT)) {
		on(type, true);
	}
}

onContainer(listen);
