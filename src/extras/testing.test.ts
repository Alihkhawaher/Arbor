/** What several tests of this part use. */

import { setTimeout as sleep } from "node:timers/promises";

/** Bun lets go of a closed SQLite file only when its statements are cleaned up; Node does it at once. */
export async function letGo(): Promise<void> {
	await sleep(1);
	(globalThis as unknown as { Bun: { gc(now: boolean): void } }).Bun.gc(true);
}

/** Waits until something is so. */
export async function until<T>(look: () => T | Promise<T>, most = 10_000): Promise<NonNullable<T>> {
	for (const end = Date.now() + most; ; await sleep(10)) {
		const seen = await look();
		if (seen) return seen as NonNullable<T>;
		if (Date.now() > end) throw new Error(`It didn't come within ${most} ms: ${look}`);
	}
}
