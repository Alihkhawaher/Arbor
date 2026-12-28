import { OWN, type Setting } from "../api";
import { WORK } from "./prompt";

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
		key: OWN.stays, page: "Models", label: "What stays of a chat made shorter", default: 0, kind: { type: "number", min: 0, max: 1_000_000, step: 5000, unit: "tokens" },
		help: "So much of its newest part stays word for word, at most half of the room, and the server reads it anew. 0: by how fast it reads. Each session can have its own.",
	},
	{
		key: OWN.adviser, page: "Models", label: "Adviser", kind: { type: "model" }, default: "",
		help: "A stronger model that your agents ask when they are stuck, or when you write /advisor. It gets the question and nothing else, so it learns less than a session's own model. Empty: you are asked at the first question.",
	},
	{
		key: OWN.folder, page: "Sessions", label: "Folder for new sessions", kind: { type: "folder" }, default: "",
		help: "A new session without a project gets a folder of its own in it, named after its first words. Empty: the folder \"Arbor\" in your own one.",
	},
	{
		key: "rules.own", page: "Rules", label: "Your rules", kind: { type: "text", lines: true }, default: "",
		help: "Every new session reads them, before a project's AGENTS.md and CLAUDE.md.",
	},
	{
		key: "rules.prompt", page: "Rules", label: "System prompt", kind: { type: "text", lines: true }, default: WORK,
		help: "How a model is to work. New sessions take a change, and others when they are made shorter. Arbor adds what it needs, and your rules.",
	},
	{
		// Its parts, "steps", "commands", "changes" and "numbers": all that isn't there is folded, so none is the simplest view.
		key: "look.shows", page: "Look", label: "How much a chat shows", kind: { type: "list" }, default: [],
		help: "Simple: the answers, and one line for the work between them. Steps: a row for each step. Everything: commands and their output are open, too.",
	},
	{
		key: "look.context", page: "Look", label: "Context: how full it is", kind: { type: "switch" }, default: true,
		help: "Beside the button that sends. Switched off, a bar still comes once it is nearly full.",
	},
	{
		key: "look.spelling", page: "Look", label: "Check the spelling", kind: { type: "switch" }, default: true,
		help: "In the message box, in VS Code on Windows: a wavy line under what Windows doesn't know. A browser has its own switch for it.",
	},
	{
		key: "look.thinking", page: "Look", label: "Show what the model thinks", kind: { type: "switch" }, default: false,
		help: "In every chat it is open while it is written, and stays open. The switch \"Thinking\" under a chat is the same one.",
	},
];
