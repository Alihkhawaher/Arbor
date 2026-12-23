/** Our own runtime (sdk/packages/view). The same tests pass on React: ARBOR_VIEW=react bunx vitest run src/view.test.tsx */
import { act, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import React, {
	Children,
	Component,
	cloneElement,
	createContext,
	Fragment,
	forwardRef,
	lazy,
	memo,
	Suspense,
	useContext,
	useEffect,
	useId,
	useImperativeHandle,
	useInsertionEffect,
	useLayoutEffect,
	useReducer,
	useRef,
	useState,
	useSyncExternalStore,
} from "react"
import { createPortal, flushSync } from "react-dom"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"

afterEach(() => vi.restoreAllMocks())

const html = (node: React.ReactNode) => render(<>{node}</>).container.innerHTML

describe("what is drawn", () => {
	it("texts, numbers, lists and nothing", () => {
		expect(
			html(
				<p>
					a{1}
					{null}
					{false}
					{true}
					{undefined}
					{[<b key="x">x</b>, ["y", 0]]}
				</p>,
			),
		).toBe("<p>a1<b>x</b>y0</p>")
	})

	it("attributes as React writes them", () => {
		expect(
			html(
				<label aria-hidden={false} className="c" data-on={true} hidden htmlFor="f" tabIndex={0} title={undefined}>
					<input disabled={false} maxLength={3} readOnly type="text" />
					<a download href="#x">
						x
					</a>
					<i contentEditable={false} draggable spellCheck={false} />
				</label>,
			),
		).toBe(
			'<label aria-hidden="false" class="c" data-on="true" hidden="" for="f" tabindex="0"><input maxlength="3" readonly="" type="text"><a download="" href="#x">x</a><i contenteditable="false" draggable="true" spellcheck="false"></i></label>',
		)
	})

	it("styles: pixels where they belong, own names, and what is no longer there goes", () => {
		const { container, rerender } = render(
			<p style={{ width: 5, opacity: 0.5, zIndex: 2, margin: 0, "--own": 3, lineHeight: 2 } as any} />,
		)
		const { style } = container.firstChild as HTMLElement
		expect([
			style.width,
			style.opacity,
			style.zIndex,
			style.margin,
			style.getPropertyValue("--own"),
			style.lineHeight,
		]).toEqual(["5px", "0.5", "2", "0px", "3", "2"])
		rerender(<p style={{ width: "1em" }} />)
		expect(container.innerHTML).toBe('<p style="width: 1em;"></p>')
	})

	it("drawings: names in small letters with dashes, in the right kind of element", () => {
		const { container } = render(
			<svg viewBox="0 0 1 1">
				<path clipRule="evenodd" d="M0 0" strokeWidth={2} />
				<foreignObject>
					<div />
				</foreignObject>
			</svg>,
		)
		expect(container.innerHTML).toBe(
			'<svg viewBox="0 0 1 1"><path clip-rule="evenodd" d="M0 0" stroke-width="2"></path><foreignObject><div></div></foreignObject></svg>',
		)
		expect(container.querySelector("path")?.namespaceURI).toBe("http://www.w3.org/2000/svg")
		expect(container.querySelector("div")?.namespaceURI).toBe("http://www.w3.org/1999/xhtml")
	})

	it("ready-made HTML, changed and taken away", () => {
		const { container, rerender } = render(<p dangerouslySetInnerHTML={{ __html: "<b>1</b>" }} />)
		rerender(<p dangerouslySetInnerHTML={{ __html: "<i>2</i>" }} />)
		expect(container.innerHTML).toBe("<p><i>2</i></p>")
		rerender(<p>3</p>)
		expect(container.innerHTML).toBe("<p>3</p>")
		rerender(<p dangerouslySetInnerHTML={{ __html: "4" }} />)
		expect(container.innerHTML).toBe("<p>4</p>")
	})

	it("says what cannot be drawn", () => {
		vi.spyOn(console, "error").mockImplementation(() => {})
		expect(() => render(<p>{{ a: 1 } as any}</p>)).toThrow(/Objects are not valid as a React child/)
		const Missing = undefined as any
		expect(() => render(<Missing />)).toThrow(/Element type is invalid/)
	})
})

describe("lists", () => {
	const Item = ({ name }: { name: string }) => {
		const [first] = useState(name)
		return <li>{`${name}${first}`}</li>
	}
	const orders = ["abcde", "edcba", "bcdea", "eabcd", "ace", "xaybz", "", "abc", "cxbya", "yxabc", "abcde", "badce"]

	it("keeps each item's element and state in any order", () => {
		const List = ({ names }: { names: string }) => (
			<ul>
				{[...names].map((name) => (
					<Item key={name} name={name} />
				))}
				<li>end</li>
			</ul>
		)
		const { container, rerender } = render(<List names="" />)
		let before = new Map<string, Element>()
		for (const names of orders) {
			rerender(<List names={names} />)
			const items = [...container.querySelectorAll("li")]
			expect(items.map((item) => item.textContent)).toEqual([...[...names].map((name) => name + name), "end"])
			const now = new Map(items.map((item) => [item.textContent?.[0] ?? "", item]))
			for (const [name, item] of now) {
				if (before.has(name)) {
					expect(item).toBe(before.get(name))
				}
			}
			before = now
		}
	})

	it("something coming and going leaves its neighbours alone", () => {
		const Page = ({ on }: { on: boolean }) => (
			<div>
				{on && <b>on</b>}
				<Item name="x" />
				{on ? <i>1</i> : <u>2</u>}
			</div>
		)
		const { container, rerender } = render(<Page on={false} />)
		const item = container.querySelector("li")
		rerender(<Page on={true} />)
		expect(container.innerHTML).toBe("<div><b>on</b><li>xx</li><i>1</i></div>")
		rerender(<Page on={false} />)
		expect(container.innerHTML).toBe("<div><li>xx</li><u>2</u></div>")
		expect(container.querySelector("li")).toBe(item)
	})

	it("a component without an element of its own grows in its place", () => {
		let grow: (rows: number) => void = () => {}
		const Rows = () => {
			const [rows, setRows] = useState(0)
			grow = setRows
			return (
				<>
					{Array.from({ length: rows }, (_, row) => (
						<b key={row}>{row}</b>
					))}
				</>
			)
		}
		const { container } = render(
			<div>
				<i />
				<Fragment>
					<Rows />
				</Fragment>
				<u />
			</div>,
		)
		act(() => grow(3))
		expect(container.innerHTML).toBe("<div><i></i><b>0</b><b>1</b><b>2</b><u></u></div>")
		act(() => grow(1))
		expect(container.innerHTML).toBe("<div><i></i><b>0</b><u></u></div>")
	})

	it("another key or kind starts anew", () => {
		const { container, rerender } = render(<Item key="1" name="a" />)
		rerender(<Item key="1" name="b" />)
		expect(container.textContent).toBe("ba")
		rerender(<Item key="2" name="b" />)
		expect(container.textContent).toBe("bb")
	})
})

describe("state", () => {
	it("gathers changes, and takes them in order", () => {
		let draws = 0
		const Counter = () => {
			const [count, setCount] = useState(() => 1)
			draws++
			return (
				<button
					onClick={() => {
						setCount(5)
						setCount((now) => now + 1)
						setCount((now) => now * 2)
					}}>
					{count}
				</button>
			)
		}
		render(<Counter />)
		fireEvent.click(screen.getByRole("button"))
		expect(screen.getByRole("button").textContent).toBe("12")
		expect(draws).toBe(2)
	})

	it("the same value draws nothing below", () => {
		const child = vi.fn(() => null)
		const Child = child as unknown as React.FC
		let set: (value: number) => void = () => {}
		const Page = () => {
			const [, setValue] = useState(1)
			set = setValue
			return <Child />
		}
		render(<Page />)
		act(() => set(1))
		expect(child).toHaveBeenCalledTimes(1)
	})

	it("may be set while drawing, but not for ever", () => {
		const Follows = ({ to }: { to: number }) => {
			const [value, setValue] = useState(0)
			if (value < to) {
				setValue(value + 1)
			}
			return <b>{value}</b>
		}
		const { container } = render(<Follows to={5} />)
		expect(container.textContent).toBe("5")
		vi.spyOn(console, "error").mockImplementation(() => {})
		expect(() => render(<Follows to={1000} />)).toThrow(/Too many re-renders/)
	})

	it("stops when effects set state without end", () => {
		vi.spyOn(console, "error").mockImplementation(() => {})
		const Endless = () => {
			const [value, setValue] = useState(0)
			useLayoutEffect(() => setValue(value + 1))
			return <b>{value}</b>
		}
		expect(() => render(<Endless />)).toThrow(/Maximum update depth/)
	})

	it("a reducer sees the newest properties", () => {
		const Adds = ({ by }: { by: number }) => {
			const [sum, add] = useReducer((now: number, times: number) => now + by * times, 0)
			return <button onClick={() => add(2)}>{sum}</button>
		}
		const { rerender } = render(<Adds by={1} />)
		fireEvent.click(screen.getByRole("button"))
		rerender(<Adds by={10} />)
		fireEvent.click(screen.getByRole("button"))
		expect(screen.getByRole("button").textContent).toBe("22")
	})

	it("flushSync shows at once", () => {
		let seen: string | null = ""
		const Page = () => {
			const [text, setText] = useState("a")
			const ref = useRef<HTMLButtonElement>(null)
			return (
				<button
					onClick={() => {
						flushSync(() => setText("b"))
						seen = ref.current?.textContent ?? null
					}}
					ref={ref}>
					{text}
				</button>
			)
		}
		render(<Page />)
		fireEvent.click(screen.getByRole("button"))
		expect(seen).toBe("b")
	})
})

describe("effects and refs", () => {
	it("run and clean up in the known order", () => {
		const log: string[] = []
		const Logs = ({ name, value, children }: { name: string; value: number; children?: React.ReactNode }) => {
			useInsertionEffect(() => {
				log.push(`${name} insertion ${value}`)
				return () => void log.push(`${name} insertion off ${value}`)
			}, [value])
			useLayoutEffect(() => {
				log.push(`${name} layout ${value}`)
				return () => void log.push(`${name} layout off ${value}`)
			}, [value])
			useEffect(() => {
				log.push(`${name} effect ${value}`)
				return () => void log.push(`${name} effect off ${value}`)
			}, [value])
			return <b ref={(dom) => void log.push(`${name} ref ${dom ? "on" : "off"}`)}>{children}</b>
		}
		const page = (value: number) => (
			<Logs name="outer" value={value}>
				<Logs name="inner" value={value} />
			</Logs>
		)
		const { rerender, unmount } = render(page(1))
		const layoutOf = () => log.splice(0).filter((line) => !line.includes("insertion"))
		expect(layoutOf()).toEqual([
			"inner ref on",
			"inner layout 1",
			"outer ref on",
			"outer layout 1",
			"inner effect 1",
			"outer effect 1",
		])
		rerender(page(2))
		const again = layoutOf()
		expect(again.indexOf("inner layout off 1")).toBeLessThan(again.indexOf("inner layout 2"))
		expect(again.slice(-4)).toEqual(["inner effect off 1", "outer effect off 1", "inner effect 2", "outer effect 2"])
		unmount()
		const gone = layoutOf()
		expect(gone.sort()).toEqual(
			[
				"outer layout off 2",
				"inner layout off 2",
				"outer ref off",
				"inner ref off",
				"outer effect off 2",
				"inner effect off 2",
			].sort(),
		)
	})

	it("only when what they depend on has changed", () => {
		const run = vi.fn()
		const Page = ({ a, b }: { a: number; b: number }) => {
			useEffect(() => run(a), [a])
			return <b>{b}</b>
		}
		const { rerender } = render(<Page a={1} b={1} />)
		rerender(<Page a={1} b={2} />)
		expect(run).toHaveBeenCalledTimes(1)
		rerender(<Page a={2} b={2} />)
		expect(run).toHaveBeenCalledTimes(2)
	})

	it("gives a ref of its own making, through forwardRef and memo", () => {
		const Field = memo(
			forwardRef<{ hello: () => string }, { name: string }>(({ name }, ref) => {
				useImperativeHandle(ref, () => ({ hello: () => `hello ${name}` }), [name])
				return null
			}),
		)
		const ref = React.createRef<{ hello: () => string }>()
		const { rerender, unmount } = render(<Field name="a" ref={ref} />)
		expect(ref.current?.hello()).toBe("hello a")
		rerender(<Field name="b" ref={ref} />)
		expect(ref.current?.hello()).toBe("hello b")
		unmount()
		expect(ref.current).toBeNull()
	})

	it("memo keeps what has the same properties", () => {
		const draw = vi.fn()
		const Kept = memo(({ value }: { value: number }) => {
			draw()
			return <b>{value}</b>
		})
		const Page = ({ value, other }: { value: number; other: number }) => (
			<p title={`${other}`}>
				<Kept value={value} />
			</p>
		)
		const { rerender } = render(<Page other={1} value={1} />)
		rerender(<Page other={2} value={1} />)
		expect(draw).toHaveBeenCalledTimes(1)
		rerender(<Page other={2} value={2} />)
		expect(draw).toHaveBeenCalledTimes(2)
	})

	it("ids are of one's own and stay", () => {
		const Named = () => {
			const id = useId()
			const [first] = useState(id)
			return <b data-same={first === id} id={id} />
		}
		const { container } = render(
			<>
				<Named />
				<Named />
			</>,
		)
		const [one, two] = container.querySelectorAll("b")
		expect(one.id).not.toBe(two.id)
		expect(one.dataset.same).toBe("true")
	})

	it("follows a store outside", () => {
		let value = 1
		const calls = new Set<() => void>()
		const subscribe = (call: () => void) => {
			calls.add(call)
			return () => calls.delete(call)
		}
		const Page = () => <b>{useSyncExternalStore(subscribe, () => value)}</b>
		const { container, unmount } = render(<Page />)
		act(() => {
			value = 2
			for (const call of calls) {
				call()
			}
		})
		expect(container.textContent).toBe("2")
		unmount()
		expect(calls.size).toBe(0)
	})
})

describe("context", () => {
	it("reaches readers past a memo, and the nearest one counts", () => {
		const Color = createContext("none")
		const Reads = memo(() => <b>{useContext(Color)}</b>)
		const Between = memo(({ children }: { children: React.ReactNode }) => <p>{children}</p>)
		const inner = (
			<Between>
				<Reads />
				<Color.Consumer>{(color) => <i>{color}</i>}</Color.Consumer>
				<Color.Provider value="own">
					<Reads />
				</Color.Provider>
			</Between>
		)
		const { container, rerender } = render(<Color.Provider value="red">{inner}</Color.Provider>)
		expect(container.innerHTML).toBe("<p><b>red</b><i>red</i><b>own</b></p>")
		rerender(<Color.Provider value="blue">{inner}</Color.Provider>)
		expect(container.innerHTML).toBe("<p><b>blue</b><i>blue</i><b>own</b></p>")
		expect(render(<Reads />).container.textContent).toBe("none")
	})
})

describe("classes and errors", () => {
	class Guard extends Component<{ children: React.ReactNode; told?: (error: Error) => void }, { error?: Error }> {
		state: { error?: Error } = {}
		static getDerivedStateFromError(error: Error) {
			return { error }
		}
		componentDidCatch(error: Error) {
			this.props.told?.(error)
		}
		render() {
			return this.state.error ? (
				<button onClick={() => this.setState({ error: undefined })}>{this.state.error.message}</button>
			) : (
				this.props.children
			)
		}
	}

	it("have a life of their own", () => {
		const log: string[] = []
		class Old extends Component<{ value: number }, { more: number }> {
			state = { more: 1 }
			componentDidMount() {
				log.push("on")
				this.setState({ more: 2 }, () => log.push("called"))
			}
			componentDidUpdate(before: { value: number }, state: { more: number }) {
				log.push(`from ${before.value} ${state.more}`)
			}
			componentWillUnmount() {
				log.push("off")
			}
			render() {
				return <b>{this.props.value + this.state.more}</b>
			}
		}
		const { container, rerender, unmount } = render(<Old value={10} />)
		expect(container.textContent).toBe("12")
		rerender(<Old value={20} />)
		expect(container.textContent).toBe("22")
		unmount()
		expect(log).toEqual(["on", "from 10 1", "called", "from 10 2", "off"])
	})

	it.each(["drawing", "layout", "effect", "later"])("catch an error when %s, and can go on after it", (when) => {
		vi.spyOn(console, "error").mockImplementation(() => {})
		let bad = true
		let later: () => void = () => {}
		const Bad = () => {
			const [broken, setBroken] = useState(false)
			later = () => setBroken(true)
			if (bad && (when === "drawing" || broken)) {
				throw new Error("oh")
			}
			useLayoutEffect(() => {
				if (bad && when === "layout") {
					throw new Error("oh")
				}
			})
			useEffect(() => {
				if (bad && when === "effect") {
					throw new Error("oh")
				}
			})
			return <b>fine</b>
		}
		const told = vi.fn()
		const { container } = render(
			<div>
				<Guard told={told}>
					<p>
						<Bad />
					</p>
				</Guard>
				<i />
			</div>,
		)
		if (when === "later") {
			act(() => later())
		}
		expect(container.innerHTML).toBe("<div><button>oh</button><i></i></div>")
		expect(told).toHaveBeenCalledTimes(1)
		bad = false
		fireEvent.click(screen.getByRole("button"))
		expect(container.innerHTML).toBe("<div><p><b>fine</b></p><i></i></div>")
	})

	it("an error nobody catches takes the page away and is told", () => {
		vi.spyOn(console, "error").mockImplementation(() => {})
		const Bad = () => {
			throw new Error("oh")
		}
		const container = document.createElement("div")
		const root = createRoot(container)
		act(() => root.render(<b>good</b>))
		expect(() => act(() => root.render(<Bad />))).toThrow("oh")
		expect(container.innerHTML).toBe("")
	})
})

describe("loaded later", () => {
	it("shows the waiting text, then the part", async () => {
		let give: (module: { default: React.FC }) => void = () => {}
		const Later = lazy(() => new Promise<{ default: React.FC }>((resolve) => (give = resolve)))
		let open: (on: boolean) => void = () => {}
		const Page = () => {
			const [on, setOn] = useState(false)
			open = setOn
			return on ? <Later /> : <u />
		}
		const { container } = render(
			<Suspense fallback={<i>wait</i>}>
				<Page />
			</Suspense>,
		)
		act(() => open(true))
		expect(container.querySelector("i")).not.toBeNull()
		expect(container.querySelector("b")).toBeNull()
	})

	it("from the start", async () => {
		const Later = lazy(async () => ({ default: () => <b>here</b> }))
		const { container } = render(
			<Suspense fallback={<i>wait</i>}>
				<Later />
			</Suspense>,
		)
		expect(container.innerHTML).toBe("<i>wait</i>")
		await act(async () => {})
		expect(container.innerHTML).toBe("<b>here</b>")
	})
})

describe("events", () => {
	it("go in and out along the components, also through a portal", () => {
		const log: string[] = []
		const on = (name: string) => ({
			onClickCapture: () => void log.push(`${name} in`),
			onClick: () => void log.push(`${name} out`),
		})
		render(
			<div {...on("page")}>
				<section>
					{createPortal(
						<p {...on("dialog")}>
							<button {...on("button")} />
						</p>,
						document.body,
					)}
				</section>
			</div>,
		)
		fireEvent.click(screen.getByRole("button"))
		expect(log).toEqual(["page in", "dialog in", "button in", "button out", "dialog out", "page out"])
	})

	it("stop where they are told to, with the element they are at", () => {
		const outer = vi.fn()
		let at: unknown
		render(
			<div onClick={outer}>
				<button
					onClick={(event) => {
						at = event.currentTarget
						event.preventDefault()
						event.stopPropagation()
						expect(event.defaultPrevented && event.isDefaultPrevented() && event.isPropagationStopped()).toBe(true)
						expect((event.target as HTMLElement).tagName).toBe("B")
					}}>
					<b>x</b>
				</button>
			</div>,
		)
		fireEvent.click(screen.getByText("x"))
		expect(at).toBe(screen.getByRole("button"))
		expect(outer).not.toHaveBeenCalled()
	})

	it("a switched-off button hears no click, a list's scrolling stays its own, and focus goes up", () => {
		const click = vi.fn()
		const scroll = vi.fn()
		const focus = vi.fn()
		const blur = vi.fn()
		const { container } = render(
			<div onBlur={blur} onFocus={focus} onScroll={scroll}>
				<button disabled onClick={click} />
				<ul onScroll={scroll} />
				<input />
			</div>,
		)
		fireEvent.click(screen.getByRole("button"))
		fireEvent.scroll(container.querySelector("ul") as Element)
		act(() => screen.getByRole("textbox").focus())
		act(() => screen.getByRole("textbox").blur())
		expect([click, scroll, focus, blur].map((call) => call.mock.calls.length)).toEqual([0, 1, 1, 1])
	})

	it("entering and leaving, for each element once", () => {
		const log: string[] = []
		const on = (name: string) => ({
			onMouseEnter: () => void log.push(`${name} enter`),
			onMouseLeave: () => void log.push(`${name} leave`),
		})
		render(
			<div data-testid="a" {...on("a")}>
				<p data-testid="b" {...on("b")} />
				<p data-testid="c" {...on("c")} />
			</div>,
		)
		const [a, b, c] = ["a", "b", "c"].map((name) => screen.getByTestId(name))
		const move = (from: Element | null, to: Element | null) => {
			if (from) {
				fireEvent.mouseOut(from, { relatedTarget: to })
			}
			if (to) {
				fireEvent.mouseOver(to, { relatedTarget: from })
			}
		}
		move(null, b)
		move(b, a)
		move(a, c)
		move(c, null)
		expect(log).toEqual(["a enter", "b enter", "b leave", "c enter", "c leave", "a leave"])
	})

	it("a picture that cannot be loaded says so", () => {
		const failed = vi.fn()
		render(<img alt="x" onError={failed} src="x" />)
		fireEvent.error(screen.getByRole("img"))
		expect(failed).toHaveBeenCalledTimes(1)
	})
})

describe("fields", () => {
	it("a text field shows what its component says", async () => {
		const seen: string[] = []
		const Field = () => {
			const [text, setText] = useState("")
			return (
				<input
					onChange={(event) => {
						seen.push(event.target.value)
						if (!event.target.value.includes("x")) {
							setText(event.target.value.toUpperCase())
						}
					}}
					value={text}
				/>
			)
		}
		render(<Field />)
		const field = screen.getByRole("textbox") as HTMLInputElement
		await userEvent.setup().type(field, "axb")
		expect(field.value).toBe("AB")
		expect(seen).toEqual(["a", "Ax", "Ab"])
	})

	it("typing the same again after the program emptied it counts", async () => {
		const seen: string[] = []
		const Field = () => {
			const [text, setText] = useState("")
			return (
				<textarea
					onChange={(event) => {
						seen.push(event.target.value)
						setText(event.target.value)
					}}
					onKeyDown={(event) => event.key === "Enter" && (event.preventDefault(), setText(""))}
					value={text}
				/>
			)
		}
		render(<Field />)
		await userEvent.setup().type(screen.getByRole("textbox"), "a{Enter}a")
		expect(seen).toEqual(["a", "a"])
	})

	it("ticks, held and free", async () => {
		const held = vi.fn()
		const user = userEvent.setup()
		const Ticks = () => {
			const [on, setOn] = useState(false)
			return (
				<>
					<input aria-label="held" checked={false} onChange={held} type="checkbox" />
					<input aria-label="own" checked={on} onChange={(event) => setOn(event.target.checked)} type="checkbox" />
					<input aria-label="free" defaultChecked type="checkbox" />
				</>
			)
		}
		render(<Ticks />)
		const tick = (name: string) => screen.getByLabelText(name) as HTMLInputElement
		for (const name of ["held", "own", "free"]) {
			await user.click(tick(name))
		}
		expect(held).toHaveBeenCalledTimes(1)
		expect([tick("held").checked, tick("own").checked, tick("free").checked]).toEqual([false, true, false])
	})

	it("one of several, and a list", async () => {
		const Choice = () => {
			const [one, setOne] = useState("a")
			const [listed, setListed] = useState("2")
			return (
				<>
					{["a", "b"].map((name) => (
						<input
							aria-label={name}
							checked={one === name}
							key={name}
							name="n"
							onChange={() => setOne(name)}
							type="radio"
						/>
					))}
					<select onChange={(event) => setListed(event.target.value)} value={listed}>
						<option value="1">1</option>
						<option value="2">2</option>
					</select>
					<output>{one + listed}</output>
				</>
			)
		}
		render(<Choice />)
		const list = screen.getByRole("combobox") as HTMLSelectElement
		expect(list.value).toBe("2")
		const user = userEvent.setup()
		await user.click(screen.getByLabelText("b"))
		await user.selectOptions(list, "1")
		expect(screen.getByRole("status").textContent).toBe("b1")
		expect((screen.getByLabelText("a") as HTMLInputElement).checked).toBe(false)
	})

	it("autoFocus takes the keyboard, and an element that moves keeps it", () => {
		const Page = ({ names }: { names: string }) => (
			<div>
				{[...names].map((name) => (
					<input aria-label={name} autoFocus={name === "b"} key={name} />
				))}
			</div>
		)
		const { rerender } = render(<Page names="abc" />)
		expect(document.activeElement).toBe(screen.getByLabelText("b"))
		rerender(<Page names="bca" />)
		expect(document.activeElement).toBe(screen.getByLabelText("b"))
	})
})

describe("elements", () => {
	it("copied with other properties", () => {
		expect(html(cloneElement(<b className="a">x</b>, { title: "t" }, "y"))).toBe('<b class="a" title="t">y</b>')
	})

	it("children counted, listed and mapped", () => {
		const children = [<b key="k">1</b>, null, ["2", <i key="j" />], false]
		expect(Children.count(children)).toBe(5)
		expect(Children.toArray(children).map((child: any) => child.key ?? child)).toEqual([".$k", "2", ".2:$j"])
		expect(Children.map(["a", "b"], (child, index) => <u key={`n${index}`}>{child}</u>)?.map((child) => child.key)).toEqual([
			"n0/.0",
			"n1/.1",
		])
		expect(() => Children.only([<b key="1" />] as any)).toThrow()
	})
})
