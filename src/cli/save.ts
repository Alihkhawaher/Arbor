/** `arbor save`: a chat as a file. It is there whole, or not at all. */

import { existsSync, statSync } from "node:fs";
import { rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type Core, sessionNamed } from "./follow";

/** Gives the file's path; how it ends says the form. What is there already stays: a chat never takes another file's place. */
export async function save({ backend }: Core, session: string, file: string | undefined, folder: string): Promise<string> {
	const as = /\.html?$/i.test(file ?? "") ? "html" : /\.txt$/i.test(file ?? "") ? "text" : "markdown";
	const { name, text } = await backend.chatFile(sessionNamed(await backend.sessions(), session).id, as);
	const given = resolve(folder, file ?? name);
	const path = file && statSync(given, { throwIfNoEntry: false })?.isDirectory() ? join(given, name) : given;
	if (existsSync(path)) throw new Error(`There is a ${path} already: give another name.`);
	const half = `${path}.${process.pid}.half`;
	try {
		await writeFile(half, text);
		await rename(half, path);
	} catch (error) {
		await rm(half, { force: true }).catch(() => {});
		throw new Error(`The chat could not be saved: ${(error as Error).message}`, { cause: error });
	}
	return path;
}
