/**
 * The tree of what is on the screen. A change draws the component it is in again, compares what it returns with what was
 * there, and changes the page's elements where they differ. Then the effects run: first what is taken away cleans up,
 * then refs and layout effects from the innermost out, and, once the page has been shown, the other effects.
 */

import {
	CONTEXT,
	type Context,
	createElement,
	FORWARD_REF,
	Fragment,
	isIterable,
	isValidElement,
	LAZY,
	MEMO,
	PORTAL,
	PROVIDER,
	type Props,
	type Ref,
	StrictMode,
	Suspense,
	sameProps,
	type ViewElement,
} from "./element";
import { applyProps, createHost, finishHost, forgetHost } from "./host";

export enum Kind {
	Root,
	Portal,
	Host,
	Text,
	Group,
	Function,
	Forward,
	Class,
	Memo,
	Provider,
	Consumer,
	Suspense,
	Lazy,
}

interface Hook {
	state?: any;
	queue?: any[];
	/** The state a waiting change leads to, when it could be told at once. */
	eager?: { state: any };
	reducer?: (state: any, action: any) => any;
	dispatch?: (action: any) => void;
	deps?: readonly unknown[];
	effect?: "insertion" | "layout" | "passive";
	next?: { run: () => unknown; deps?: readonly unknown[] };
	cleanup?: (() => void) | undefined;
}

export class Node {
	children: Node[] = [];
	/** Its place among its siblings, empty ones counted. */
	slot = 0;
	readonly depth: number;
	/** The element on the page: its own (Host, Text), or the one its children go into (Root, Portal). */
	dom: any = null;
	hooks: Hook[] = [];
	instance: any = null;
	dirty = false;
	/** Drawn again even when its own state is as it was: a context it reads has changed. */
	forced = false;
	gone = false;
	pass = 0;
	/** Has state changed in this drawing? Set anew by a state hook while it draws: draw again. */
	changed = false;
	again = false;
	subscribers: Set<Node> | null = null;
	reads: Set<Node> | null = null;
	/** An error boundary that shows its error, and one that fails even so. */
	caught = false;
	waiting = false;

	constructor(
		readonly kind: Kind,
		readonly type: any,
		readonly key: string | null,
		readonly parent: Node | null,
		/** The element it was last drawn from; a text for Kind.Text. */
		public element: any,
		readonly svg: boolean,
	) {
		this.depth = parent ? parent.depth + 1 : 0;
	}

	get props(): Props {
		return this.element.props;
	}
}

const NODE = Symbol("arbor.node");
/** Of an element that is about to go, and no longer counts as a sibling. */
const LEAVING = Symbol("arbor.leaving");

export function nodeOf(dom: any): Node | undefined {
	return dom?.[NODE];
}

// ---- When to draw ----

let queue: Node[] = [];
let working = false;
let batches = 0;
let acting = 0;
let microtask = false;
let task = false;
let thrown: { error: unknown } | undefined;

/** Kept from the start: tests put made-up clocks in their place. */
const immediate = typeof setImmediate === "function" ? setImmediate : undefined;
const later: (call: () => void) => void = immediate
	? (call) => void immediate(call)
	: (() => {
			const waiting: (() => void)[] = [];
			const { port1, port2 } = new MessageChannel();
			port1.onmessage = () => waiting.shift()?.();
			return (call: () => void) => {
				waiting.push(call);
				port2.postMessage(null);
			};
		})();

const AT_ONCE = new Set(
	"beforeinput blur cancel change click close compositionend compositionstart compositionupdate contextmenu copy cut dblclick dragend dragstart drop focus focusin focusout input invalid keydown keypress keyup mousedown mouseup paste pause play pointercancel pointerdown pointerup reset resize select selectionchange selectstart submit textInput touchcancel touchend touchstart volumechange".split(
		" ",
	),
);

function schedule(): void {
	if (working || batches > 0 || acting > 0 || queue.length === 0) {
		return;
	}
	// What the user does shows before the next thing happens; the rest is gathered until the page is free.
	if (AT_ONCE.has((globalThis as any).event?.type)) {
		if (!microtask) {
			microtask = true;
			queueMicrotask(() => {
				microtask = false;
				flush(true);
			});
		}
	} else if (!task) {
		task = true;
		later(() => {
			task = false;
			flush(false);
		});
	}
}

function enqueue(node: Node): void {
	if (!node.dirty) {
		node.dirty = true;
		queue.push(node);
	}
	schedule();
}

