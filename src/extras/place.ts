import { readlinkSync, rmSync } from "node:fs";
import { isIP } from "node:net";
import { isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Need } from "../api";
import { nearby } from "../net";

/** Where an address leads, for the questions: this computer's own pages, its network, a file here or on another computer, or a site. `real`: a file after its links. */
export interface Place { kind: "own" | "near" | "file" | "far" | "web"; name: string; real?: string }

/** Stands for the address of a page when nobody can tell who made it. It counts as a strange site's, and no yes to it lasts. */
export const UNKNOWN = "unknown:";
const NOBODY = "a page that hides whose it is";

/** On another computer: even a look at it may send the user's sign-in there. A drive of this one can be written that way, too. */
export const isFar = (path: string) => /^[\\/]{2}(?!\?[\\/]([a-z]:|volume\{))/i.test(path);

/** Where a path leads. Each link is only read: to follow one to another computer would be a visit there. */
export function realOf(path: string, links = 40): string {
	const { root } = parse(path);
	if (isFar(path) || !root) return path;
	const parts = path.slice(root.length).split(/[\\/]/).filter(Boolean);
	let at = root;
	for (const [n, part] of parts.entries()) {
		let to = "";
		try {
			to = readlinkSync(join(at, part));
		} catch {} // It is no link.
		if (to && links) return realOf(join(resolve(at, to), ...parts.slice(n + 1)), links - 1);
		at = join(at, part);
	}
	return at;
}

/** The file of an address, and the other computer that it leads to; "": none. */
export function fileOf(url: string): { path: string; real: string; server: string } {
	const { hostname, pathname } = new URL(url);
	// "file:////server/…" leads there too, with any number of strokes.
	const path = hostname || isFar(pathname) ? decodeURIComponent(hostname ? `//${hostname}${pathname}` : pathname.replace(/^\/+/, "//")).replaceAll("/", sep) : fileURLToPath(url);
	const real = realOf(path);
	const server = /^[\\/]+(?:[?.][\\/]+UNC[\\/]+)?([^\\/?.][^\\/]*)/i.exec(real)?.[1] ?? real;
	return { path, real, server: isFar(real) ? server.toLowerCase() : "" };
}

/** Surely the user's own: a file, a page of this computer, or Arbor's empty one. */
export function isOwn(url: string): boolean {
	const { protocol, hostname } = URL.canParse(url) ? new URL(url) : { protocol: "", hostname: "" };
	return /^(file|about|data):$/.test(protocol) || (/^https?:$/.test(protocol) && /^(localhost|.*\.localhost|127\.[\d.]+|0\.0\.0\.0|\[::1?\])$/.test(hostname));
}

/** Without its page: two addresses of one site are the same. */
export const siteOf = (url: string) => (URL.canParse(url) ? (({ protocol, host }) => `${protocol}//${host}`)(new URL(url)) : url);

export async function placeOf(url: string): Promise<Place> {
	const { protocol, hostname, host } = new URL(url);
	if (protocol === "file:") {
		const { path, real, server } = fileOf(url);
		return server ? { kind: "far", name: real } : { kind: "file", name: path, real };
	}
	if (url === UNKNOWN) return { kind: "web", name: NOBODY };
	if (isOwn(url)) return { kind: "own", name: host || url };
	if (!/^https?:$/.test(protocol)) return { kind: "web", name: protocol };
	if (nearby(url)) return { kind: "near", name: host };
	if (isIP(hostname)) return { kind: "web", name: host };
	// A name of the internet can lead into this network all the same.
	const { lookup } = await import("node:dns/promises"); // Only here: loading it takes 45 ms, too long for the start.
	const late = new Promise<[]>((done) => setTimeout(done, 3_000, []).unref());
	const found = await Promise.race([lookup(hostname, { all: true }).catch(() => []), late]);
	const inside = found.some(({ address, family }) => nearby(`http://${family === 6 ? `[${address}]` : address}`));
	return { kind: inside ? "near" : "web", name: host };
}

/** What a private page opens nothing of: all that isn't on the internet. */
export const isBeyond = ({ kind, name }: Place) => kind !== "web" && !/^(about|data):/.test(name);

export function outside(file: string, folder: string): boolean {
	const way = relative(folder, file);
	return !folder || way.startsWith("..") || isAbsolute(way);
}

/** Deletes what is there. What a program holds open stays: it goes another time. */
export function remove(path: string): void {
	try {
		rmSync(path, { recursive: true, force: true });
	} catch {}
}

export const keyOf = (place: Place) => `browser:${place.name}`;
/** One question for each site; a plain yes counts until the session ends. */
export const forSite = (place: Place, why: string): Need =>
	place.name === NOBODY ? { why } : { why, once: true, again: { keys: [keyOf(place)], label: `for ${place.name} in this project`, until: "project" } };
/** Asks each time, in Bypass too. */
export const forFar = (path: string, verb: string): Need => ({ why: `${verb} ${path}, on another computer, which may get your sign-in to Windows`, always: true });
/** What goes out asks in Bypass too. */
export const forSending = ({ name }: Place, what: string): Need => ({
	why: `Sends something to ${name}: ${what}`, always: true,
	...(name !== NOBODY && { once: true, again: { keys: [`browser.send:${name}`], label: `for what is sent to ${name} in this session`, until: "session" } }),
});
