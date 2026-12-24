import { rmSync } from "node:fs";
import { isIP } from "node:net";
import { isAbsolute, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Need } from "../api";
import { nearby } from "../net";

/** Where an address leads, for the questions: this computer's own pages, its network, a file, or a site. */
export interface Place { kind: "own" | "near" | "file" | "web"; name: string }

export async function placeOf(url: string): Promise<Place> {
	const { protocol, hostname, host } = new URL(url);
	if (protocol === "file:") return { kind: "file", name: fileURLToPath(url) };
	// Without a page that made them (`Page.whose`), these are Arbor's own, such as the empty one that a window begins with.
	if (/^(about|data):$/.test(protocol)) return { kind: "own", name: url };
	if (!/^https?:$/.test(protocol)) return { kind: "web", name: protocol };
	if (/^(localhost|.*\.localhost|127\.[\d.]+|0\.0\.0\.0|\[::1?\])$/.test(hostname)) return { kind: "own", name: host };
	if (nearby(url)) return { kind: "near", name: host };
	if (isIP(hostname)) return { kind: "web", name: host };
	// A name of the internet can lead into this network all the same.
	const { lookup } = await import("node:dns/promises"); // Only here: loading it takes 45 ms, too long for the start.
	const late = new Promise<[]>((done) => setTimeout(done, 3_000, []).unref());
	const found = await Promise.race([lookup(hostname, { all: true }).catch(() => []), late]);
	const inside = found.some(({ address, family }) => nearby(`http://${family === 6 ? `[${address}]` : address}`));
	return { kind: inside ? "near" : "web", name: host };
}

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
export const forSite = (place: Place, why: string): Need => ({ why, once: true, again: { keys: [keyOf(place)], label: `for ${place.name} in this project`, until: "project" } });
