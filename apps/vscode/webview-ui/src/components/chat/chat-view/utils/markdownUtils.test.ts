import { describe, expect, it } from "vitest"
import { convertHtmlToMarkdown } from "./markdownUtils"

describe("convertHtmlToMarkdown", () => {
	it("keeps headings, emphasis, links and code", () => {
		const html = `<h2>Title</h2><p>A <strong>bold</strong>, <em>slanted</em> <a href="https://example.com">link</a> to <code>a_b*c</code>.</p>`
		expect(convertHtmlToMarkdown(html)).toBe("## Title\n\nA __bold__, *slanted* [link](https://example.com) to `a_b*c`.")
	})

	it("adds no backslashes", () => {
		expect(convertHtmlToMarkdown("<p>snake_case, Array&lt;T&gt; [x] 1. #</p>")).toBe("snake_case, Array<T> [x] 1. #")
	})

	it("turns a table into a Markdown table", () => {
		const html =
			"<table><thead><tr><th>Name</th><th>Use</th></tr></thead><tbody><tr><td>a|b</td><td><code>x</code></td></tr></tbody></table>"
		expect(convertHtmlToMarkdown(html)).toBe("| Name | Use |\n| --- | --- |\n| a\\|b | `x` |")
	})

	it("keeps lists and code blocks", () => {
		expect(convertHtmlToMarkdown("<ul><li>one</li><li>two</li></ul>")).toBe("- one\n- two")
		expect(convertHtmlToMarkdown('<ol start="3"><li>c<ul><li>in</li></ul></li><li>d</li></ol>')).toBe("3. c\n   - in\n4. d")
		expect(convertHtmlToMarkdown('<pre><code class="language-ts">const a = 1\n</code></pre>')).toBe("```ts\nconst a = 1\n```")
	})
})
