/** The loop, compaction, prompt and rules, sessions on the disk, projects, settings, stats. */

import type { Checkpoints, Engine, Models, Secrets, ToolSource } from "../api";

export interface EngineParts {
	/** Arbor's folder, `~/.arbor` when the program runs for its user. */
	data: string;
	secrets: Secrets;
	models: Models;
	/** In the order their tools are told to a model. */
	sources: ToolSource[];
	checkpoints: Checkpoints;
}

export function openEngine(_parts: EngineParts): Promise<Engine> {
	throw new Error("src/engine is not written yet.");
}
