/** One row at the bell after an update. */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Notices } from "../api";
import { writeWhole } from "./disk";
import { NEWS } from "./texts";

const parts = (version: string) => version.split(".").map(Number);
const isNewer = (one: string, other: string) => {
	const [a, b] = [parts(one), parts(other)], at = a.findIndex((part, index) => part !== b[index]);
	return at >= 0 && a[at] > b[at];
};

/**
 * Arbor's folder keeps the newest version that was there, so each is told once, whichever program finds it, and going back to an older one tells
 * nothing. `used`: there is work in the folder already; else Arbor itself is new here.
 */
export async function tellNews(data: string, used: boolean, notices: Pick<Notices, "put" | "settle">, now = NEWS[0].version): Promise<void> {
	const file = join(data, "version");
	let before = "";
	try {
		before = readFileSync(file, "utf8").trim();
	} catch {
		// The first Arbor that writes it.
	}
	if (/^\d+\.\d+\.\d+$/.test(before) && !isNewer(now, before)) return;
	writeWhole(file, now);
	if (!before && !used) return;
	await notices.settle("news");
	await notices.put("news", { kind: "news", title: `Arbor is now ${now}`, text: "See what is new." });
}
