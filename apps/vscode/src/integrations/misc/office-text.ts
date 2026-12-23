import { inflateRawSync } from "node:zlib"

/**
 * The text of Word (.docx) and Excel (.xlsx) files. Both are zip files of XML, and only their text is wanted here, so
 * this reads the few parts that hold it: no styles, pictures or formulas' working.
 */

/** No part of a real document is near this; a file made to fill the memory is. */
const MAX_PART_BYTES = 256 * 1024 * 1024
const MAX_ROWS = 50_000
const MAX_COLUMNS = 16_384

type ZipParts = { read(name: string): string | undefined }

function openZip(file: Buffer): ZipParts {
	// The list of files is at the end, before a comment of up to 65,535 bytes.
	let end = file.length - 22
	const first = Math.max(0, end - 0xffff)
	while (end >= first && file.readUInt32LE(end) !== 0x06054b50) {
		end--
	}
	if (end < first) {
		throw new Error("not a zip file, or it is damaged")
	}
	const entries = new Map<string, { method: number; size: number; offset: number }>()
	let at = file.readUInt32LE(end + 16)
	for (let left = file.readUInt16LE(end + 10); left > 0; left--) {
		if (file.readUInt32LE(at) !== 0x02014b50) {
			throw new Error("the zip file's list of parts is damaged")
		}
		const nameLength = file.readUInt16LE(at + 28)
		const name = file.toString("utf8", at + 46, at + 46 + nameLength).replace(/\\/g, "/")
		entries.set(name.toLowerCase(), {
			method: file.readUInt16LE(at + 10),
			size: file.readUInt32LE(at + 20),
			offset: file.readUInt32LE(at + 42),
		})
		at += 46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32)
	}
	return {
		read(name) {
			const entry = entries.get(name.replace(/^\//, "").toLowerCase())
			if (!entry) {
				return undefined
			}
			const start = entry.offset + 30 + file.readUInt16LE(entry.offset + 26) + file.readUInt16LE(entry.offset + 28)
			const packed = file.subarray(start, start + entry.size)
			if (entry.method === 0) {
				return decodeXml(packed)
			}
			if (entry.method === 8) {
				return decodeXml(inflateRawSync(packed, { maxOutputLength: MAX_PART_BYTES }))
			}
			throw new Error("the zip file is packed in a way that can't be read")
		},
	}
}

function decodeXml(bytes: Buffer): string {
	if (bytes[0] === 0xff && bytes[1] === 0xfe) {
		return bytes.toString("utf16le", 2)
	}
	return bytes.toString("utf8", bytes[0] === 0xef && bytes[1] === 0xbb ? 3 : 0)
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }

function unescapeXml(text: string): string {
	return text.includes("&")
		? text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, decimal, name) => {
				const code = hex ? Number.parseInt(hex, 16) : decimal ? Number.parseInt(decimal, 10) : undefined
				if (code === undefined) {
					return NAMED[name] ?? all
				}
				return code <= 0x10ffff ? String.fromCodePoint(code) : all
			})
		: text
}

/** An attribute by its name without a prefix ("id" finds `r:id`). */
function attribute(attributes: string, name: string): string | undefined {
	const match = new RegExp(`(?:^|\\s)(?:[\\w.-]+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes)
	return match ? unescapeXml(match[1] ?? match[2] ?? "") : undefined
}

interface XmlVisitor {
	/** `true` leaves out everything inside this element, and its close. */
	open(name: string, attributes: string): unknown
	close(name: string): void
	text?(text: string): void
}

const XML_TOKEN =
	/<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([^\s<>/!?]+)((?:"[^"]*"|'[^']*'|[^"'<>])*?)(\/?)>|<[!?][^>]*>|([^<]+)/g

/** Calls the visitor for every element and text, by names without their prefix. */
function walkXml(xml: string, visitor: XmlVisitor): void {
	let skipped = 0
	for (const [, cdata, closing, tag, attributes, empty, text] of xml.matchAll(XML_TOKEN)) {
		if (tag === undefined) {
			if (skipped === 0 && (cdata !== undefined || text !== undefined)) {
				visitor.text?.(cdata ?? unescapeXml(text))
			}
			continue
		}
		const name = tag.slice(tag.indexOf(":") + 1)
		if (skipped > 0) {
			skipped += closing ? -1 : empty ? 0 : 1
		} else if (closing) {
			visitor.close(name)
		} else if (visitor.open(name, attributes) === true) {
			skipped = empty ? 0 : 1
		} else if (empty) {
			visitor.close(name)
		}
	}
}

/** What a part points to, by id: `{ rId1: "xl/worksheets/sheet1.xml" }`. Addresses outside the file stay as they are. */
function relations(zip: ZipParts, part: string): Map<string, { target: string; type: string }> {
	const folder = part.slice(0, part.lastIndexOf("/") + 1)
	const found = new Map<string, { target: string; type: string }>()
	walkXml(zip.read(`${folder}_rels/${part.slice(folder.length)}.rels`) ?? "", {
		open(name, attributes) {
			const id = attribute(attributes, "Id")
			const target = attribute(attributes, "Target")
			if (name === "Relationship" && id && target !== undefined) {
				const outside = attribute(attributes, "TargetMode") === "External"
				const inside = () => decodeURI(new URL(target, `file:///${folder}`).pathname).slice(1)
				found.set(id, { target: outside ? target : inside(), type: attribute(attributes, "Type") ?? "" })
			}
		},
		close() {},
	})
	return found
}

