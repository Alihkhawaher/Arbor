/** What a component returns: elements. */

export const ELEMENT = Symbol("element");
export const PORTAL = Symbol("portal");
export const Fragment = Symbol("fragment");
export const PROVIDER = Symbol("provider");
export const CONTEXT = Symbol("context");
export const FORWARD_REF = Symbol("forward_ref");
export const MEMO = Symbol("memo");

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

function element(type: any, key: string | null, ref: Ref, props: Props): ViewElement {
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

export function createElement(type: any, config?: Props | null, ...children: unknown[]): ViewElement {
	const { key, ref = null, __self, __source, ...props } = config ?? {};
	if (children.length > 0) {
		props.children = children.length === 1 ? children[0] : children;
	}
	return element(type, key === undefined ? null : `${key}`, ref, props);
}

export function isValidElement(value: any): value is ViewElement {
	return typeof value === "object" && value !== null && value.$$typeof === ELEMENT;
}

export function isIterable(value: any): value is Iterable<unknown> {
	return typeof value === "object" && value !== null && typeof value[Symbol.iterator] === "function";
}

export const forwardRef = (render: any) => ({ $$typeof: FORWARD_REF, render });
export const memo = (type: any, compare?: (before: any, after: any) => boolean) => ({
	$$typeof: MEMO,
	type,
	compare: compare ?? null,
});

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

export function sameProps(before: Props, after: Props): boolean {
	if (Object.is(before, after)) {
		return true;
	}
	const names = Object.keys(before);
	return (
		names.length === Object.keys(after).length &&
		names.every((name) => Object.hasOwn(after, name) && Object.is(before[name], after[name]))
	);
}
