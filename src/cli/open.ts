/** Puts the parts of Arbor together for the command line. */

import { homedir } from "node:os";
import { join } from "node:path";
import type { Core } from "./follow";

/** The program, and what ends it: every turn is stopped and all is on the disk when that is done. */
export interface Arbor { program: Core; close(): Promise<void> }

/** Where Arbor keeps everything, the extension too. */
export const data = () => join(homedir(), ".arbor");

export async function openArbor(): Promise<Arbor> {
	throw new Error(`The engine is not joined to the command line yet; it will keep its data in ${data()}.`);
}
