import type { Setting } from "../api";

/** The engine's own settings; the other parts bring theirs. */
export const SETTINGS: Setting[] = [
	{
		key: "models.default", page: "Models", label: "Model for new sessions", kind: { type: "model" }, default: "",
		help: "Each session can have another one. Empty: the one you chose last.",
	},
	{
		key: "models.longestAnswer", page: "Models", label: "Longest answer", default: 0,
		kind: { type: "number", min: 0, max: 1_000_000, step: 1_000, unit: "tokens" },
		help: "0: as much as the model gives. An answer that is cut off is continued.",
	},
	{
		key: "chat.compactAt", page: "Models", label: "Make a long chat shorter at", default: 85,
		kind: { type: "number", min: 30, max: 95, step: 5, unit: "% of the context" },
		help: "Then the model gets a summary in place of the older part. The chat itself keeps everything.",
	},
	{
		key: "rules.own", page: "Rules", label: "Your rules", kind: { type: "text", lines: true }, default: "",
		help: "Every new session reads them, before a project's AGENTS.md, CLAUDE.md or .clinerules.",
	},
];
