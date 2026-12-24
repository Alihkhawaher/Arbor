/**
 * What begins by itself stands in small files, and any program can write one. So each has a seal in it over all that decides, which only
 * Arbor can make, for a file of this name. Without one that fits it waits for the user.
 */

import { join } from "node:path";
import type { Secrets } from "../api";
import { namesIn, readText, writeWhole } from "./disk";

export class Seals<T extends { id: string; seal?: string }> {
	/** `facts`: all that decides what begins, and when. */
	constructor(private readonly kind: "timer" | "schedule", private readonly facts: (one: T) => unknown[]) {}

	/** Fails when the vault can't be opened. */
	put = async (secrets: Secrets, one: T): Promise<T> => ({ ...one, seal: await secrets.sealed(`${this.kind} ${one.id}`, JSON.stringify(this.facts(one))) });

	/** Why it waits; empty when it is as Arbor wrote it. Without the vault nobody can tell: whoever breaks it must not get a yes by that. */
	async wrong(secrets: Secrets, one: T): Promise<string> {
		try {
			const sealed = typeof one.seal === "string" ? await secrets.unsealed(`${this.kind} ${one.id}`, one.seal) : null;
			return sealed === JSON.stringify(this.facts(one)) ? "" : "Its file wasn't written by Arbor, or was changed since.";
		} catch (error) {
			return `Only the vault can tell whether it is yours, and that can't be opened: ${(error as Error).message}`;
		}
	}

	/** Once in the life of the vault: what lies there at the first start with seals is from before, and counts as it is. */
	async old(secrets: Secrets, folder: string): Promise<void> {
		await secrets.once(`${this.kind}s`, async () => {
			for (const name of namesIn(folder).filter((name) => /^\w+(\.\w+)?\.json$/.test(name))) {
				const path = join(folder, name);
				const text = readText(path);
				let one: T;
				try {
					one = { ...JSON.parse(text ?? ""), id: name.split(".")[0] };
					this.facts(one);
				} catch {
					continue; // A hand has broken it.
				}
				const sealed = one.seal ? null : await this.put(secrets, one);
				// Another window may have saved, taken over or removed it meanwhile.
				if (sealed && readText(path) === text) writeWhole(path, JSON.stringify(sealed));
			}
		}).catch(() => {}); // Then no seal fits, and each says why. It is tried again at the next look.
	}
}
