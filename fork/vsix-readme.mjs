#!/usr/bin/env node
// Fork: the readme inside the .vsix (VS Code's Details page for Arbor). Cline's apps/vscode/README.md is empty in the
// repository (Cline swaps in README.marketplace.md when it publishes); Arbor's build writes the
// repository's README.md there before packaging, and fork/build.sh puts the empty file back after.
//
// The .vsix has no screenshots, so relative links and pictures point at the repository on GitHub (pictures at their
// raw files). vsce refuses SVG pictures in a readme, so an SVG is swapped for the PNG of the same name when there is one.
//
//   node fork/vsix-readme.mjs [out]   (default: apps/vscode/README.md)

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const pkg = JSON.parse(fs.readFileSync(path.join(root, "apps/vscode/package.json"), "utf8"))
const repo = String(pkg.repository?.url ?? pkg.homepage).replace(/\.git$/, "")
const out = process.argv[2] ?? path.join(root, "apps/vscode/README.md")

function isRelative(link) {
	return !/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(link)
}

/** A picture's file, as a PNG when vsce would refuse its SVG. */
function picture(link) {
	if (link.toLowerCase().endsWith(".svg")) {
		const png = link.replace(/(?:-color)?\.svg$/i, ".png")
		if (fs.existsSync(path.join(root, png))) {
			return png
		}
	}
	return link
}

export function absolute(text) {
	return text
		.replace(/(<img\b[^>]*\bsrc=")([^"]+)(")/g, (whole, start, link, end) =>
			isRelative(link) ? `${start}${repo}/raw/HEAD/${picture(link).replace(/^\.\//, "")}${end}` : whole,
		)
		.replace(/(<a\b[^>]*\bhref=")([^"]+)(")/g, (whole, start, link, end) =>
			isRelative(link) ? `${start}${repo}/blob/HEAD/${link.replace(/^\.\//, "")}${end}` : whole,
		)
		.replace(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g, (whole, bang, label, link) => {
			if (!isRelative(link)) {
				return whole
			}
			const file = link.replace(/^\.\//, "")
			return bang ? `![${label}](${repo}/raw/HEAD/${picture(file)})` : `[${label}](${repo}/blob/HEAD/${file})`
		})
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const readme = absolute(fs.readFileSync(path.join(root, "README.md"), "utf8"))
	fs.writeFileSync(out, readme)
	console.log(`vsix readme: ${out} (${readme.length} characters)`)
}