/** Changes made in `call` are drawn together. */
export function batch<T>(call: () => T): T {
	batches++;
	try {
		return call();
	} finally {
		batches--;
		schedule();
	}
}

export function flushSync<T>(call?: () => T): T | undefined {
	batches++;
	try {
		return call?.();
	} finally {
		batches--;
		if (!working) {
			flush(true);
		}
	}
}

const TOO_DEEP =
	"Maximum update depth exceeded. This can happen when a component calls setState inside useEffect or componentDidUpdate, but one of the dependencies changes on every render.";

export function flush(atOnce: boolean): void {
	if (working) {
		return;
	}
	if (queue.length > 0 || atOnce) {
		runPassive();
	}
	if (queue.length > 0) {
		working = true;
		let rounds = 0;
		try {
			while (queue.length > 0) {
				// What this drawing's predecessor left to do comes first.
				runPassive();
				const active =
					typeof document === "undefined" ? null : document.activeElement;
				quiet = true;
				while (queue.length > 0) {
					if (++rounds > 100) {
						queue = [];
						throw new Error(TOO_DEEP);
					}
					const nodes = queue.sort((a, b) => a.depth - b.depth);
					queue = [];
					for (const node of nodes) {
						if (node.dirty && !node.gone) {
							drawAgain(node);
						}
					}
				}
				commit(active);
			}
		} finally {
			working = false;
			quiet = false;
		}
		if (passive.length > 0 || passiveCleanups.length > 0) {
			if (atOnce) {
				runPassive();
			} else {
				later(() => {
					if (!working) {
						runPassive();
					}
				});
			}
		}
		schedule();
	}
	if (thrown) {
		const { error } = thrown;
		thrown = undefined;
		throw error;
	}
}

/** For tests: when it returns, everything `call` led to is on the page and all effects have run. */
export function act<T>(
	call: () => T | Promise<T>,
): Promise<T> & PromiseLike<T> {
	const settle = () => {
		for (
			let round = 0;
			queue.length > 0 || passive.length > 0 || passiveCleanups.length > 0;
			round++
		) {
			if (round > 100) {
				throw new Error(TOO_DEEP);
			}
			flush(true);
		}
	};
	acting++;
	let result: any;
	try {
		result = call();
	} catch (error) {
		acting--;
		throw error;
	}
	if (typeof result?.then === "function") {
		const done = (async () => {
			try {
				return await result;
			} finally {
				// Promises that have settled by now go on first.
				await new Promise<void>((resolve) => later(resolve));
				if (acting === 1) {
					settle();
				}
				acting--;
			}
		})();
		return done as any;
	}
	try {
		if (acting === 1) {
			settle();
		}
	} finally {
		acting--;
	}
	return {
		// biome-ignore lint/suspicious/noThenProperty: awaiting act() is allowed, as in React.
		then: (resolve: any) => resolve(result),
	} as any;
}

// ---- Effects ----

const removed: Node[] = [];
const insertions: [Node, Hook][] = [];
const cleanups: [Node, () => void][] = [];
const layouts: [Node, () => void][] = [];
let passive: [Node, Hook][] = [];
let passiveCleanups: [Node, () => void][] = [];

function guarded(node: Node, call: () => void): void {
	try {
		call();
	} catch (error) {
		fail(node, error);
	}
}

function runEffect(hook: Hook): void {
	const next = hook.next;
	if (next) {
		hook.next = undefined;
		const cleanup = next.run();
		hook.cleanup =
			typeof cleanup === "function" ? (cleanup as () => void) : undefined;
	}
}

function cleanUp(hook: Hook): void {
	const cleanup = hook.cleanup;
	hook.cleanup = undefined;
	cleanup?.();
}

function commit(active: Element | null): void {
	try {
		for (const node of removed.splice(0)) {
			remove(node, true);
		}
		for (const [node, call] of cleanups.splice(0)) {
			guarded(node, call);
		}
		for (const [node, hook] of insertions.splice(0)) {
			if (!node.gone) {
				guarded(node, () => {
					cleanUp(hook);
					runEffect(hook);
				});
			}
		}
		// An element that moved has lost the keyboard.
		if (
			active &&
			active !== document.activeElement &&
			active !== document.body &&
			active.isConnected
		) {
			(active as HTMLElement).focus?.({ preventScroll: true });
		}
	} finally {
		quiet = false;
	}
	for (const [node, call] of layouts.splice(0)) {
		if (!node.gone) {
			guarded(node, call);
		}
	}
}

