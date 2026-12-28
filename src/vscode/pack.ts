/** `bun vscode/pack.ts`: puts what `bun run build` made into dist/arbor-<version>.vsix, which is a zip file with a list in it. */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

type File = [name: string, content: Buffer];

/** What goes out with every copy of Arbor, from `src` on: its license, what others made, and their license. None may be missing. */
export const LICENSES = { "LICENSE.txt": "../LICENSE", "NOTICE.txt": "../NOTICE", "icons-license.txt": "view/icons/LICENSE" };

const TYPES: Record<string, string> = {
	css: "text/css", js: "application/javascript", cjs: "application/javascript", mjs: "application/javascript",
	json: "application/json",
	md: "text/markdown", png: "image/png", svg: "image/svg+xml", txt: "text/plain", html: "text/html", vsixmanifest: "text/xml",
};
const CODE = "Microsoft.VisualStudio.Code";
const SERVICES = "Microsoft.VisualStudio.Services";

const xml = (words: unknown) =>
	String(words).replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!);

function manifest(about: typeof import("./package.json")): string {
	const properties = {
		[`${CODE}.Engine`]: about.engines.vscode, [`${CODE}.ExtensionKind`]: about.extensionKind.join(","),
		[`${CODE}.ExecutesCode`]: "true",
		[`${SERVICES}.Links.Source`]: about.repository.url, [`${SERVICES}.Links.Learn`]: about.homepage,
	};
	const assets = {
		[`${CODE}.Manifest`]: "package.json", [`${SERVICES}.Content.Details`]: "readme.md",
		[`${SERVICES}.Content.License`]: "LICENSE.txt", [`${SERVICES}.Icons.Default`]: about.icon,
	};
	const property = ([id, value]: string[]) => `\t\t\t<Property Id="${id}" Value="${xml(value)}"/>`;
	const asset = ([type, file]: string[]) => `\t\t<Asset Type="${type}" Path="extension/${xml(file)}" Addressable="true"/>`;
	return `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
	<Metadata>
		<Identity Language="en-US" Id="${xml(about.name)}" Version="${xml(about.version)}" Publisher="${xml(about.publisher)}"/>
		<DisplayName>${xml(about.displayName)}</DisplayName>
		<Description xml:space="preserve">${xml(about.description)}</Description>
		<Tags>${xml(about.keywords.join(","))}</Tags>
		<Categories>${xml(about.categories.join(","))}</Categories>
		<GalleryFlags>Public</GalleryFlags>
		<Properties>
${Object.entries(properties).map(property).join("\n")}
		</Properties>
		<License>extension/LICENSE.txt</License>
		<Icon>extension/${xml(about.icon)}</Icon>
	</Metadata>
	<Installation><InstallationTarget Id="${CODE}"/></Installation>
	<Dependencies/>
	<Assets>
${Object.entries(assets).map(asset).join("\n")}
	</Assets>
</PackageManifest>
`;
}

function contentTypes(names: string[]): string {
	const endings = [...new Set(names.map((name) => extname(name).slice(1)).filter(Boolean))].sort();
	const type = (ending: string) => TYPES[ending] ?? "application/octet-stream";
	const lines = endings.map((ending) => `<Default Extension=".${ending}" ContentType="${type(ending)}"/>`);
	const space = "http://schemas.openxmlformats.org/package/2006/content-types";
	return `<?xml version="1.0" encoding="utf-8"?>\n<Types xmlns="${space}">${lines.join("")}</Types>\n`;
}

/** Every file has the same date, so the same files give the same package. */
function zip(files: File[]): Buffer {
	const parts: Buffer[] = [];
	const table: Buffer[] = [];
	let offset = 0;
	for (const [name, content] of files) {
		const bytes = Buffer.from(name);
		const packed = deflateRawSync(content, { level: 9 });
		// What stands before the file and again in the table at the end.
		const facts = Buffer.alloc(26);
		facts.writeUInt16LE(20, 0); // The version it takes to read it,
		facts.writeUInt16LE(0x0800, 2); // names in UTF-8,
		facts.writeUInt16LE(8, 4); // deflated,
		facts.writeUInt16LE(0x0021, 8); // on 1 January 1980.
		facts.writeUInt32LE(crc32(content), 10);
		facts.writeUInt32LE(packed.length, 14);
		facts.writeUInt32LE(content.length, 18);
		facts.writeUInt16LE(bytes.length, 22);
		parts.push(Buffer.from("PK\x03\x04", "latin1"), facts, bytes, packed);
		const rest = Buffer.alloc(14);
		rest.writeUInt32LE(offset, 10);
		table.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), facts, rest, bytes);
		offset += 30 + bytes.length + packed.length;
	}
	const end = Buffer.alloc(22);
	end.write("PK\x05\x06", 0, "latin1");
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(Buffer.concat(table).length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...parts, ...table, end]);
}

/** Every file of a folder; no source maps, and nothing of the command line program's. */
function filesOf(folder: string, as: string): File[] {
	return readdirSync(folder, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && !/\.(map|vsix)$|^arbor\.mjs$/.test(entry.name))
		.map((entry): File => {
			const file = join(entry.parentPath, entry.name);
			return [`${as}${file.slice(folder.length).replaceAll("\\", "/")}`, readFileSync(file)];
		})
		.sort(([a], [b]) => (a < b ? -1 : 1));
}

/** Throws where a version has no line of its own in the news: no package goes out without. */
export function hasNews(version: string, news: string): void {
	const own = news.split(/^## /m).find((part) => part.startsWith(`${version} · `));
	if (!/^- /m.test(own ?? "")) throw new Error(`Nothing says what is new in ${version}. Add it to src/engine/texts/news.md.`);
}

/** `dist`: what the build made. */
export function pack(dist: string): { name: string; bytes: Buffer } {
	const here = import.meta.dirname;
	const read = (...path: string[]) => readFileSync(join(here, ...path));
	const { version } = JSON.parse(String(read("../package.json"))) as { version: string };
	hasNews(version, String(read("../engine/texts/news.md")));
	const about = { ...(JSON.parse(String(read("package.json"))) as typeof import("./package.json")), version };
	const files: File[] = [
		["extension/package.json", Buffer.from(JSON.stringify(about, null, "\t"))],
		["extension/readme.md", read("README.md")],
		...Object.entries(LICENSES).map(([name, from]): File => [`extension/${name}`, read("..", from)]),
		...filesOf(join(here, "icons"), "extension/icons"),
		...filesOf(join(here, "walkthrough"), "extension/walkthrough"),
		...filesOf(dist, "extension/dist").filter(([name]) => !(name.replace("extension/dist/", "") in LICENSES)), // They are there already.
	];
	files.unshift(["extension.vsixmanifest", Buffer.from(manifest(about))]);
	files.unshift(["[Content_Types].xml", Buffer.from(contentTypes(files.map(([name]) => name)))]);
	return { name: `arbor-${version}.vsix`, bytes: zip(files) };
}

if (import.meta.main) {
	const dist = join(import.meta.dirname, "../dist");
	const { name, bytes } = pack(dist);
	writeFileSync(join(dist, name), bytes);
	console.log(`dist/${name}: ${Math.round(bytes.length / 1024)} KB`);
}
