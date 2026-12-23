// Fork: every file the chat's text names opens with a click.
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fileOfLink, mayBeFilePath, wrapSpacedMedia } from "./ForkFileLinks"
import MarkdownBlock from "./MarkdownBlock"

const files = new Set([
	"one.txt",
	"src/two.ts",
	"src\\two.ts",
	"src/with space (1).md",
	"C:\\work\\three.txt",
	"src/two.ts:12",
	"docs/guide.md",
	"notes.md",
])
const asked: string[] = []
const opened: string[] = []
const shownMedia: string[] = []
vi.mock("@/services/grpc-client", () => ({
	FileServiceClient: {
		ifFileExistsRelativePath: async ({ value }: { value: string }) => {
			asked.push(value)
			return { value: files.has(value) }
		},
		openFileRelativePath: async ({ value }: { value: string }) => {
			opened.push(value)
			return {}
		},
		readMediaFile: async ({ value }: { value: string }) => {
			shownMedia.push(value)
			return { value: "data:image/png;base64,AAAA" }
		},
	},
	StateServiceClient: {},
}))
vi.mock("@/context/ExtensionStateContext", () => ({ useExtensionState: () => ({ mode: "act" }) }))

describe("file names in the chat", () => {
	beforeEach(() => {
		asked.length = 0
		opened.length = 0
	})

	it("leaves an example in code as it is written", () => {
		const image = "![logo](my logo.png)"
		const wrapped = "![logo](<my logo.png>)"
		for (const code of [
			"`" + image + "`",
			"- x\n  ```md\n  " + image + "\n  ```\n",
			"```\n" + image,
			"~~~\n" + image + "\n~~~",
		]) {
			expect(wrapSpacedMedia(code)).toBe(code)
			expect(wrapSpacedMedia(`${image}\n\n${code}`)).toBe(`${wrapped}\n\n${code}`)
		}
		expect(wrapSpacedMedia(`a \` b ${image}`)).toBe(`a \` b ${wrapped}`)
	})

	it("shows a picture on this computer inline, however its path is written; a web picture still asks", async () => {
		URL.createObjectURL = vi.fn(() => "blob:made-up")
		URL.revokeObjectURL = vi.fn()
		shownMedia.length = 0
		const paths = [
			"C:\\work\\photo.png",
			"C:\\work\\.out\\_1.png",
			"C:/work/a.jpg",
			"out/b.webp",
			"C:\\my folder\\c d.png",
			"C:\\out(1)\\g.png",
		]
		render(
			<MarkdownBlock
				markdown={[
					...paths.map((path) => `![made](${path})`),
					"![e](<C:\\my folder\\e.png>)",
					"![f](file:///C:/work/f.png)",
					"![w](https://example.com/w.png)",
				].join("\n\n")}
			/>,
		)
		await waitFor(() => expect(document.querySelectorAll('img[src="blob:made-up"]')).toHaveLength(8))
		expect([...shownMedia].sort()).toEqual([...paths, "C:\\my folder\\e.png", "C:/work/f.png"].sort())
		expect(screen.getByText(/External image blocked/)).toBeTruthy()
	})

	it("knows what may be a path", () => {
		for (const text of [
			"one.txt",
			"src\\two.ts",
			"src/with space (1).md",
			"C:\\work\\three.txt",
			"src/two.ts:12",
			"Makefile",
		]) {
			expect(mayBeFilePath(text), text).toBe(true)
		}
		for (const text of [
			"npm run build",
			"\\\\server\\share\\a.txt",
			"//server/a.txt",
			"https://x.io/a.ts",
			"src/",
			"a|b",
			"",
		]) {
			expect(mayBeFilePath(text), text).toBe(false)
		}
		expect(fileOfLink("src/with%20space%20(1).md")).toBe("src/with space (1).md")
		expect(fileOfLink("file:///C:/work/three.txt")).toBe("C:/work/three.txt")
		expect(fileOfLink("https://example.com/a.md")).toBeUndefined()
		expect(fileOfLink("#heading")).toBeUndefined()
	})

	it("makes each file a link, in code, in plain text and in Markdown links, and opens it", async () => {
		render(
			<MarkdownBlock
				markdown={[
					"- `one.txt`",
					"- `src\\two.ts`",
					"- `src/with space (1).md`",
					"- `C:\\work\\three.txt`",
					"- `src/two.ts:12`",
					"- see notes.md, then **docs/guide.md**.",
					"- [the guide](docs/guide.md) and [a page](https://example.com/a.md)",
					"- `npm run build` and `missing.ts` and \\\\server\\share\\x.txt",
				].join("\n")}
			/>,
		)
		await waitFor(() => expect(screen.getAllByTitle(/^Open /)).toHaveLength(8))
		fireEvent.click(screen.getByTitle("Open C:\\work\\three.txt in editor"))
		fireEvent.click(screen.getByText("the guide"))
		fireEvent.click(screen.getByText("notes.md"))
		expect(opened).toEqual(["C:\\work\\three.txt", "docs/guide.md", "notes.md"])
		expect(screen.getByText("missing.ts").closest("button")).toBeNull()
		expect(asked.some((value) => value.startsWith("\\\\"))).toBe(false)
		expect(asked).not.toContain("npm run build")
	})
})
