import { type RefObject, useEffect, useRef, useState } from "react"

/** Runs `effect` once, when the component appears. */
export function useMount(effect: () => void) {
	// biome-ignore lint/correctness/useExhaustiveDependencies: once, by design
	useEffect(() => {
		effect()
	}, [])
}

/** Listens to an event of the window for as long as the component is shown. */
export function useWindowEvent<K extends keyof WindowEventMap>(
	name: K,
	handler: (event: WindowEventMap[K]) => void,
	options?: { passive?: boolean },
) {
	const passive = options?.passive
	useEffect(() => {
		window.addEventListener(name, handler, { passive })
		return () => window.removeEventListener(name, handler)
	}, [name, handler, passive])
}

/** Calls `onClickAway` when the mouse or a finger goes down outside the element. */
export function useClickAway(ref: RefObject<HTMLElement | null>, onClickAway: (event: Event) => void) {
	const latest = useRef(onClickAway)
	useEffect(() => {
		latest.current = onClickAway
	}, [onClickAway])
	useEffect(() => {
		const handler = (event: Event) => {
			if (ref.current && !ref.current.contains(event.target as Node)) {
				latest.current(event)
			}
		}
		document.addEventListener("mousedown", handler)
		document.addEventListener("touchstart", handler)
		return () => {
			document.removeEventListener("mousedown", handler)
			document.removeEventListener("touchstart", handler)
		}
	}, [ref])
}

/** The window's inner size, kept up to date. */
export function useWindowSize() {
	const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight })
	useEffect(() => {
		let frame = 0
		const onResize = () => {
			cancelAnimationFrame(frame)
			frame = requestAnimationFrame(() => setSize({ width: window.innerWidth, height: window.innerHeight }))
		}
		window.addEventListener("resize", onResize)
		return () => {
			cancelAnimationFrame(frame)
			window.removeEventListener("resize", onResize)
		}
	}, [])
	return size
}
