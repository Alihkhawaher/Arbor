#!/usr/bin/env node
// Packs the built extension into a .vsix, which is a zip file with a list of its contents. Only what is named here goes
// in, so nothing else lying in the folder is ever shipped. In place of the package @vscode/vsce.
//
//   node arbor/pack-vsix.mjs <out.vsix>

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import zlib from "node:zlib"
import { absolute } from "./vsix-readme.mjs"

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const extension = path.join(root, "apps/vscode")

/** Files and folders of apps/vscode that ship. A folder goes in whole, without source maps. */
const SHIPPED = [
	"assets/icons/arbor.png",
	"assets/icons/arbor.svg",
	"assets/icons/arbor-color.svg",
	"assets/icons/providers",
	"connectors",
	"dist/extension.js",
	"dist/first-run.js",
	"dist/plugin-runtime",
	"dist/start.js",
	"dist/THIRD_PARTY_NOTICES.txt",
	"example",
	"skills",
	"walkthrough",
	"webview-ui/build",
]

/** What only building needs: the packages are bundled into dist/. */
const NOT_SHIPPED_KEYS = ["scripts", "dependencies", "devDependencies"]

const TYPES = {
	css: "text/css",
	html: "text/html",
	js: "application/javascript",
	json: "application/json",
	md: "text/markdown",
	mjs: "application/javascript",
	png: "image/png",
	svg: "image/svg+xml",
	ttf: "font/ttf",
	txt: "text/plain",
	vsixmanifest: "text/xml",
	woff2: "font/woff2",
}

function filesOf(relative) {
	const full = path.join(extension, relative)
	if (!fs.existsSync(full)) {
		throw new Error(`apps/vscode/${relative} is missing: build the extension first`)
	}
	if (!fs.statSync(full).isDirectory()) {
		return [relative]
	}
	return fs
		.readdirSync(full, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && !entry.name.endsWith(".map"))
		.map((entry) => path.relative(extension, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
		.sort()
}

const xml = (text) => String(text).replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign])

function manifest(pkg) {
	const code = "Microsoft.VisualStudio.Code"
	const services = "Microsoft.VisualStudio.Services"
	const property = (id, value) => `\t\t\t<Property Id="${id}" Value="${xml(value)}" />`
	const asset = (type, file) => `\t\t<Asset Type="${type}" Path="extension/${xml(file)}" Addressable="true" />`
	return `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
	<Metadata>
		<Identity Language="en-US" Id="${xml(pkg.name)}" Version="${xml(pkg.version)}" Publisher="${xml(pkg.publisher)}" />
		<DisplayName>${xml(pkg.displayName)}</DisplayName>
		<Description xml:space="preserve">${xml(pkg.description)}</Description>
		<Tags>${xml(pkg.keywords.join(","))}</Tags>
		<Categories>${xml(pkg.categories.join(","))}</Categories>
		<GalleryFlags>Public</GalleryFlags>
		<Properties>
${[
	property(`${code}.Engine`, pkg.engines.vscode),
	property(`${code}.ExtensionDependencies`, ""),
	property(`${code}.ExtensionPack`, ""),
	property(`${code}.ExtensionKind`, "workspace"),
	property(`${code}.ExecutesCode`, "true"),
	property(`${services}.Links.Source`, pkg.repository.url),
	property(`${services}.Links.GitHub`, pkg.repository.url),
	property(`${services}.Links.Support`, `${pkg.repository.url}/issues`),
	property(`${services}.Links.Learn`, pkg.homepage),
	property(`${services}.GitHubFlavoredMarkdown`, "true"),
	property(`${services}.Content.Pricing`, "Free"),
].join("\n")}
		</Properties>
		<License>extension/LICENSE.txt</License>
		<Icon>extension/${xml(pkg.icon)}</Icon>
	</Metadata>
	<Installation>
		<InstallationTarget Id="${code}"/>
	</Installation>
	<Dependencies/>
	<Assets>
${[
	asset(`${code}.Manifest`, "package.json"),
	asset(`${services}.Content.Details`, "readme.md"),
	asset(`${services}.Content.License`, "LICENSE.txt"),
	asset(`${services}.Icons.Default`, pkg.icon),
].join("\n")}
	</Assets>
</PackageManifest>
`
}

