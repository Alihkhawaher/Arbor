/** What 5.0.0 and 5.0.1 wrote down as done, though it wasn't as it should be: here it is found, for a word on it or to be mended. */

import { existsSync } from "node:fs";
import { lstat, realpath, rm } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { copyWhole, entries, leadsNowhere, readJson, replace } from "./moving";
import { object, text } from "./old";

/** What they copied with the connectors, and this version doesn't: what is no connector, and in one what `isBeside` knows. */
export async function besideConnectors(names: string[], folder: string, isBeside: (file: string) => boolean): Promise<string[]> {
	const found: string[] = [];
	for (const name of names) {
		if (!existsSync(join(folder, name, "connector.json"))) found.push(name);
		else for (const one of await entries(join(folder, name))) if (isBeside(join(folder, name, one.name))) found.push(`${name}/${one.name}`);
	}
	return found;
}

/** Whether a browser's profile was copied from the old one: each makes its own key at its first start. Unsure is no. */
export async function isCopyOf(old: string, now: string): Promise<boolean> {
	const key = async (profile: string) => {
		const state = object(await readJson(join(profile, "Local State")).catch(() => null));
		return text(object(state.os_crypt).encrypted_key);
	};
	const own = await key(old);
	return own !== "" && own === (await key(now));
}

/**
 * They copied a link as a link, so that a change in the copy changed the old file. Now what is behind it is copied. Only links that
 * are the same in the old folder: the user's own stay. `isBeside`: what isn't looked at, and not copied.
 */
export async function mendLinks(from: string, to: string, half: string, isBeside: (file: string) => boolean): Promise<void> {
	const top = await realpath(from).catch(() => null);
	// The user may have put a link to the old folder there.
	if (!top || !(await lstat(to).catch(() => null))?.isDirectory() || (await realpath(to)) === top) return;
	const copy = join(dirname(half), "behind");
	const look = async (folder: string): Promise<void> => {
		for (const one of await entries(folder)) {
			const path = join(folder, one.name);
			if (one.isDirectory() && !isBeside(path)) await look(path);
			if (!one.isSymbolicLink()) continue;
			const old = join(top, relative(to, path));
			const behind = await realpath(path).catch(() => null);
			if (!behind || !(await lstat(old).catch(() => null))?.isSymbolicLink() || behind !== (await realpath(old).catch(() => null))) continue;
			const isRound = await leadsNowhere(old, top);
			if (!isRound) await copyWhole(old, copy, half, (file) => !isBeside(file));
			// The link alone goes, not what is behind it.
			await rm(path);
			if (!isRound) await replace(copy, path);
		}
	};
	await look(to);
}
