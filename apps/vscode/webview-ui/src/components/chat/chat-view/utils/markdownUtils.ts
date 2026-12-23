import TurndownService from "turndown"

let service: TurndownService | undefined

const cellsOf = (row: Element) =>
	[...row.children]
		.filter((cell) => /^T[HD]$/.test(cell.nodeName))
		.map((cell) =>
			converter()
				.turndown(cell.innerHTML)
				.replace(/\s*\n\s*/g, " ")
				.replace(/\|/g, "\\|"),
		)

function converter(): TurndownService {
	if (!service) {
		service = new TurndownService({
			headingStyle: "atx",
			hr: "---",
			bulletListMarker: "-",
			codeBlockStyle: "fenced",
			emDelimiter: "*",
			strongDelimiter: "__",
		})
		// What is copied goes into another chat or a file, where backslashes before signs are in the way.
		service.escape = (text) => text
		// As Turndown's own, with one space after the bullet, not three.
		service.addRule("listItem", {
			filter: "li",
			replacement: (content, item) => {
				const list = item.parentElement
				const number = Number(list?.getAttribute("start") ?? 1) + [...(list?.children ?? [])].indexOf(item)
				const bullet = list?.nodeName === "OL" ? `${number}. ` : "- "
				const text = content.trim().replace(/\n/g, `\n${" ".repeat(bullet.length)}`)
				return bullet + text + (item.nextSibling ? "\n" : "")
			},
		})
		service.addRule("strikethrough", { filter: ["del", "s"], replacement: (content) => `~~${content}~~` })
		service.addRule("table", {
			filter: "table",
			replacement: (_content, table) => {
				const rows = [...(table as Element).querySelectorAll("tr")].map(cellsOf).filter((row) => row.length > 0)
				if (rows.length === 0) {
					return ""
				}
				const lines = rows.map((row) => `| ${row.join(" | ")} |`)
				lines.splice(1, 0, `| ${rows[0].map(() => "---").join(" | ")} |`)
				return `\n\n${lines.join("\n")}\n\n`
			},
		})
	}
	return service
}

/** Selected HTML as Markdown, for the clipboard. */
export function convertHtmlToMarkdown(html: string): string {
	return converter().turndown(html)
}
