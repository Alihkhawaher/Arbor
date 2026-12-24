/** The loop, compaction, prompt and rules, sessions on the disk, projects, settings, stats. */

import type { Checkpoints, CommandRunner, Engine, Models, Secrets, ToolSource } from "../api";
import { adopt, makeBackend } from "./backend";
import { Core } from "./engine";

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
}

const NOT_YET = "There is no history yet.";

export async function openEngine(parts: EngineParts): Promise<Engine> {
	const core = new Core(parts);
	return {
		backend: makeBackend(core),
		// Not written yet: its page is empty until it is.
		history: {
			list: async () => ({ rows: [], more: false }), look: async () => ({ can: false, says: NOT_YET, change: "" }),
			bringBack: () => Promise.reject(new Error(NOT_YET)), forget: async () => {},
		},
		listen: (hear) => core.listen(hear),
		adopt: async (past) => adopt(core, past),
		close: () => core.close(),
	};
}
