/** The text of Word, Excel and PowerPoint files: a zip with XML in it. */

import { inflateRawSync } from "node:zlib";

const MOST = 64 * 1024 * 1024; // Of one unpacked part: a small file can hold a huge one.

/** The files of a zip by their names, unpacked when asked for. */
function unzip(bytes: Buffer): Map<string, () => string> {
	const end = bytes.lastIndexOf("PK\x05\x06", undefined, "latin1");
	if (end < 0) throw new Error("it isn't a zip file, or is damaged");
	const files = new Map<string, () => string>();
	let at = bytes.readUInt32LE(end + 16);
	for (let left = bytes.readUInt16LE(end + 10); left > 0 && bytes.readUInt32LE(at) === 0x02014b50; left--) {
		const [method, size, start] = [bytes.readUInt16LE(at + 10), bytes.readUInt32LE(at + 20), bytes.readUInt32LE(at + 42)];
		const [name, extra, note] = [28, 30, 32].map((place) => bytes.readUInt16LE(at + place));
		files.set(bytes.toString("utf8", at + 46, at + 46 + name), () => {
			const from = start + 30 + bytes.readUInt16LE(start + 26) + bytes.readUInt16LE(start + 28);
			const packed = bytes.subarray(from, from + size);
			return (method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: MOST })).toString("utf8");
		});
		at += 46 + name + extra + note;
	}
	return files;
}

const SIGNS: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const plain = (text: string) =>
	text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, number, name) =>
		(name ? (SIGNS[name] ?? all) : String.fromCodePoint(Math.min(parseInt(hex ?? number, hex ? 16 : 10), 0x10ffff))));
const partOf = (files: Map<string, () => string>, name: string) => files.get(name)?.() ?? "";
/** The elements of this name, none of which is in another one: their attributes, and what is in them. */
function elements(xml: string, name: string): [head: string, body: string][] {
	const found: [string, string][] = [];
	const open = new RegExp(`<${name}(?=[\\s/>])([^<>]*)>`, "g");
	for (let one = open.exec(xml); one; one = open.exec(xml)) {
		const from = open.lastIndex;
		const end = one[1].endsWith("/") ? from : xml.indexOf(`</${name}>`, from);
		if (end < 0) break;
		found.push([one[1], xml.slice(from, end)]);
		open.lastIndex = end;
	}
	return found;
}
/** The texts in an XML part, with a line end after each paragraph. */
const texts = (xml: string, name: string) =>
	[...xml.matchAll(new RegExp(`<${name}:t(?: [^<>]*)?>([^<]*)</${name}:t>|<${name}:tab ?/>|<${name}:(?:br|cr)(?: [^<>]*)?/>|</${name}:(p|tc|tr)>`, "g"))]
		.map(([tag, text, closed]) => (text !== undefined ? plain(text) : closed === "tc" ? " | " : closed ? "\n"
			: tag.includes(":tab") ? "\t" : "\n"))
		.join("").replace(/\n \| /g, " | ").replace(/ \| \n/g, "\n");

function ofWorkbook(files: Map<string, () => string>): string {
	const shared = elements(partOf(files, "xl/sharedStrings.xml"), "si")
		.map(([, one]) => plain(elements(one, "t").map(([, text]) => text).join("")));
	const targets = new Map([...partOf(files, "xl/_rels/workbook.xml.rels").matchAll(/<Relationship [^<>]*>/g)]
		.map(([tag]) => [/ Id="([^"]*)"/.exec(tag)?.[1], / Target="([^"]*)"/.exec(tag)?.[1] ?? ""]));
	const sheets = [...partOf(files, "xl/workbook.xml").matchAll(/<sheet [^<>]*>/g)].map(([tag]) => {
		const target = targets.get(/ r:id="([^"]*)"/.exec(tag)?.[1]) ?? "";
		const xml = partOf(files, target.startsWith("/") ? target.slice(1) : `xl/${target}`);
		const rows = elements(xml, "row").map(([, row]) => {
			const cells: string[] = [];
			for (const [head, body] of elements(row, "c")) {
				const value = plain(/<(?:v|t)(?: [^<>]*)?>([^<]*)</.exec(body)?.[1] ?? "");
				// `r="AB12"`: empty cells before it aren't there.
				const letters = / r="([A-Z]+)/.exec(head)?.[1];
				if (letters && !value) continue;
				const column = letters ? [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1 : cells.length;
				while (cells.length < Math.min(column, 1_000)) cells.push("");
				cells.push(/ t="s"/.test(head) ? (shared[Number(value)] ?? "") : value);
			}
			return cells.join("\t");
		});
		return `# ${plain(/ name="([^"]*)"/.exec(tag)?.[1] ?? "")}\n${rows.join("\n")}`;
	});
	return sheets.join("\n\n");
}

/** Fails when it isn't such a file. */
export function officeText(bytes: Buffer, kind: string): string {
	const files = unzip(bytes);
	if (kind === "xlsx") return ofWorkbook(files);
	if (kind === "docx") return texts(partOf(files, "word/document.xml"), "w");
	const number = (name: string) => Number(/(\d+)\.xml$/.exec(name)?.[1]);
	const slides = [...files.keys()].filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) =>
		number(a) - number(b));
	return slides.map((name, at) => `# Slide ${at + 1}\n${texts(partOf(files, name), "a").trim()}`).join("\n\n");
}
