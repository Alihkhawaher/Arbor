/** Files, search, edits, commands and their guard, checkpoints, web pages, skills, and the tools between sessions. */

import type { Checkpoints, ToolSource, Workspace } from "../api";

export function openTools(_parts: { data: string }): { source: ToolSource; workspace: Workspace; checkpoints: Checkpoints } {
	throw new Error("src/tools is not written yet.");
}
