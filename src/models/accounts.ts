/**
 * Arbor's own sign-ins for subscriptions, beside the one of this computer. Each is a folder that the maker's program has for itself: Arbor
 * makes it and takes it away, and never looks into it. The address of a sign-in and the account are in no error and no log.
 */

import { randomBytes } from "node:crypto";
import { mkdirSync, promises, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ModelError, type Models, type Provider } from "../api";
import type { byProgram } from "./chats";

/** How long a sign-in may take until a provider has it. The tests make it shorter. */
export const patience = { signIn: 10 * 60_000 };
const NAME = /^[0-9a-f]{24}$/; // As Arbor makes them. Another one, written into the file, could lead anywhere.

/** An own account's folder; undefined for the sign-in of this computer. */
export const homesIn = (folder: string) => (account?: string): string | undefined => {
	if (!account) return undefined;
	if (!folder || !NAME.test(account)) throw new ModelError("key", "Arbor doesn't know the account of this provider. Choose one in its form, under Providers in the settings.");
	return join(folder, account);
};

const gone = (home: string) => promises.rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // Windows keeps it while the program ends.

/** `of`: the provider that it is for. `is`: the user has signed in, and then a provider has it. */
interface Running { known: string; of: string; stop: AbortController; end: Promise<Provider>; is: "begun" | "in" | "taken"; timer?: ReturnType<typeof setTimeout> }

export function ownAccounts(plans: Record<string, ReturnType<typeof byProgram>>, homeOf: ReturnType<typeof homesIn>) {
	const running = new Map<string, Running>();

	const forget: Models["forget"] = async (account, known) => {
		if (!NAME.test(account)) return;
		await plans[known].leave(homeOf(account)!);
		await gone(homeOf(account)!);
	};

	async function cancel(account: string, why = "The sign-in was cancelled.") {
		const one = running.get(account);
		if (!one) return;
		running.delete(account);
		clearTimeout(one.timer);
		if (one.is === "taken") return;
		one.stop.abort(new ModelError("stopped", why));
		await one.end.catch(() => {});
	}

	const all: Omit<NonNullable<Models["accounts"]>, "of"> = {
		async start(provider, save) {
			const { known, id } = provider;
			if (!plans[known]) throw new Error(`Arbor knows no subscription "${known}".`);
			const of = `${known} ${id}`;
			for (const [other, one] of [...running]) if (one.of === of) await cancel(other);
			const account = randomBytes(12).toString("hex");
			const home = homeOf(account)!;
			mkdirSync(home, { recursive: true, mode: 0o700 });
			writeFileSync(join(home, "../.gitignore"), "*\n"); // So no search looks into it, whatever folder it begins in.
			const one: Running = { known, of, stop: new AbortController(), end: Promise.resolve(provider), is: "begun" };
			const { signal } = one.stop;
			running.set(account, one);
			one.timer = setTimeout(() => void cancel(account, "Nobody signed in for ten minutes, so Arbor stopped waiting.").catch(() => {}), patience.signIn).unref();
			try {
				const page = await new Promise<string>((open, fail) => {
					one.end = plans[known].signIn(home, signal, open).then(() => ((one.is = "in"), save(account))).catch(async (error) => {
						await (one.is === "in" ? forget!(account, known) : gone(home)).catch(() => {});
						throw signal.aborted ? signal.reason : error;
					});
					one.end.catch(fail);
				});
				return { account, page };
			} catch (error) {
				await cancel(account);
				throw error;
			}
		},
		done: async (account) => running.get(account)?.end ?? Promise.reject(new Error("This sign-in is over. Begin it again.")),
		cancel: (account) => cancel(account),
	};
	const take: Models["take"] = (account, known) => {
		const one = running.get(account);
		if (one?.is !== "in" || one.known !== known) return false;
		one.is = "taken";
		return true;
	};
	return { ...all, take, forget, close: () => Promise.allSettled([...running.keys()].map((account) => cancel(account))) };
}