/** While the page's elements change, focus and blur are not the user's. */
let quiet = false;
export const isQuiet = () => quiet;

function runPassive(): void {
	if (passive.length === 0 && passiveCleanups.length === 0) {
		return;
	}
	const effects = passive;
	const gone = passiveCleanups;
	passive = [];
	passiveCleanups = [];
	batch(() => {
		for (const [node, cleanup] of gone) {
			guarded(node, cleanup);
		}
		for (const [node, hook] of effects) {
			if (!node.gone) {
				guarded(node, () => cleanUp(hook));
			}
		}
		for (const [node, hook] of effects) {
			if (!node.gone) {
				guarded(node, () => runEffect(hook));
			}
		}
	});
}

function setRef(ref: Ref | undefined, value: unknown): void {
	if (typeof ref === "function") {
		ref(value);
	} else if (ref) {
		ref.current = value;
	}
}

function changeRef(
	node: Node,
	before: Ref | undefined,
	after: Ref | undefined,
	value: () => unknown,
): void {
	if (before !== after) {
		if (before) {
			cleanups.push([node, () => setRef(before, null)]);
		}
		if (after) {
			layouts.push([node, () => setRef(after, value())]);
		}
	}
}

// ---- Taking away ----

function markGone(node: Node): void {
	node.gone = true;
	if (node.kind === Kind.Host || node.kind === Kind.Text) {
		if (node.dom) {
			node.dom[LEAVING] = true;
		}
	}
	for (const child of node.children) {
		markGone(child);
	}
}

function take(node: Node): void {
	if (!node.gone) {
		markGone(node);
		removed.push(node);
	}
}

/** Lets a node that is gone clean up, from the outside in, and takes its elements off the page. */
function remove(node: Node, detach: boolean): void {
	for (const provider of node.reads ?? []) {
		provider.subscribers?.delete(node);
	}
	for (const hook of node.hooks) {
		if (hook.cleanup) {
			const cleanup = () => cleanUp(hook);
			if (hook.effect === "passive") {
				passiveCleanups.push([node, cleanup]);
			} else {
				guarded(node, cleanup);
			}
		}
	}
	if (node.instance) {
		if (node.instance.shown) {
			guarded(node, () => node.instance.componentWillUnmount?.());
		}
		node.instance.shown = false;
	}
	if (
		(node.kind === Kind.Host || node.kind === Kind.Class) &&
		node.dom !== null
	) {
		guarded(node, () => setRef(node.element.ref, null));
	}
	const own = node.kind === Kind.Host || node.kind === Kind.Text;
	for (const child of node.children) {
		remove(child, node.kind === Kind.Portal || (detach && !own));
	}
	if (own && node.dom) {
		if (detach) {
			node.dom.remove();
		}
		if (node.kind === Kind.Host) {
			forgetHost(node.dom);
		}
		node.dom[NODE] = undefined;
	}
}

// ---- Errors ----

/** The node being drawn: the innermost one when an error is thrown. */
let at: Node | null = null;

const isBoundary = (node: Node) =>
	node.kind === Kind.Class &&
	(node.type.getDerivedStateFromError !== undefined ||
		node.instance?.componentDidCatch !== undefined);

function show(boundary: Node, error: unknown): void {
	boundary.caught = true;
	console.error(error);
	const { instance, type } = boundary;
	if (type.getDerivedStateFromError) {
		instance.waitingState.push(() => type.getDerivedStateFromError(error));
	}
	layouts.push([
		boundary,
		() =>
			instance.componentDidCatch?.(error, {
				componentStack: stackOf(boundary),
			}),
	]);
	for (const child of boundary.children) {
		take(child);
	}
	boundary.children = [];
}

function stackOf(node: Node | null): string {
	let stack = "";
	for (let up = node; up; up = up.parent) {
		const name =
			typeof up.type === "string"
				? up.type
				: (up.type?.displayName ?? up.type?.name);
		if (name) {
			stack += `\n    at ${name}`;
		}
	}
	return stack;
}

/** An error that no drawing above can catch: from an effect, or below the component that is drawn again. */
function fail(node: Node, error: unknown): void {
	for (let up = node.parent; up; up = up.parent) {
		if (!up.gone && isBoundary(up) && !up.caught) {
			show(up, error);
			up.forced = true;
			enqueue(up);
			return;
		}
		if (up.kind === Kind.Root && !up.gone) {
			for (const child of up.children) {
				take(child);
			}
			up.children = [];
		}
	}
	thrown ??= { error };
}

// ---- Drawing ----

