/**
 * What a component returns: elements. Their form is React 18's, so that packages written for React can look into them.
 */

export const ELEMENT = Symbol.for("react.element");
export const PORTAL = Symbol.for("react.portal");
export const Fragment = Symbol.for("react.fragment");
export const StrictMode = Symbol.for("react.strict_mode");
export const Suspense = Symbol.for("react.suspense");
export const PROVIDER = Symbol.for("react.provider");
export const CONTEXT = Symbol.for("react.context");
export const FORWARD_REF = Symbol.for("react.forward_ref");
export const MEMO = Symbol.for("react.memo");
export const LAZY = Symbol.for("react.lazy");

export type Props = Record<string, any>;
export type Ref = ((value: any) => void) | { current: any } | null;

export interface ViewElement {
	$$typeof: symbol;
	type: any;
	key: string | null;
	ref: Ref;
	props: Props;
}

export interface Portal {
	$$typeof: symbol;
	key: string | null;
	children: unknown;
	containerInfo: Element;
}

function element(
	type: any,
	key: string | null,
	ref: Ref,
	props: Props,
): ViewElement {
	const defaults = type?.defaultProps;
	if (defaults) {
		for (const name in defaults) {
			if (props[name] === undefined) {
				props[name] = defaults[name];
			}
		}
	}
	return { $$typeof: ELEMENT, type, key, ref, props };
}

/** What JSX becomes. */
export function jsx(type: any, config: Props, maybeKey?: unknown): ViewElement {
	const { key = maybeKey, ref = null, ...props } = config;
	return element(type, key === undefined ? null : `${key}`, ref, props);
}

export function createElement(
	type: any,
	config?: Props | null,
	...children: unknown[]
): ViewElement {
	const { key, ref = null, __self, __source, ...props } = config ?? {};
	if (children.length > 0) {
		props.children = children.length === 1 ? children[0] : children;
	}
	return element(type, key === undefined ? null : `${key}`, ref, props);
}

export function cloneElement(
	from: ViewElement,
	config?: Props | null,
	...children: unknown[]
): ViewElement {
	const { key, ref, __self, __source, ...changes } = config ?? {};
	const props = { ...from.props };
	const defaults = from.type?.defaultProps;
	for (const name in changes) {
		props[name] =
			changes[name] === undefined && defaults ? defaults[name] : changes[name];
	}
	if (children.length > 0) {
		props.children = children.length === 1 ? children[0] : children;
	}
	return {
		$$typeof: ELEMENT,
		type: from.type,
		key: key === undefined ? from.key : `${key}`,
		ref: ref === undefined ? from.ref : ref,
		props,
	};
}

export function isValidElement(value: any): value is ViewElement {
	return (
		typeof value === "object" && value !== null && value.$$typeof === ELEMENT
	);
}

export function isIterable(value: any): value is Iterable<unknown> {
	return (
		typeof value === "object" &&
		value !== null &&
		typeof value[Symbol.iterator] === "function"
	);
}

const escapeKey = (key: string) =>
	key.replace(/[=:]/g, (sign) => (sign === "=" ? "=0" : "=2"));

/** Calls `visit` for every child, also in arrays in arrays. Nothing, true and false count as null. */
function walk(
	children: unknown,
	path: string,
	visit: (child: unknown, path: string) => void,
): void {
	if (Array.isArray(children) || isIterable(children)) {
		let index = 0;
		for (const child of children as Iterable<unknown>) {
			const key = (child as any)?.key;
			const name = key == null ? index.toString(36) : `$${escapeKey(`${key}`)}`;
			const at = path === "" ? `.${name}` : `${path}:${name}`;
			if (Array.isArray(child) || isIterable(child)) {
				walk(child, at, visit);
			} else {
				visit(
					typeof child === "boolean" || child === undefined ? null : child,
					at,
				);
			}
			index++;
		}
		return;
	}
	const key = (children as any)?.key;
	visit(
		typeof children === "boolean" || children === undefined ? null : children,
		key == null ? ".0" : `.$${escapeKey(`${key}`)}`,
	);
}

function mapChildren(
	children: unknown,
	make: (child: any, index: number) => unknown,
): unknown {
	if (children == null) {
		return children;
	}
	const result: unknown[] = [];
	let count = 0;
	walk(children, "", (child, path) => {
		const add = (made: unknown, at: string) => {
			if (Array.isArray(made)) {
				walk(
					made,
					`${at}/`,
					(each, inner) =>
						each !== null &&
						result.push(isValidElement(each) ? { ...each, key: inner } : each),
				);
			} else if (isValidElement(made)) {
				const own =
					made.key !== null && made.key !== (child as any)?.key
						? `${made.key.replace(/\/+/g, "$&/")}/`
						: "";
				result.push({ ...made, key: own + at });
			} else if (made != null && typeof made !== "boolean") {
				result.push(made);
			}
		};
		add(make(child, count++), path);
	});
	return result;
}

export const Children = {
	map: mapChildren,
	forEach(children: unknown, call: (child: any, index: number) => void): void {
		if (children != null) {
			let count = 0;
			walk(children, "", (child) => call(child, count++));
		}
	},
	count(children: unknown): number {
		let count = 0;
		if (children != null) {
			walk(children, "", () => count++);
		}
		return count;
	},
	toArray: (children: unknown) =>
		(mapChildren(children, (child) => child) ?? []) as unknown[],
	only(children: unknown): ViewElement {
		if (!isValidElement(children)) {
			throw new Error(
				"Children.only expected to receive a single element child.",
			);
		}
		return children;
	},
};

export function createRef<T>(): { current: T | null } {
	return { current: null };
}

export const forwardRef = (render: any) => ({ $$typeof: FORWARD_REF, render });
export const memo = (
	type: any,
	compare?: (before: any, after: any) => boolean,
) => ({ $$typeof: MEMO, type, compare: compare ?? null });

export interface Context<T = any> {
	$$typeof: symbol;
	_currentValue: T;
	Provider: any;
	Consumer: any;
	displayName?: string;
}

export function createContext<T>(value: T): Context<T> {
	const context = { $$typeof: CONTEXT, _currentValue: value } as Context<T>;
	context.Provider = { $$typeof: PROVIDER, _context: context };
	context.Consumer = context;
	return context;
}

/** A component that is loaded when it is first drawn. */
export function lazy(load: () => Promise<{ default: any }>) {
	let state: {
		promise?: Promise<void>;
		type?: any;
		error?: unknown;
		done?: boolean;
	} = {};
	return {
		$$typeof: LAZY,
		get(): any {
			state.promise ??= load().then(
				(module) => {
					state = { ...state, done: true, type: module.default };
				},
				(error) => {
					state = { ...state, done: true, error };
				},
			);
			if (!state.done) {
				throw state.promise;
			}
			if (state.error !== undefined) {
				throw state.error;
			}
			return state.type;
		},
	};
}

export function sameProps(before: Props, after: Props): boolean {
	if (Object.is(before, after)) {
		return true;
	}
	const names = Object.keys(before);
	return (
		names.length === Object.keys(after).length &&
		names.every(
			(name) =>
				Object.hasOwn(after, name) && Object.is(before[name], after[name]),
		)
	);
}
