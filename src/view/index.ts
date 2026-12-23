/** Draws Arbor's pages: components with hooks. This file gives them their types; how it works is in `tree.ts`. */

import "./events";
import * as element from "./element";
import type { Context, ViewElement } from "./element";
import * as tree from "./tree";

export { type Context, Fragment, type ViewElement } from "./element";
export type { Attributes, Happening, Style } from "./jsx";
/** `act`: for tests, draws what is waiting before it returns. */
export { act, createPortal, createRoot, flushSync, useId } from "./tree";

/** What stands between two tags. Nothing, true and false show nothing. */
export type Child = ViewElement | ReturnType<typeof tree.createPortal> | string | number | boolean | null | undefined | Child[];
export type Setter<T> = (next: T | ((now: T) => T)) => void;
export type Holder<T> = { current: T };
type Deps = readonly unknown[];
/** What `run` returns cleans up before the next run and at the end. */
type Effect = (run: () => void | (() => void), deps?: Deps) => void;

export const useState = tree.useState as <T>(first: T | (() => T)) => [T, Setter<T>];
export const useReducer = tree.useReducer as <T, A>(step: (state: T, action: A) => T, first: T) => [T, (action: A) => void];
export const useRef = tree.useRef as <T>(first: T) => Holder<T>;
export const useMemo = tree.useMemo as <T>(make: () => T, deps: Deps) => T;
export const useCallback = tree.useCallback as <T>(call: T, deps: Deps) => T;
/** After the page has been shown. */
export const useEffect = tree.useEffect as Effect;
/** Before it is shown: to measure and to move. */
export const useLayoutEffect = tree.useLayoutEffect as Effect;
/** Follows something outside: `read` must give the same value as long as nothing changed. */
export const useStore = tree.useSyncExternalStore as <T>(subscribe: (changed: () => void) => () => void, read: () => T) => T;
export const createContext = element.createContext as <T>(value: T) => Context<T>;
export const useContext = tree.useContext as <T>(context: Context<T>) => T;
/** Draws again only when a property has changed, or when `same` says that they differ. */
export const memo = element.memo as unknown as <C extends (props: never) => unknown>(
	component: C,
	same?: (before: Parameters<C>[0], after: Parameters<C>[0]) => boolean,
) => C;

/** Shows `instead` in place of its children when one of them fails, so that one bad row doesn't take the page with it. */
export class Guard extends tree.Component {
	declare props: { instead: (error: unknown) => Child; children?: Child };
	state: { error?: unknown; failed: boolean } = { failed: false };
	static getDerivedStateFromError = (error: unknown) => ({ error, failed: true });
	render(): Child {
		return this.state.failed ? this.props.instead(this.state.error) : this.props.children;
	}
}