let passes = 0;

function drawAgain(node: Node): void {
	try {
		draw(node, node.element, false);
		const into = hostAbove(node);
		if (into && node.kind !== Kind.Root) {
			place(node, into.dom, nextDom(node, into));
		}
	} catch (error: any) {
		node.dirty = false;
		current = null;
		if (typeof error?.then === "function") {
			waitFor(node, error);
			return;
		}
		fail(at && !at.gone ? at : node, error);
		if (!node.gone) {
			// The boundary above has taken it away, or nothing is left of the root.
			take(node);
		}
	}
}

const holds = (node: Node) =>
	node.kind === Kind.Host ||
	node.kind === Kind.Root ||
	node.kind === Kind.Portal;

function hostAbove(node: Node): Node | null {
	let up = node.parent;
	while (up && !holds(up)) {
		up = up.parent;
	}
	return up;
}

function firstDom(node: Node): ChildNode | null {
	if (node.kind === Kind.Portal) {
		return null;
	}
	if (node.kind === Kind.Host || node.kind === Kind.Text) {
		return node.dom;
	}
	for (const child of node.children) {
		const dom = firstDom(child);
		if (dom) {
			return dom;
		}
	}
	return null;
}

/** The element that comes after this node in the one that holds it. */
function nextDom(node: Node, into: Node): ChildNode | null {
	for (let up = node; up !== into && up.parent; up = up.parent) {
		const siblings = up.parent.children;
		for (
			let index = siblings.indexOf(up) + 1;
			index < siblings.length;
			index++
		) {
			const dom = firstDom(siblings[index]);
			if (dom) {
				return dom;
			}
		}
	}
	return null;
}

function place(
	node: Node,
	into: Element,
	before: ChildNode | null,
): ChildNode | null {
	if (node.kind === Kind.Host || node.kind === Kind.Text) {
		const dom = node.dom as ChildNode | null;
		if (!dom) {
			return before;
		}
		let next = dom.nextSibling;
		while (next && (next as any)[LEAVING]) {
			next = next.nextSibling;
		}
		// The last one stays where it is: what stands behind it was put there by someone else.
		if (dom.parentNode !== into || (before !== null && next !== before)) {
			into.insertBefore(dom, before);
		}
		return dom;
	}
	return node.kind === Kind.Portal ? before : placeChildren(node, into, before);
}

function placeChildren(
	node: Node,
	into: Element,
	before: ChildNode | null,
): ChildNode | null {
	for (let index = node.children.length - 1; index >= 0; index--) {
		before = place(node.children[index], into, before);
	}
	return before;
}

function kindOf(type: any): Kind {
	if (typeof type === "string") {
		return Kind.Host;
	}
	if (typeof type === "function") {
		return type.prototype?.isReactComponent ? Kind.Class : Kind.Function;
	}
	if (type === Fragment || type === StrictMode) {
		return Kind.Group;
	}
	if (type === Suspense) {
		return Kind.Suspense;
	}
	switch (type?.$$typeof) {
		case FORWARD_REF:
			return Kind.Forward;
		case MEMO:
			return Kind.Memo;
		case PROVIDER:
			return Kind.Provider;
		case CONTEXT:
			return Kind.Consumer;
		case LAZY:
			return Kind.Lazy;
	}
	throw new Error(
		`Element type is invalid: expected a string (for built-in components) or a class/function (for composite components) but got: ${type === null ? "null" : typeof type}.`,
	);
}

/** An array in the children is a group of its own, so that its items keep their state among themselves. */
const group = (children: unknown): ViewElement => ({
	$$typeof: Fragment,
	type: Fragment,
	key: null,
	ref: null,
	props: { children },
});

function toList(output: unknown): any[] {
	const list = Array.isArray(output)
		? output
		: isIterable(output)
			? [...output]
			: [output];
	return list.map((child) => {
		if (child == null || typeof child === "boolean") {
			return null;
		}
		if (
			typeof child === "string" ||
			typeof child === "number" ||
			typeof child === "bigint"
		) {
			return `${child}`;
		}
		if (isValidElement(child) || (child as any).$$typeof === PORTAL) {
			return child;
		}
		if (Array.isArray(child) || isIterable(child)) {
			return group(child);
		}
		throw new Error(
			`Objects are not valid as a React child (found: ${typeof child === "function" ? "a function" : `object with keys {${Object.keys(child as object).join(", ")}}`}).`,
		);
	});
}

