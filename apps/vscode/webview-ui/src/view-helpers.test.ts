/** The helpers beside the runtime: class names and search (sdk/packages/view). */
import { cn, kinds } from "@arbor/view/classes"
import { Finder, marked } from "@arbor/view/search"
import { describe, expect, it } from "vitest"

describe("class names", () => {
	it("joins what is there", () => {
		expect(cn("a", false, null, ["b", { c: true, d: false }], undefined, 0)).toBe("a b c")
	})

	it.each([
		["px-2 py-1 p-3", "p-3"],
		["p-3 px-2", "p-3 px-2"],
		["text-sm text-link", "text-sm text-link"],
		["text-sm text-link text-[15px] text-(--a)", "text-[15px] text-(--a)"],
		["border border-accent/20 border-0", "border-accent/20 border-0"],
		["border-l-4 border-0", "border-0"],
		["hover:p-1 p-2 hover:p-3", "p-2 hover:p-3"],
		["!p-1 p-2", "!p-1 p-2"],
		["size-4 w-2", "size-4 w-2"],
		["w-2 h-2 size-4", "size-4"],
		["flex hidden", "hidden"],
		["flex flex-1 flex-col flex-row", "flex flex-1 flex-row"],
		["shadow-sm shadow-accent/50 shadow-none", "shadow-accent/50 shadow-none"],
		["-mt-1 mt-2", "mt-2"],
		["bg-link bg-[url(x)] bg-code", "bg-[url(x)] bg-code"],
		["[&_svg]:size-2 [&_svg]:size-3", "[&_svg]:size-3"],
		["my-own-name my-2", "my-own-name my-2"],
		["text-left [direction:rtl] [direction:ltr]", "text-left [direction:ltr]"],
		["[direction:rtl] [scrollbar-width:none]", "[direction:rtl] [scrollbar-width:none]"],
		["hover:[--a:1px] [--a:2px] hover:[--a:url(x:y)]", "[--a:2px] hover:[--a:url(x:y)]"],
	])("the later of two that set the same: %s", (given, left) => {
		expect(cn(given)).toBe(left)
	})

	it("kinds of a component", () => {
		const button = kinds("base", {
			variants: { size: { big: "b", small: "s" }, on: { true: "yes", false: "no" } },
			defaultVariants: { size: "small" },
		})
		expect(button()).toBe("base s")
		expect(button({ size: "big", on: false, className: "own" })).toBe("base b no own")
	})
})

describe("search", () => {
	const models = [
		"claude-opus-4-6",
		"claude-sonnet-4-6",
		"gpt-4o",
		"gpt-4o-mini",
		"qwen3-coder-30b",
		"deepseek-v3.2",
		"llama-3.3-70b",
	]
	const find = (typed: string) => new Finder(models).search(typed).map(({ item }) => item)

	it.each([
		["gpt", ["gpt-4o", "gpt-4o-mini"]],
		["GPT4o", ["gpt-4o", "gpt-4o-mini"]],
		["op46", ["claude-opus-4-6"]],
		["4-6 opus", ["claude-opus-4-6"]],
		["cluade", ["claude-opus-4-6", "claude-sonnet-4-6"]],
		["deepseak", ["deepseek-v3.2"]],
		["70b", ["llama-3.3-70b"]],
		["nothing", []],
		["", []],
	])("%s", (typed, found) => {
		expect(find(typed)).toEqual(found)
	})

	it("a word at the start comes before one in the middle, however far in the text", () => {
		const texts = ["the aqueduct", "x".repeat(300) + " aqueducts of Rome", "aqueduct"]
		expect(new Finder(texts).search("aqueduct").map(({ item }) => item)).toEqual(["aqueduct", "the aqueduct", texts[1]])
	})

	it("marks what was found, and nothing in a name becomes HTML", () => {
		const items = [{ id: "1", html: "<b>gpt-4o" }]
		expect(marked(new Finder(items, ["html"]).search("4o gpt"), "m")).toEqual([
			{ id: "1", html: '&lt;b&gt;<span class="m">gpt</span>-<span class="m">4o</span>' },
		])
	})

	it("is quick in many long texts", () => {
		const many = Array.from({ length: 3000 }, (_, i) => `src/components/part-${i}/some-long-name-of-a-file-${i}.test.tsx`)
		const start = performance.now()
		new Finder(many).search("comonents file 2999")
		new Finder(["a-".repeat(5000)]).search("aaaaaaaaaaaaaaaaaaaaaaaaaaaaab")
		expect(performance.now() - start).toBeLessThan(1500)
	})
})
