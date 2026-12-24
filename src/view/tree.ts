/**
 * The tree of what is on the screen. A change draws the component it is in again, compares what it returns with what was
 * there, and changes the page's elements where they differ. Then the effects run: first what is taken away cleans up,
 * then refs and layout effects from the innermost out, and, once the page has been shown, the other effects.
 */

import {
	FORWARD_REF,
	Fragment,
	isIterable,
	isValidElement,
	MEMO,
	type Props,
	type Ref,
	sameProps,
	type ViewElement,
} from "./element";
import { applyProps, createHost, finishHost, forgetHost } from "./host";

export enum Kind {
	Root,
	Host,
	Text,
	Group,
	Function,
	Forward,
	Class,
	Memo,
}

interface Hook {
	state?: any;
	queue?: any[];
	/** The state a waiting change leads to, when it could be told at once. */
	eager?: { state: any };
	reducer?: (state: any, action: any) => any;
	dispatch?: (action: any) => void;
	deps?: readonly unknown[];
	effect?: "layout" | "passive";
	next?: { run: () => unknown; deps?: readonly unknown[] };
	cleanup?: (() => void) | undefined;
}

export class Node {
	children: Node[] = [];
	/** Its place among its siblings, empty ones counted. */
	slot = 0;
	readonly depth: number;
	/** The element on the page: its own (Host, Text), or the one its children go into (Root). */
	dom: any = null;
	hooks: Hook[] = [];
	instance: any = null;
	dirty = false;
	/** Drawn again even when its own state is as it was: something in it has failed. */
	forced = false;
	gone = false;
	pass = 0;
	/** Has state changed in this drawing? Set anew by a state hook while it draws: draw again. */
	changed = false;
	again = false;
	/** An error boundary that shows its error, and one that fails even so. */
	caught = false;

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
let microtask = false;
let task = false;
let thrown: { error: unknown } | undefined;

/** Kept from the start: tests put made-up clocks in their place. */
const immediate: ((call: () => void) => unknown) | undefined = (globalThis as any).setImmediate;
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
	if (working || batches > 0 || queue.length === 0) {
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
				const active = typeof document === "undefined" ? null : document.activeElement;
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

// ---- Effects ----

const removed: Node[] = [];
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
		hook.cleanup = typeof cleanup === "function" ? (cleanup as () => void) : undefined;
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
		// An element that moved has lost the keyboard.
		if (active && active !== document.activeElement && active !== document.body && active.isConnected) {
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

function changeRef(node: Node, before: Ref | undefined, after: Ref | undefined, value: () => unknown): void {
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
	if (node.kind === Kind.Host && node.dom !== null) {
		guarded(node, () => setRef(node.element.ref, null));
	}
	const own = node.kind === Kind.Host || node.kind === Kind.Text;
	for (const child of node.children) {
		remove(child, detach && !own);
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

const isBoundary = (node: Node) => node.kind === Kind.Class;

function show(boundary: Node, error: unknown): void {
	boundary.caught = true;
	console.error(error);
	boundary.instance.state = boundary.type.getDerivedStateFromError(error);
	for (const child of boundary.children) {
		take(child);
	}
	boundary.children = [];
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
		fail(at && !at.gone ? at : node, error);
		if (!node.gone) {
			// The boundary above has taken it away, or nothing is left of the root.
			take(node);
		}
	}
}

const holds = (node: Node) => node.kind === Kind.Host || node.kind === Kind.Root;

function hostAbove(node: Node): Node | null {
	let up = node.parent;
	while (up && !holds(up)) {
		up = up.parent;
	}
	return up;
}

function firstDom(node: Node): ChildNode | null {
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
		for (let index = siblings.indexOf(up) + 1; index < siblings.length; index++) {
			const dom = firstDom(siblings[index]);
			if (dom) {
				return dom;
			}
		}
	}
	return null;
}

function place(node: Node, into: Element, before: ChildNode | null): ChildNode | null {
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
	return placeChildren(node, into, before);
}

function placeChildren(node: Node, into: Element, before: ChildNode | null): ChildNode | null {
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
		return type.prototype?.isViewComponent ? Kind.Class : Kind.Function;
	}
	if (type === Fragment) {
		return Kind.Group;
	}
	switch (type?.$$typeof) {
		case FORWARD_REF:
			return Kind.Forward;
		case MEMO:
			return Kind.Memo;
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
	const list = Array.isArray(output) ? output : isIterable(output) ? [...output] : [output];
	return list.map((child) => {
		if (child == null || typeof child === "boolean") {
			return null;
		}
		if (typeof child === "string" || typeof child === "number" || typeof child === "bigint") {
			return `${child}`;
		}
		if (isValidElement(child)) {
			return child;
		}
		if (Array.isArray(child) || isIterable(child)) {
			return group(child);
		}
		throw new Error(
			`This can't be drawn (found: ${typeof child === "function" ? "a function" : `object with keys {${Object.keys(child as object).join(", ")}}`}).`,
		);
	});
}

function fits(node: Node, child: any): boolean {
	if (typeof child === "string") {
		return node.kind === Kind.Text;
	}
	return node.kind !== Kind.Text && node.type === child.type;
}

function create(child: any, parent: Node): Node {
	if (typeof child === "string") {
		return new Node(Kind.Text, null, null, parent, child, parent.svg);
	}
	const svg = child.type === "svg" || (parent.svg && parent.type !== "foreignObject");
	return new Node(kindOf(child.type), child.type, child.key, parent, child, svg);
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
		const same = found !== undefined && found.pass !== pass && fits(found, child);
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
				node.dom = createHost(node.type, node.svg);
				node.dom[NODE] = node;
			}
			drawChildren(node, next.props.children);
			placeChildren(node, node.dom, null);
			applyProps(node.dom, node.type, fresh ? null : before.props, next.props, node.svg);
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
		case Kind.Group:
			node.element = next;
			drawChildren(node, next.props.children);
			return;
		case Kind.Memo:
			if (!fresh && before.ref === next.ref && (node.type.compare ?? sameProps)(before.props, next.props)) {
				// Its element stays the one it was drawn from, so that the next comparison is with that.
				return;
			}
			node.element = next;
			drawChildren(node, { ...next, key: null, type: node.type.type });
			return;
		case Kind.Class:
			drawClass(node, next, fresh);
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

// ---- Functions and their hooks ----

let current: Node | null = null;
let hookAt = 0;

function drawFunction(node: Node, before: ViewElement, next: ViewElement, fresh: boolean): void {
	const above = current;
	const aboveAt = hookAt;
	node.changed = false;
	let output: unknown;
	let tries = 0;
	try {
		do {
			if (++tries > 25) {
				throw new Error("A component changes its own state each time it is drawn.");
			}
			current = node;
			hookAt = 0;
			node.again = false;
			output = node.kind === Kind.Forward ? node.type.render(next.props, next.ref) : node.type(next.props);
		} while (node.again);
	} finally {
		current = above;
		hookAt = aboveAt;
	}
	const forced = node.forced;
	node.forced = false;
	if (!fresh && !forced && !node.changed && before.props === next.props && before.ref === next.ref) {
		for (const hook of node.hooks) {
			hook.next = undefined;
		}
		return;
	}
	node.element = next;
	for (const hook of node.hooks) {
		if (hook.next && hook.effect === "layout" && hook.cleanup) {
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
		throw new Error("Invalid hook call. Hooks can only be called inside of the body of a function component.");
	}
	const { hooks } = current;
	if (hookAt === hooks.length) {
		hooks.push(make());
	}
	return hooks[hookAt++];
}

const sameDeps = (before: readonly unknown[] | undefined, after: readonly unknown[] | undefined) =>
	before !== undefined &&
	after !== undefined &&
	before.length === after.length &&
	after.every((value, index) => Object.is(value, before[index]));

const change = (state: any, action: any) => (typeof action === "function" ? action(state) : action);

export function useReducer(reducer: (state: any, action: any) => any, initial: any, init?: (initial: any) => any): [any, any] {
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
			state = index === 0 && own.eager ? own.eager.state : reducer(state, waiting[index]);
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
	useReducer(change, initial, typeof initial === "function" ? (make: () => any) => make() : undefined);

export const useRef = (initial?: any) => hook(() => ({ state: { current: initial } })).state;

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

function effect(kind: Hook["effect"], run: () => unknown, deps?: readonly unknown[] | null): void {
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

export const useEffect = (run: () => unknown, deps?: readonly unknown[]) => effect("passive", run, deps);
export const useLayoutEffect = (run: () => unknown, deps?: readonly unknown[]) => effect("layout", run, deps);

let ids = 0;
export const useId = (): string => hook(() => ({ state: `:r${(ids++).toString(32)}:` })).state;

export function useSyncExternalStore(subscribe: (changed: () => void) => () => void, read: () => any): any {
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


// ---- What catches an error ----

/** The only class there is: its children, or what it shows in their place once one of them has failed (`Guard`). */
export class Component {
	declare props: any;
	declare state: any;

	constructor(props: any) {
		this.props = props;
	}

	render(): unknown {
		return null;
	}
}
(Component.prototype as any).isViewComponent = true;

function drawClass(node: Node, next: ViewElement, fresh: boolean): void {
	const instance = fresh ? new node.type(next.props) : node.instance;
	node.instance = instance;
	node.forced = false;
	node.element = next;
	instance.props = next.props;
	try {
		drawChildren(node, instance.render());
	} catch (error) {
		if (node.caught) {
			throw error;
		}
		current = null;
		show(node, error);
		drawChildren(node, instance.render());
	}
	node.caught = false;
}

// ---- Roots ----

export function createRoot(container: Element): {
	render(children: unknown): void;
	unmount(): void;
} {
	const root = new Node(Kind.Root, null, null, null, { props: { children: null }, ref: null }, false);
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
