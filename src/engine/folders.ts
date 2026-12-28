/** A folder of its own for each new session that has no project: `~/Arbor/Fix the login page`. */

import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { reason } from "./disk";

const LONGEST = 60;
const MOST_SAME = 1_000;
/** What no name on Windows may have, and what a shell reads as something else. */
const NOT_IN_NAMES = /[<>:"/\\|?*%$`!^&;\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+/gu;
/** Windows keeps these for itself, whatever follows behind a dot. */
const TAKEN = /^(con|prn|aux|nul|com[\d¹²³]|lpt[\d¹²³])(\.|$)/i;

/** The first words of a message as a name that a person knows again, in whatever language it is. */
export function nameOf(words: string): string {
	const line = words.split("\n").map((one) => one.replace(NOT_IN_NAMES, " ").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").replace(/^[\s.~-]+/, "")).find(Boolean) ?? "";
	let name = "";
	for (const { segment } of new Intl.Segmenter().segment(line)) {
		if (name.length + segment.length > LONGEST) {
			// Between two words, unless the last one is very long.
			const at = name.lastIndexOf(" ");
			if (at > LONGEST / 2 && segment !== " ") name = name.slice(0, at);
			break;
		}
		name += segment;
	}
	name = name.replace(/[\s.]+$/, "");
	return !name ? "New session" : TAKEN.test(name) ? `Session ${name}` : name;
}

/** `chosen`: the user's setting. */
export const baseOf = (chosen: string) => resolve(homedir(), chosen.trim() || "Arbor");

/** Makes it, with a number when the name is taken. */
export function makeFolder(base: string, words: string): string {
	const name = nameOf(words);
	try {
		mkdirSync(base, { recursive: true });
		for (let n = 1; ; n++) {
			const folder = join(base, n > 1 ? `${name} ${n}` : name);
			try {
				mkdirSync(folder);
				return folder;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "EEXIST" || n === MOST_SAME) throw error;
			}
		}
	} catch (error) {
		throw new Error(`No folder could be made for this session in ${base}: ${reason(error)}. Choose another folder for new sessions in the settings, or a project for this one.`);
	}
}