function fits(node: Node, child: any): boolean {
	if (typeof child === "string") {
		return node.kind === Kind.Text;
	}
	if (child.$$typeof === PORTAL) {
		return node.kind === Kind.Portal && node.dom === child.containerInfo;
	}
	return (
		node.kind !== Kind.Text &&
		node.kind !== Kind.Portal &&
		node.type === child.type
	);
}

function create(child: any, parent: Node): Node {
	if (typeof child === "string") {
		return new Node(Kind.Text, null, null, parent, child, parent.svg);
	}
	if (child.$$typeof === PORTAL) {
		const node = new Node(Kind.Portal, null, child.key, parent, child, false);
		node.dom = child.containerInfo;
		return node;
	}
	const svg =
		child.type === "svg" || (parent.svg && parent.type !== "foreignObject");
	return new Node(
		kindOf(child.type),
		child.type,
		child.key,
		parent,
		child,
		svg,
	);
}

function drawChildren(parent: Node, output: unknown): void {
	const list = toList(output);
	const old = parent.children;
	const pass = ++passes;
	const nodes: Node[] = [];
	const next: any[] = [];
	const fresh: boolean[] = [];
	let named: Map<string | number, Node> | undefined;
	for (let slot = 0; slot < list.length; slot++) {
		const child = list[slot];
		if (child === null) {
			continue;
		}
		const key: string | null = typeof child === "string" ? null : child.key;
		let found: Node | undefined = named ? undefined : old[nodes.length];
		if (found && (found.key !== key || (key === null && found.slot !== slot))) {
			found = undefined;
		}
		if (!found && old.length > 0) {
			if (!named) {
				named = new Map();
				for (const node of old) {
					if (node.pass !== pass) {
						named.set(node.key ?? node.slot, node);
					}
				}
			}
			found = named.get(key ?? slot);
		}
		const same =
			found !== undefined && found.pass !== pass && fits(found, child);
		const node = same && found ? found : create(child, parent);
		node.pass = pass;
		node.slot = slot;
		nodes.push(node);
		next.push(child);
		fresh.push(!same);
	}
	parent.children = nodes;
	for (const node of old) {
		if (node.pass !== pass) {
			take(node);
		}
	}
	for (let index = 0; index < nodes.length; index++) {
		draw(nodes[index], next[index], fresh[index]);
	}
}

function draw(node: Node, next: any, fresh: boolean): void {
	const before = node.element;
	if (!fresh && before === next && !node.dirty) {
		return;
	}
	node.dirty = false;
	at = node;
	switch (node.kind) {
		case Kind.Text:
			node.element = next;
			if (fresh) {
				node.dom = document.createTextNode(next);
			} else if (before !== next) {
				node.dom.nodeValue = next;
			}
			return;
		case Kind.Host: {
			node.element = next;
			if (fresh) {
				node.dom = createHost(node.type, next.props, node.svg);
				node.dom[NODE] = node;
			}
			const ready = next.props.dangerouslySetInnerHTML != null;
			if (!ready && !fresh && before.props.dangerouslySetInnerHTML != null) {
				node.dom.textContent = "";
			}
			if (!ready || node.children.length > 0) {
				drawChildren(node, ready ? null : next.props.children);
				placeChildren(node, node.dom, null);
			}
			applyProps(
				node.dom,
				node.type,
				fresh ? null : before.props,
				next.props,
				node.svg,
			);
			if (fresh) {
				const focuses = finishHost(node.dom, next.props);
				if (focuses) {
					layouts.push([node, () => node.dom.focus()]);
				}
			}
			changeRef(node, fresh ? null : before.ref, next.ref, () => node.dom);
			return;
		}
		case Kind.Root:
			node.element = next;
			drawChildren(node, next.props.children);
			placeChildren(node, node.dom, null);
			return;
		case Kind.Portal:
			node.element = next;
			listenIn?.(node.dom);
			drawChildren(node, next.children);
			placeChildren(node, node.dom, null);
			return;
		case Kind.Group:
			node.element = next;
			drawChildren(node, next.props.children);
			return;
		case Kind.Memo:
			if (
				!fresh &&
				before.ref === next.ref &&
				(node.type.compare ?? sameProps)(before.props, next.props)
			) {
				// Its element stays the one it was drawn from, so that the next comparison is with that.
				return;
			}
			node.element = next;
			drawChildren(node, {
				...next,
				key: null,
				type: node.type.type,
				props: withDefaults(node.type.type, next.props),
			});
			return;
		case Kind.Provider: {
			node.element = next;
			if (!fresh && !Object.is(before.props.value, next.props.value)) {
				for (const reader of node.subscribers ?? []) {
					reader.forced = true;
					enqueue(reader);
				}
			}
			drawChildren(node, next.props.children);
			return;
		}
		case Kind.Consumer:
			node.element = next;
			node.forced = false;
			drawChildren(node, next.props.children(readContext(node, node.type)));
			return;
		case Kind.Lazy:
			node.element = next;
			drawChildren(node, { ...next, key: null, type: node.type.get() });
			return;
		case Kind.Suspense:
			node.element = next;
			drawSuspense(node, next.props);
			return;
		case Kind.Class:
			drawClass(node, before, next, fresh);
			return;
		default:
			drawFunction(node, before, next, fresh);
	}
}