function contentTypes(names) {
	const extensions = new Set(names.map((name) => path.extname(name).slice(1).toLowerCase()).filter(Boolean))
	const lines = [...extensions].sort().map((extension) => {
		return `<Default Extension=".${extension}" ContentType="${TYPES[extension] ?? "application/octet-stream"}"/>`
	})
	return `<?xml version="1.0" encoding="utf-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${lines.join("")}</Types>\n`
}

/** A zip file of `[name, content]` pairs. Every file has the same date, so the same files give the same package. */
export function zip(files) {
	const UTF8_NAMES = 0x0800
	const DEFLATE = 8
	const FIRST_JANUARY_1980 = 0x0021
	const parts = []
	const list = []
	let offset = 0
	for (const [name, content] of files) {
		const nameBytes = Buffer.from(name)
		const packed = zlib.deflateRawSync(content, { level: 9 })
		// What the file's own header and the list at the end both say about it.
		const facts = Buffer.alloc(26)
		facts.writeUInt16LE(20, 0)
		facts.writeUInt16LE(UTF8_NAMES, 2)
		facts.writeUInt16LE(DEFLATE, 4)
		facts.writeUInt16LE(FIRST_JANUARY_1980, 8)
		facts.writeUInt32LE(zlib.crc32(content), 10)
		facts.writeUInt32LE(packed.length, 14)
		facts.writeUInt32LE(content.length, 18)
		facts.writeUInt16LE(nameBytes.length, 22)
		parts.push(Buffer.from("PK\x03\x04", "latin1"), facts, nameBytes, packed)

		const rest = Buffer.alloc(14)
		rest.writeUInt32LE(offset, 10)
		list.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), facts, rest, nameBytes)
		offset += 30 + nameBytes.length + packed.length
	}
	const listBytes = Buffer.concat(list)
	const end = Buffer.alloc(22)
	end.write("PK\x05\x06", 0, "latin1")
	end.writeUInt16LE(files.length, 8)
	end.writeUInt16LE(files.length, 10)
	end.writeUInt32LE(listBytes.length, 12)
	end.writeUInt32LE(offset, 16)
	return Buffer.concat([...parts, listBytes, end])
}

function pack(out) {
	const pkg = JSON.parse(fs.readFileSync(path.join(extension, "package.json"), "utf8"))
	for (const key of NOT_SHIPPED_KEYS) {
		delete pkg[key]
	}
	const files = [
		["extension/package.json", Buffer.from(`${JSON.stringify(pkg, null, "\t")}\n`)],
		["extension/readme.md", Buffer.from(absolute(fs.readFileSync(path.join(root, "README.md"), "utf8")))],
		["extension/LICENSE.txt", fs.readFileSync(path.join(extension, "LICENSE"))],
		...SHIPPED.flatMap(filesOf).map((name) => [`extension/${name}`, fs.readFileSync(path.join(extension, name))]),
	]
	files.unshift(
		["extension.vsixmanifest", Buffer.from(manifest(pkg))],
		["[Content_Types].xml", Buffer.from(contentTypes(["extension.vsixmanifest", ...files.map(([name]) => name)]))],
	)
	const bytes = zip(files)
	fs.writeFileSync(out, bytes)
	console.log(`${out}: ${files.length} files, ${(bytes.length / 1024 / 1024).toFixed(1)} MB`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	if (!process.argv[2]) {
		throw new Error("usage: node arbor/pack-vsix.mjs <out.vsix>")
	}
	pack(process.argv[2])
}
