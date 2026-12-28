/** The loop, compaction, prompt and rules, sessions on the disk, projects, settings, stats. */

import type { Checkpoints, CommandRunner, Engine, FindPrivate, Models, Secrets, ToolSource } from "../api";
import { adopt, makeBackend } from "./backend";
import { Core } from "./engine";

export { tellNews } from "./news";
export { GUIDE, NEWS } from "./texts";

export interface EngineParts {
	/** Arbor's folder, `~/.arbor` when the program runs for its user. */
	data: string;
	secrets: Secrets;
	models: Models;
	/** In the order their tools are told to a model. */
	sources: ToolSource[];
	checkpoints: Checkpoints;
	/** For hooks. Without it none runs. */
	commands?: CommandRunner;
	/** What is private in a text that goes to an adviser. */
	findPrivate?: FindPrivate;
	/** The program ends after one turn, as a script's does: a message is no sign that the user is there. */
	once?: boolean;
}

export async function openEngine(parts: EngineParts): Promise<Engine> {
	const core = new Core(parts);
	return {
		backend: makeBackend(core),
		history: core.history,
		listen: (hear) => core.listen(hear),
		adopt: async (past) => adopt(core, past),
		close: () => core.close(),
	};
}