/** Told by events.ts: which elements hold a part of the tree. */
let listenIn: ((container: Element) => void) | undefined;
export function onContainer(call: (container: Element) => void): void {
	listenIn = call;
}

function withDefaults(type: any, props: Props): Props {
	return type?.defaultProps ? createElement(type, props).props : props;
}

function drawSuspense(node: Node, props: Props): void {
	if (node.waiting) {
		drawChildren(node, props.fallback);
		return;
	}
	try {
		drawChildren(node, props.children);
	} catch (thing: any) {
		if (typeof thing?.then !== "function") {
			throw thing;
		}
		current = null;
		startWaiting(node, thing);
		drawChildren(node, props.fallback);
	}
}

function startWaiting(node: Node, promise: PromiseLike<unknown>): void {
	node.waiting = true;
	for (const child of node.children) {
		take(child);
	}
	node.children = [];
	const again = () => {
		if (!node.gone) {
			node.waiting = false;
			enqueue(node);
		}
	};
	promise.then(again, again);
}

/** A part that isn't loaded yet, in a component drawn again by itself: the nearest Suspense shows its waiting text. */
function waitFor(node: Node, promise: PromiseLike<unknown>): void {
	let up = node.parent;
	while (up && up.kind !== Kind.Suspense) {
		up = up.parent;
	}
	if (!up) {
		fail(
			node,
			new Error(
				"A component is loaded later, but there is no Suspense around it.",
			),
		);
		return;
	}
	startWaiting(up, promise);
	enqueue(up);
}

// ---- Functions and their hooks ----

let current: Node | null = null;
let hookAt = 0;

function drawFunction(
	node: Node,
	before: ViewElement,
	next: ViewElement,
	fresh: boolean,
): void {
	const above = current;
	const aboveAt = hookAt;
	node.changed = false;
	let output: unknown;
	let tries = 0;
	try {
		do {
			if (++tries > 25) {
				throw new Error(
					"Too many re-renders. React limits the number of renders to prevent an infinite loop.",
				);
			}
			current = node;
			hookAt = 0;
			node.again = false;
			output =
				node.kind === Kind.Forward
					? node.type.render(next.props, next.ref)
					: node.type(next.props);
		} while (node.again);
	} finally {
		current = above;
		hookAt = aboveAt;
	}
	const forced = node.forced;
	node.forced = false;
	if (
		!fresh &&
		!forced &&
		!node.changed &&
		before.props === next.props &&
		before.ref === next.ref
	) {
		for (const hook of node.hooks) {
			hook.next = undefined;
		}
		return;
	}
	node.element = next;
	for (const hook of node.hooks) {
		// Insertion effects come first, from the outside in: styles are there before anything is measured.
		if (hook.next && hook.effect === "insertion") {
			insertions.push([node, hook]);
		} else if (hook.next && hook.effect === "layout" && hook.cleanup) {
			cleanups.push([node, () => cleanUp(hook)]);
		}
	}
	drawChildren(node, output);
	for (const hook of node.hooks) {
		if (hook.next && hook.effect === "layout") {
			layouts.push([node, () => runEffect(hook)]);
		} else if (hook.next && hook.effect === "passive") {
			passive.push([node, hook]);
		}
	}
}

function hook(make: () => Hook): Hook {
	if (!current) {
		throw new Error(
			"Invalid hook call. Hooks can only be called inside of the body of a function component.",
		);
	}
	const { hooks } = current;
	if (hookAt === hooks.length) {
		hooks.push(make());
	}
	return hooks[hookAt++];
}

const sameDeps = (
	before: readonly unknown[] | undefined,
	after: readonly unknown[] | undefined,
) =>
	before !== undefined &&
	after !== undefined &&
	before.length === after.length &&
	after.every((value, index) => Object.is(value, before[index]));

