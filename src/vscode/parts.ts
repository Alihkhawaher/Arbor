/** Opens the parts and joins them to one program. */

import type { Engine, Program } from "../api";

export type Parts = Omit<Program, "shell" | "listen"> & Pick<Engine, "listen" | "adopt" | "close">;

export interface Around {
	/** Arbor's folder. */
	data: string;
	/** The vault of the Arbor before this one, and its key as it stands in VS Code's secret storage. The vault copies it once. */
	old: { file: string; key(): Promise<string | undefined> };
	/** Where the files that come with a part are. */
	files(part: string): string;
	openLink(url: string): Promise<void>;
}

export async function openParts(_around: Around): Promise<Parts> {
	throw new Error("the other parts are not joined yet.");
}