function mainPart(zip: ZipParts, usual: string): string {
	const main = [...relations(zip, "").values()].find((relation) => relation.type.endsWith("/officeDocument"))
	return main?.target ?? usual
}

/** A Word document's text: a blank line between paragraphs. Text that was deleted with changes tracked is left out. */
export function extractDocxText(file: Buffer): string {
	const zip = openZip(file)
	const xml = zip.read(mainPart(zip, "word/document.xml"))
	if (xml === undefined) {
		throw new Error("it has no Word document inside")
	}
	// `Fallback` repeats what the element beside it holds, for older versions of Word.
	const left = new Set(["pPr", "rPr", "sectPr", "tblPr", "del", "delText", "instrText", "Fallback"])
	let text = ""
	// A text box is a paragraph inside a paragraph; its text comes after the one it stands in.
	const paragraphs: string[] = []
	let boxes = ""
	const add = (piece: string) => {
		if (paragraphs.length > 0) {
			paragraphs[paragraphs.length - 1] += piece
		}
	}
	let inText = false
	walkXml(xml, {
		open(name) {
			if (left.has(name)) {
				return true
			}
			if (name === "p") {
				paragraphs.push("")
			} else if (name === "t") {
				inText = true
			} else if (name === "tab") {
				add("\t")
			} else if (name === "br" || name === "cr") {
				add("\n")
			} else if (name === "noBreakHyphen") {
				add("-")
			}
			return false
		},
		close(name) {
			if (name === "p") {
				const paragraph = `${paragraphs.pop() ?? ""}\n\n`
				if (paragraphs.length > 0) {
					boxes += paragraph
				} else {
					text += paragraph + boxes
					boxes = ""
				}
			} else if (name === "t") {
				inText = false
			}
		},
		text(piece) {
			if (inText) {
				add(piece)
			}
		},
	})
	return text
}

/** Excel writes characters XML can't hold as `_x000D_`. */
const unescapeCell = (text: string) =>
	text.replace(/_x([\da-f]{4})_/gi, (_all, code) => String.fromCharCode(Number.parseInt(code, 16)))

/** The texts of a list of `<si>`, or of one cell's `<is>`. The reading aids of Japanese text (`rPh`) are left out. */
function richTexts(xml: string, element: string): string[] {
	const texts: string[] = []
	let current = ""
	let inText = false
	walkXml(xml, {
		open(name) {
			if (name === "rPh") {
				return true
			}
			if (name === element) {
				current = ""
			}
			inText = name === "t"
			return false
		},
		close(name) {
			if (name === element) {
				texts.push(unescapeCell(current))
			}
			inText = false
		},
		text(piece) {
			if (inText) {
				current += piece
			}
		},
	})
	return texts
}

/** Excel's own numbered formats that show a date or a time. */
const isBuiltInDate = (id: number) =>
	(id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58)

/** For every cell style, whether it shows a number as a date. */
function dateStyles(xml: string): boolean[] {
	const custom = new Map<number, boolean>()
	const styles: boolean[] = []
	let inCellStyles = false
	walkXml(xml, {
		open(name, attributes) {
			if (name === "numFmt") {
				const code = (attribute(attributes, "formatCode") ?? "").replace(/\[[^\]]*\]|"[^"]*"|\\./g, "")
				custom.set(Number(attribute(attributes, "numFmtId")), /[ymdhs]/i.test(code))
			} else if (name === "cellXfs") {
				inCellStyles = true
			} else if (name === "xf" && inCellStyles) {
				const id = Number(attribute(attributes, "numFmtId") ?? 0)
				styles.push(custom.get(id) ?? isBuiltInDate(id))
			}
		},
		close(name) {
			if (name === "cellXfs") {
				inCellStyles = false
			}
		},
	})
	return styles
}

/** Days since 1900 (or 1904, in files from old Macs) as a date. Excel counts a 29 February 1900 that never was. */
function dateText(days: number, from1904: boolean): string {
	const since1970 = days - (from1904 ? 24_107 : days < 60 ? 25_568 : 25_569)
	const date = new Date(Math.round(since1970 * 86_400_000))
	return Number.isNaN(date.getTime()) ? String(days) : date.toISOString().split("T")[0]
}