const change = (state: any, action: any) =>
	typeof action === "function" ? action(state) : action;

export function useReducer(
	reducer: (state: any, action: any) => any,
	initial: any,
	init?: (initial: any) => any,
): [any, any] {
	const node = current as Node;
	const own = hook(() => {
		const made: Hook = {
			state: init ? init(initial) : initial,
			queue: [],
			reducer,
		};
		made.dispatch = (action) => {
			if (node.gone) {
				return;
			}
			const waiting = made.queue as any[];
			if (current === node) {
				waiting.push(action);
				node.again = true;
				return;
			}
			if (waiting.length === 0 && made.reducer === change) {
				const state = change(made.state, action);
				if (Object.is(state, made.state)) {
					return;
				}
				made.eager = { state };
			}
			waiting.push(action);
			enqueue(node);
		};
		return made;
	});
	own.reducer = reducer;
	const waiting = own.queue as any[];
	if (waiting.length > 0) {
		let { state } = own;
		for (let index = 0; index < waiting.length; index++) {
			state =
				index === 0 && own.eager
					? own.eager.state
					: reducer(state, waiting[index]);
		}
		waiting.length = 0;
		own.eager = undefined;
		if (!Object.is(state, own.state)) {
			own.state = state;
			node.changed = true;
		}
	}
	return [own.state, own.dispatch];
}

export const useState = (initial?: any) =>
	useReducer(
		change,
		initial,
		typeof initial === "function" ? (make: () => any) => make() : undefined,
	);

export const useRef = (initial?: any) =>
	hook(() => ({ state: { current: initial } })).state;

export function useMemo(make: () => any, deps?: readonly unknown[]): any {
	let isNew = false;
	const own = hook(() => {
		isNew = true;
		return { state: make(), deps };
	});
	if (!isNew && !sameDeps(own.deps, deps)) {
		own.state = make();
		own.deps = deps;
	}
	return own.state;
}

export const useCallback = (call: any, deps?: readonly unknown[]) =>
	useMemo(() => call, deps);

function effect(
	kind: Hook["effect"],
	run: () => unknown,
	deps?: readonly unknown[] | null,
): void {
	const list = deps ?? undefined;
	const own = hook(() => ({ effect: kind }));
	own.next = undefined;
	if (!sameDeps(own.deps, list)) {
		own.next = {
			run: () => {
				own.deps = list;
				return run();
			},
			deps: list,
		};
	}
}

export const useEffect = (run: () => unknown, deps?: readonly unknown[]) =>
	effect("passive", run, deps);
export const useLayoutEffect = (
	run: () => unknown,
	deps?: readonly unknown[],
) => effect("layout", run, deps);
export const useInsertionEffect = (
	run: () => unknown,
	deps?: readonly unknown[],
) => effect("insertion", run, deps);

export function useImperativeHandle(
	ref: Ref | undefined,
	make: () => unknown,
	deps?: readonly unknown[],
): void {
	effect(
		"layout",
		() => {
			setRef(ref, make());
			return () => setRef(ref, null);
		},
		deps ? [...deps, ref] : undefined,
	);
}

function readContext(node: Node, context: Context): any {
	for (let up = node.parent; up; up = up.parent) {
		if (up.kind === Kind.Provider && up.type._context === context) {
			up.subscribers ??= new Set();
			up.subscribers.add(node);
			node.reads ??= new Set();
			node.reads.add(up);
			return up.element.props.value;
		}
	}
	return context._currentValue;
}

export function useContext(context: Context): any {
	if (!current) {
		throw new Error(
			"Invalid hook call. Hooks can only be called inside of the body of a function component.",
		);
	}
	return readContext(current, context);
}

let ids = 0;
export const useId = (): string =>
	hook(() => ({ state: `:r${(ids++).toString(32)}:` })).state;

export function useDebugValue(): void {}

export function useSyncExternalStore(
	subscribe: (changed: () => void) => () => void,
	read: () => any,
): any {
	const value = read();
	const latest = useRef({ value, read });
	const [, redraw] = useReducer((count: number) => count + 1, 0);
	const check = () => {
		if (!Object.is(latest.current.value, latest.current.read())) {
			redraw(undefined);
		}
	};
	useLayoutEffect(() => {
		latest.current = { value, read };
		check();
	}, [value, read]);
	useEffect(() => {
		check();
		return subscribe(check);
	}, [subscribe]);
	return value;
}

