// The readme inside the .vsix (VS Code's Details page for Arbor) is the repository's README.md. The .vsix has no
// screenshots, so relative links and pictures point at the repository on GitHub (pictures at their raw files). VS Code
// shows no SVG pictures there, so an SVG is swapped for the PNG of the same name when there is one.

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const pkg = JSON.parse(fs.readFileSync(path.join(root, "apps/vscode/package.json"), "utf8"))
const repo = String(pkg.repository?.url ?? pkg.homepage).replace(/\.git$/, "")

function isRelative(link) {
	return !/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(link)
}

/** A picture's file, as a PNG when there is one. */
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
