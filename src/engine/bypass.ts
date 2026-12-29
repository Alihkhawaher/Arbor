/**
 * Which sessions the user put into Bypass, for the time after a restart: `bypass.json` has a seal for each. Other programs can write to
 * that file, so a seal counts only for the session that it names, and never again once the user took it back: the vault keeps that.
 * What doesn't hold is Auto. The vault opens slowly on some computers, or not at all: until then `keptBypass` says so, and what would ask waits.
 */

import { newId, reason } from "./disk";
import type { Core } from "./engine";
import { untilStop } from "./turn";

const nameOf = (id: string) => `bypass ${id}`;

export class Bypass {
	/** The seals that count here, by the session. */
	readonly #kept = new Map<string, string>();
	/** The sessions whose seal isn't read yet. What the user chooses takes one out, so that no look comes after it. */
	readonly #unread = new Map<string, "reading" | "failed">();
	/** What the user took back here counts never again, also when neither the disk nor the vault could keep that. */
	readonly #gone = new Set<unknown>();
	/** What the vault or the disk didn't let be done. */
	readonly #left = new Set<() => Promise<void>>();
	#why = ""; // The last reason, and the sessions whose chat has it.
	readonly #told = new Set<string>();
	#seen: unknown = null;
	/** One thing after the other, so that an older choice never comes after a newer one. */
	#work: Promise<unknown> = Promise.resolve();

	constructor(private readonly core: Core) {}

	/** What the user chose. A program that ends by itself soon, `arbor -p`, changes nothing for the others. */
	chose(id: string, on: boolean) {
		if (this.core.once) return;
		if (this.#unread.delete(id)) this.core.touch(id);
		if (on) this.#next(() => this.#keep(id));
		else this.#drop(id);
	}

	/** Looks when the file is another one: at the start, and when another window changed it. */
	follow() {
		const now = this.core.store.bypass.get();
		if (this.core.once || now === this.#seen) return;
		this.#seen = now;
		this.#mark();
		this.#next(this.#look);
	}

	/** Tries again what couldn't be done: with each turn, and when the vault opens. */
	again() {
		if (!this.#left.size || this.core.closing) return;
		const left = new Set([...this.#left, this.#look]);
		this.#left.clear();
		this.#mark();
		for (const work of left) this.#next(work);
	}

	unread = (id: string) => this.#unread.get(id);
	settled = () => this.#work;

	/** Before a session's Auto decides something: waits for its Bypass. True when it did, and all may be different. A shut vault is told once. */
	async read(id: string, signal: AbortSignal): Promise<boolean> {
		let work: Promise<unknown> | null = null;
		if (this.core.info(id).asking !== "auto") return false;
		while (this.#unread.get(id) === "reading" && work !== this.#work) await untilStop((work = this.#work), signal);
		if (this.#unread.get(id) === "failed" && !this.#told.has(id)) {
			this.#told.add(id);
			this.core.note(id, `Whether this session is still in Bypass stands in the vault, and that couldn't be opened. So it asks as in Auto for now. Arbor looks again with your next message. To go on without questions now, choose Bypass again. The reason: ${this.#why}`);
		}
		return work !== null;
	}

	#next(work: () => Promise<void>) {
		this.#work = this.#work.then(work).catch((error) => {
			this.#left.add(work);
			this.#why = reason(error);
			for (const id of this.#unread.keys()) {
				this.#unread.set(id, "failed");
				this.core.touch(id);
			}
		});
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
		for (const seal of old.filter(Boolean)) this.#gone.add(seal);
		if (old.some(Boolean)) this.#next(() => this.#takeBack(id, old));
	}

	/** Who kept a copy of the file can't bring these back. */
	async #takeBack(id: string, seals: unknown[]) {
		for (const seal of new Set(seals)) {
			const given = typeof seal === "string" && (await this.core.secrets.unsealed(nameOf(id), seal));
			if (given) await this.core.secrets.once(nameOf(given), async () => {});
		}
	}

	/** Fails when the vault can't tell. */
	async #holds(id: string, seal: unknown): Promise<boolean> {
		const given = typeof seal === "string" && (await this.core.secrets.unsealed(nameOf(id), seal));
		if (!given) return false;
		let holds = false;
		// Asks only whether it was done: what fails isn't noted.
		await this.core.secrets.once(nameOf(given), async () => {
			holds = true;
			throw new Error("It wasn't taken back.");
		}).catch((error) => holds || Promise.reject(error));
		return holds;
	}

	/** Finds the sessions whose seal is to be read. */
	#mark() {
		const [{ store }, file] = [this.core, this.#file()];
		for (const id of new Set([...this.#kept.keys(), ...this.#unread.keys(), ...Object.keys(file)])) {
			const isNew = store.has(id) && file[id] !== this.#kept.get(id) && (this.#kept.has(id) || (typeof file[id] === "string" && store.session(id).asking !== "secure"));
			const was = this.#unread.get(id);
			if (isNew) this.#unread.set(id, "reading");
			else this.#unread.delete(id);
			if (store.has(id) && was !== this.#unread.get(id)) this.core.tell({ type: "session", info: this.core.info(id) });
		}
	}

	#look = async () => {
		const { core } = this;
		this.#mark();
		for (const id of [...this.#unread.keys()]) {
			let [seal, holds]: [unknown, boolean] = [null, false];
			do holds = await this.#holds(id, (seal = this.#file()[id]));
			while (this.#file()[id] !== seal); // Changed meanwhile.
			// The user has chosen since, or it is gone.
			if (core.closing || !this.#unread.delete(id) || !core.store.has(id)) continue;
			this.#told.delete(id);
			holds &&= !this.#gone.has(seal) && core.store.session(id).asking !== "secure";
			if (holds || this.#kept.has(id)) core.talk(id).asking = holds ? "bypass" : "auto";
			if (holds) this.#kept.set(id, seal as string);
			else if (this.#kept.has(id)) this.#drop(id);
			core.touch(id);
			core.switched(id);
			core.lookAgain();
		}
	};
}