export const startTransition = (call: () => void) => batch(call);
export const useTransition = (): [boolean, (call: () => void) => void] => [
	false,
	startTransition,
];
export const useDeferredValue = <T>(value: T): T => value;

// ---- Classes ----

export class Component {
	declare props: any;
	declare state: any;
	declare context: any;
	declare refs: any;
	/** Told by the tree. */
	declare node: Node | undefined;
	declare waitingState: any[];
	declare waitingCalls: (() => void)[];
	declare shown: boolean;
	declare mustDraw: boolean;

	constructor(props: any, context?: any) {
		this.props = props;
		this.context = context;
		this.refs = {};
	}

	setState(change: any, call?: () => void): void {
		this.waitingState?.push(change);
		if (call) {
			this.waitingCalls?.push(call);
		}
		if (this.node && !this.node.gone) {
			enqueue(this.node);
		}
	}

	forceUpdate(call?: () => void): void {
		this.mustDraw = true;
		this.setState(null, call);
	}

	render(): unknown {
		return null;
	}
}
(Component.prototype as any).isReactComponent = {};

export class PureComponent extends Component {}
(PureComponent.prototype as any).isPureReactComponent = true;

function drawClass(
	node: Node,
	before: ViewElement,
	next: ViewElement,
	fresh: boolean,
): void {
	const { type } = node;
	const { props } = next;
	const context = type.contextType ? readContext(node, type.contextType) : {};
	let { instance } = node;
	if (fresh) {
		instance = new type(props, context);
		instance.waitingState = [];
		instance.waitingCalls = [];
		instance.node = node;
		instance.shown = false;
		instance.state ??= null;
		node.instance = instance;
		// `dom` says that there is a value for the ref.
		node.dom = instance;
	}
	const oldProps = instance.props;
	const oldState = instance.state;
	let state = oldState;
	const derive = () => {
		for (const change of instance.waitingState.splice(0)) {
			const part =
				typeof change === "function"
					? change.call(instance, state, props)
					: change;
			if (part != null) {
				state = { ...state, ...part };
			}
		}
		const derived = type.getDerivedStateFromProps?.(props, state);
		if (derived != null) {
			state = { ...state, ...derived };
		}
	};
	derive();
	const same = !fresh && oldProps === props && Object.is(oldState, state);
	const must = fresh || node.forced || instance.mustDraw || node.caught;
	const draws =
		must ||
		(!same &&
			(instance.shouldComponentUpdate
				? instance.shouldComponentUpdate(props, state, context)
				: !type.prototype.isPureReactComponent ||
					!sameProps(oldProps, props) ||
					!sameProps(oldState ?? {}, state ?? {})));
	node.forced = false;
	node.element = next;
	instance.mustDraw = false;
	instance.props = props;
	instance.state = state;
	instance.context = context;
	const calls: (() => void)[] = instance.waitingCalls.splice(0);
	if (draws) {
		if (isBoundary(node) && !node.caught) {
			try {
				drawChildren(node, instance.render());
			} catch (error: any) {
				if (typeof error?.then === "function") {
					throw error;
				}
				current = null;
				show(node, error);
				derive();
				instance.state = state;
				drawChildren(node, instance.render());
			}
		} else {
			drawChildren(node, instance.render());
		}
		node.caught = false;
	}
	if (draws || calls.length > 0) {
		layouts.push([
			node,
			() => {
				if (!instance.shown) {
					instance.shown = true;
					instance.componentDidMount?.();
				} else if (draws) {
					instance.componentDidUpdate?.(oldProps, oldState, undefined);
				}
				for (const call of calls) {
					call.call(instance);
				}
			},
		]);
	}
	changeRef(node, fresh ? null : before.ref, next.ref, () => instance);
}

// ---- Roots ----

export function createRoot(container: Element): {
	render(children: unknown): void;
	unmount(): void;
} {
	const root = new Node(
		Kind.Root,
		null,
		null,
		null,
		{ props: { children: null }, ref: null },
		false,
	);
	root.dom = container;
	listenIn?.(container);
	let started = false;
	const show = (children: unknown) => {
		if (!started) {
			started = true;
			container.textContent = "";
		}
		root.element = { props: { children }, ref: null };
		enqueue(root);
	};
	return {
		render: show,
		unmount() {
			flushSync(() => show(null));
		},
	};
}

export function createPortal(
	children: unknown,
	containerInfo: Element,
	key?: string | null,
) {
	return {
		$$typeof: PORTAL,
		key: key == null ? null : `${key}`,
		children,
		containerInfo,
	};
}
