/** Runs before the tests of every file (`bunfig.toml`). */

import { afterAll } from "bun:test";
import { madeUpHome, removeFolders } from "./folder";

const { gc } = (globalThis as unknown as { Bun: { gc(now: boolean): void } }).Bun;

madeUpHome();
afterAll(async () => {
	for (let tries = 0; ; tries++) {
		try {
			return removeFolders();
		} catch (error) {
			if (tries === 30) throw error;
			// A program that was just stopped holds its folder for a moment, and Bun a closed database until its statements are collected.
			gc(true);
			await new Promise((done) => setTimeout(done, 100));
		}
	}
});
