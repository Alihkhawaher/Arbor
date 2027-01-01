/**
 * Arbor's own sign-ins for subscriptions, beside the one of this computer. Each is a folder that the maker's program has for itself: Arbor
 * makes it and takes it away, and never looks into it. The address of a sign-in, its code and the account are in no error and no log.
 */

import { randomBytes } from "node:crypto";
import { mkdirSync, promises, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Accounts, ModelError, type Models } from "../api";
import type { byProgram } from "./chats";

/** How long a sign-in may take until a provider has it. The tests make it shorter. */
export const patience = { signIn: 10 * 60_000, page: 10_000 };
const NAME = /^[0-9a-f]{24}$/; // As Arbor makes them. Another one, written into the file, could lead anywhere.

/** An own account's folder; undefined for the sign-in of this computer. */
export const homesIn = (folder: string) => (account?: string): string | undefined => {
	if (!account) return undefined;
	if (!folder || !NAME.test(account)) throw new ModelError("key", "Arbor doesn't know the account of this provider. Choose one in its form, under Providers in the settings.");
	return join(folder, account);
};

const isOf = (address: string, hosts: string[]) => {
	const { protocol, hostname, username } = URL.canParse(address) ? new URL(address) : { protocol: "", hostname: "", username: "" };
	return protocol === "https:" && !username && hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`));
};
const gone = (home: string) => promises.rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // Windows keeps it while the program ends.

interface Running { known: string; stop: AbortController; end: Promise<void>; isIn: boolean; page: string; code?: (code: string) => void; timer?: ReturnType<typeof setTimeout> }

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
		one.stop.abort(new ModelError("stopped", why));
		await one.end.catch(() => {});
		await (one.isIn ? forget!(account, one.known) : gone(homeOf(account)!));
	}

	const all: Omit<Accounts, "of"> = {
		async start(known) {
			const account = randomBytes(12).toString("hex");
			const home = homeOf(account)!;
			mkdirSync(home, { recursive: true, mode: 0o700 });
			writeFileSync(join(home, "../.gitignore"), "*\n"); // So no search looks into it, whatever folder it begins in.
			const one: Running = { known, stop: new AbortController(), end: Promise.resolve(), isIn: false, page: "" };
			const { signal } = one.stop;
			running.set(account, one);
			one.timer = setTimeout(() => void cancel(account, "Nobody signed in for ten minutes, so Arbor stopped waiting.").catch(() => {}), patience.signIn).unref();
			try {
				await new Promise<void>((ready, fail) => {
					const open = (address: string) => isOf(address, plans[known].hosts) && ((one.page = address), ready(), true);
					one.end = plans[known].signIn(home, signal, open, one).then(() => void (one.isIn = true)).catch((error) => {
						gone(home).catch(() => {});
						throw signal.aborted ? signal.reason : error;
					});
					one.end.then(ready, fail);
					setTimeout(() => one.code && ready(), patience.page).unref(); // The program has opened the browser itself.
				});
			} catch (error) {
				await cancel(account);
				throw error;
			}
			return { account, page: one.page, code: one.code !== undefined };
		},
		done: async (account) => running.get(account)?.end ?? Promise.reject(new Error("This sign-in is over. Begin it again.")),
		code: async (account, code) => void (/^\S+$/.test(code.trim()) && running.get(account)?.code?.(code.trim())),
		cancel: (account) => cancel(account),
	};
	const take: Models["take"] = (account, known) => {
		const one = running.get(account);
		if (!one?.isIn || one.known !== known) return false;
		clearTimeout(one.timer);
		return running.delete(account);
	};
	return { ...all, take, forget, close: () => Promise.allSettled([...running.keys()].map((account) => cancel(account))) };
}