function columnNumber(reference: string): number {
	let column = 0
	for (const letter of /^[A-Z]+/i.exec(reference)?.[0].toUpperCase() ?? "") {
		column = column * 26 + letter.charCodeAt(0) - 64
	}
	return column
}

/** An Excel workbook's text: every visible sheet, a line per row that has something in it, a tab between cells. */
export function extractXlsxText(file: Buffer): string {
	const zip = openZip(file)
	const workbookPart = mainPart(zip, "xl/workbook.xml")
	const workbook = zip.read(workbookPart)
	if (workbook === undefined) {
		throw new Error("it has no Excel workbook inside")
	}
	const parts = relations(zip, workbookPart)
	const related = (type: string) => {
		const part = [...parts.values()].find((relation) => relation.type.endsWith(`/${type}`))
		return (part && zip.read(part.target)) ?? ""
	}
	const strings = richTexts(related("sharedStrings"), "si")
	const dates = dateStyles(related("styles"))

	let from1904 = false
	const sheets: Array<{ name: string; part: string }> = []
	walkXml(workbook, {
		open(name, attributes) {
			if (name === "workbookPr") {
				from1904 = /^(1|true)$/.test(attribute(attributes, "date1904") ?? "")
			} else if (name === "sheet" && !/hidden/i.test(attribute(attributes, "state") ?? "")) {
				// `id` with a prefix is the relation; `sheetId` is another number.
				const relation = parts.get(attribute(attributes, "id") ?? "")
				if (relation?.type.endsWith("/worksheet")) {
					sheets.push({ name: attribute(attributes, "name") ?? "", part: relation.target })
				}
			}
		},
		close() {},
	})

	let text = ""
	for (const sheet of sheets) {
		text += `--- Sheet: ${sheet.name} ---\n${sheetText(zip, sheet.part, { strings, dates, from1904 })}\n`
	}
	return text.trim()
}

function sheetText(zip: ZipParts, part: string, book: { strings: string[]; dates: boolean[]; from1904: boolean }): string {
	const xml = zip.read(part) ?? ""
	const links = new Map<string, string>()
	const targets = relations(zip, part)
	// The links come after the cells, so they are read first.
	const linksAt = xml.search(/<(?:[\w.-]+:)?hyperlinks[\s>]/)
	walkXml(linksAt < 0 ? "" : xml.slice(linksAt), {
		open(name, attributes) {
			const target = name === "hyperlink" ? targets.get(attribute(attributes, "id") ?? "")?.target : undefined
			if (target) {
				links.set(attribute(attributes, "ref") ?? "", target)
			}
		},
		close() {},
	})

	let text = ""
	let rowNumber = 0
	let row: string[] = []
	let cell = { reference: "", type: "", style: 0, value: "", formula: "", hasFormula: false }
	let inside = ""
	let tooLong = false

	const cellText = (): string => {
		const { type, value } = cell
		if (type === "e" && value) {
			return `[Error: ${value}]`
		}
		if (type === "s") {
			return book.strings[Number(value)] ?? ""
		}
		if (type === "b") {
			return value === "1" ? "true" : "false"
		}
		if (type === "str" || type === "inlineStr" || type === "d") {
			return type === "d" ? value.split("T")[0] : unescapeCell(value)
		}
		if (value === "") {
			return cell.hasFormula && cell.formula ? `[Formula: ${cell.formula}]` : ""
		}
		const number = Number(value)
		if (Number.isNaN(number)) {
			return value
		}
		return book.dates[cell.style] ? dateText(number, book.from1904) : String(number)
	}

	walkXml(xml, {
		open(name, attributes) {
			if (tooLong || name === "rPh") {
				return true
			}
			if (name === "row") {
				rowNumber = Number(attribute(attributes, "r") ?? rowNumber + 1)
				row = []
				if (rowNumber > MAX_ROWS) {
					text += `[... truncated at row ${rowNumber} ...]\n`
					tooLong = true
					return true
				}
			} else if (name === "c") {
				cell = {
					reference: attribute(attributes, "r") ?? "",
					type: attribute(attributes, "t") ?? "n",
					style: Number(attribute(attributes, "s") ?? 0),
					value: "",
					formula: "",
					hasFormula: false,
				}
			} else if (name === "f") {
				cell.hasFormula = true
			}
			inside = name
			return false
		},
		close(name) {
			if (name === "c") {
				const column = columnNumber(cell.reference) || row.length + 1
				if (column <= MAX_COLUMNS) {
					while (row.length < column) {
						row.push("")
					}
					const link = links.get(cell.reference)
					const shown = cellText()
					row[column - 1] = link && shown ? `${shown} (${link})` : shown
				}
			} else if (name === "row" && row.some((shown) => shown.trim())) {
				text += `${row.join("\t")}\n`
			}
			inside = ""
		},
		text(piece) {
			if (inside === "v" || inside === "t") {
				cell.value += piece
			} else if (inside === "f") {
				cell.formula += piece
			}
		},
	})
	return text
}
