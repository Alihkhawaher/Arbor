/** Stands in for `src/tools` until that is there: then this file goes, and `index.ts` takes `openTools` from "../tools". */

import type { Checkpoints, ToolSource, Workspace } from "../api";

const missing = () => Promise.reject(new Error("The tools for files are not joined yet."));

export function openTools(_given: { data: string; files: string }): { source: ToolSource; workspace: Workspace; checkpoints: Checkpoints } {
	return {
		source: { tools: () => [] },
		workspace: {
			find: async () => [], exist: async (_, paths) => paths.map(() => null), skills: async () => [], changes: async () => [],
			change: async () => ({ before: null, after: null }),
		},
		checkpoints: { make: async () => null, restore: missing, undo: missing, forget: async () => {} },
	};
}
