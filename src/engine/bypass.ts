/**
 * Which sessions the user put into Bypass, for the time after a restart: `bypass.json` has a seal for each. Other programs can write to
 * that file, so a seal counts only for the session that it names, and never again once the user took it back: the vault keeps that.
 * Whatever doesn't hold, or can't be read, is Auto, and nobody is told.
 */

import { newId } from "./disk";
import type { Core } from "./engine";

const nameOf = (id: string) => `bypass ${id}`;

export class Bypass {
	/** The seals that count here, by the session. */
	readonly #kept = new Map<string, string>();
	#seen: unknown = null;
	/** One thing after the other, so that an older choice never comes after a newer one. */
	#work: Promise<unknown> = Promise.resolve();

	constructor(private readonly core: Core) {}

	/** What the user chose. A program that ends by itself soon, `arbor -p`, changes nothing for the others. */
	chose(id: string, on: boolean) {
		if (this.core.once) return;
		if (on) this.#next(() => this.#keep(id));
		else this.#drop(id);
	}

	/** Looks when the file is another one: at the start, and when another window changed it. */
	follow() {
		const now = this.core.store.bypass.get();
		if (this.core.once || now === this.#seen) return;
		this.#seen = now;
		this.#next(() => this.#look());
	}

	settled = () => this.#work;

	/** Without the vault or the disk a choice counts until Arbor ends. */
	#next(work: () => Promise<void>) {
		this.#work = this.#work.then(work).catch(() => {});
	}

	#file(): Record<string, unknown> {
		return this.core.store.bypass.fresh() ?? {};
	}

	#isOn = (id: string) => this.core.store.has(id) && this.core.talk(id).asking === "bypass";

	async #keep(id: string) {
		const old = [this.#kept.get(id), this.#file()[id]];
		if (!this.#isOn(id) || (old[0] && old[0] === old[1])) return;
		const seal = await this.core.secrets.sealed(nameOf(id), newId());
		if (!this.#isOn(id)) return;
		this.core.store.bypass.change((all) => ({ ...all, [id]: seal }));
		this.#kept.set(id, seal);
		await this.#takeBack(id, old);
	}

	#drop(id: string) {
		const old: unknown[] = [this.#kept.get(id)];
		this.#kept.delete(id);
		try {
			old.push(this.#file()[id]);
			if (old[1] !== undefined) this.core.store.bypass.change(({ [id]: _, ...others }) => others);
		} catch {
			// The vault still says that it was taken back.
		}
		if (old.some(Boolean)) this.#next(() => this.#takeBack(id, old));
	}

	/** Who kept a copy of the file can't bring these back. */
	async #takeBack(id: string, seals: unknown[]) {
		for (const seal of new Set(seals)) {
			const given = typeof seal === "string" && (await this.core.secrets.unsealed(nameOf(id), seal));
			if (given) await this.core.secrets.once(nameOf(given), async () => {});
		}
	}

	async #holds(id: string, seal: unknown): Promise<boolean> {
		const given = typeof seal === "string" && (await this.core.secrets.unsealed(nameOf(id), seal));
		if (!given) return false;
		let holds = false;
		// Asks only whether it was done: what fails isn't noted.
		await this.core.secrets.once(nameOf(given), async () => {
			holds = true;
			throw new Error("It wasn't taken back.");
		}).catch(() => {});
		return holds;
	}

	async #look() {
		const { core } = this;
		const file = this.#file();
		for (const id of new Set([...this.#kept.keys(), ...Object.keys(file)])) {
			const seal = file[id];
			if (seal === this.#kept.get(id) || !core.store.has(id)) continue;
			const holds = await this.#holds(id, seal);
			// Changed meanwhile: the next look is for that.
			if (core.closing || !core.store.has(id) || this.#file()[id] !== seal) continue;
			if (holds && core.store.session(id).asking !== "secure") {
				this.#kept.set(id, seal as string);
				core.talk(id).asking = "bypass";
			} else if (this.#kept.has(id)) {
				this.#drop(id);
				core.talk(id).asking = "auto";
			} else continue;
			core.touch(id);
			core.switched(id);
			core.lookAgain();
		}
	}
}
