/** What follows a slash in a message box, the same on a page and in the terminal. A skill's name goes the same way; the terminal has more of its own. */

export interface Command {
	name: string; also?: string[]; // Without the slash. `also`: other spellings, which no list shows.
	words: string; // What may follow: "[words]", "question". Empty: nothing.
	about: string;
	/** The agent may give it as well, by a tool of the engine's. The others only the user can: how a session works, and what goes back, is theirs. */
	agent: boolean;
}

/** In the order to show them. `/advisor` goes to the engine as it was written, as a skill's name does; the others the screen does itself. */
export const SLASH: readonly Command[] = [
	{ name: "help", words: "", about: "what can follow a slash, and who may use it", agent: true },
	{ name: "models", words: "[words]", about: "the models of all your providers, or those with these words in their name", agent: true },
	{ name: "advisor", also: ["adviser"], words: "question", about: "asks a stronger model, which sees the question and nothing else", agent: true },
	{ name: "model", words: "[name]", about: "another model for this session", agent: false },
	{ name: "plan", words: "", about: "only looks and plans", agent: false },
	{ name: "act", words: "", about: "does it; a finished plan is carried out", agent: false },
	{ name: "permission", words: "[auto, bypass or secure]", about: "what this session asks before it does it", agent: false },
	{ name: "rewind", words: "", about: "back to before one of your messages: chat and files, or only the chat", agent: false },
	{ name: "compact", words: "", about: "makes the conversation shorter for the model", agent: false },
];

/** The command that a message is, with what follows it. Null: it is none of these. */
export function commandIn(text: string): { command: Command; words: string } | null {
	const [, name = "", words = ""] = /^\/([\w-]+)(?:\s+([^]*))?$/.exec(text.trim()) ?? [];
	const command = SLASH.find((one) => one.name === name.toLowerCase() || one.also?.includes(name.toLowerCase()));
	return command ? { command, words: words.trim() } : null;
}

/** Those to show while one is typed: `begun` is what stands behind the slash. `within` a sentence only the agent's have a meaning. */
export const offered = (begun: string, within: boolean): Command[] => SLASH.filter(({ name, agent }) => name.startsWith(begun.toLowerCase()) && (agent || !within));
