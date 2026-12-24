/** Opens the program for the command line. */

import { homedir } from "node:os";
import { join } from "node:path";
import { oldFolder, openArbor as open } from "../program";
import type { Core } from "./follow";
import { openLink } from "./system";

/** The program, and what ends it: every turn is stopped and all is on the disk when that is done. */
export interface Arbor { program: Core; close(): Promise<void>; problems?: string[] }

/** `~/.arbor`, the extension's too. What the parts bring along lies beside this program (`build.ts`). `once`: it ends by itself soon. `chat`: it is the plain terminal. */
export async function openArbor(once: boolean, chat: boolean): Promise<Arbor> {
	const folder = oldFolder();
	const program = await open({
		data: join(homedir(), ".arbor"), files: (part) => join(import.meta.dirname, "files", part), openLink, old: folder ? { folder } : undefined, once, chat,
	});
	return { program, close: program.close, problems: program.problems };
}
