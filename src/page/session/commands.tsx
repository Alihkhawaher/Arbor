/** What follows a slash in the message box, as far as the page does it itself. `/advisor` goes to the engine, as a skill's name does. */

import { type Asking, commandIn, type ModelRef, modelsNamed, type SessionChange, SLASH } from "../../api";
import { useOffered } from "../models";
import { Button } from "../parts/button";
import { Dialog } from "../parts/dialog";
import { arbor, notice, useAsked } from "../program";
import { type Child, useState } from "../view";

const ASKS: Asking[] = ["auto", "bypass", "secure"];
/** What only a session that is there can do. */
export type OfSession = "compact" | "rewind";

/** The command that a message is, when the page does it. "/plan the garden" is none: nothing can follow that one, and the words would be lost. */
export const ofPage = (text: string) => {
	const found = commandIn(text);
	return !found || found.command.name === "advisor" || (found.words && !found.command.words) ? null : found;
};

interface Does {
	folder: string;
	onChange: (change: SessionChange) => void;
	onSession?: (does: OfSession) => void;
	/** Opens the list of models, with these words in its search. */
	onModels: (typed: string) => void;
}
/** `does` gives false when nothing came of it: the text stays then. */
export function useCommands({ folder, onChange, onSession, onModels }: Does): { does: (text: string) => boolean; window: Child } {
	const [helps, setHelps] = useState(false);
	const list = useOffered();
	const model = (words: string) => {
		const found: ModelRef[] = words ? modelsNamed(words, (list ?? []).map(({ provider, models }) => ({ provider: provider.id, models }))) : [];
		if (found.length === 1) onChange({ model: found[0] });
		else onModels(words);
		return true;
	};
	const no = (text: string) => (notice.set({ text, bad: false }), false);
	const does = (text: string): boolean => {
		const found = ofPage(text);
		if (!found) return false;
		const { command: { name }, words } = found;
		switch (name) {
			case "help": setHelps(true); return true;
			case "models": onModels(words); return true;
			case "model": return model(words);
			case "plan": case "act": onChange({ mode: name }); return true;
			case "permission": {
				const asking = ASKS.find((one) => one === words.toLowerCase());
				if (asking) onChange({ asking });
				return asking ? true : no("It is /permission auto, /permission bypass or /permission secure.");
			}
			default:
				if (!onSession) return no("This session hasn't begun yet.");
				onSession(name as OfSession);
				return true;
		}
	};
	return { does, window: helps && <Help folder={folder} onClose={() => setHelps(false)} /> };
}

function Help({ folder, onClose }: { folder: string; onClose: () => void }) {
	const [skills = []] = useAsked(() => arbor.workspace.skills(folder), [folder]);
	const parts: [string, { name: string; about: string; words?: string }[]][] = [
		["You and the agent", SLASH.filter(({ agent }) => agent)], ["Only you", SLASH.filter(({ agent }) => !agent)], ["Skills", skills],
	];
	return (
		<Dialog title="What can follow a slash" wide onClose={onClose} foot={<Button keys="Esc" onPress={onClose}>Close</Button>}>
			<div className="slashes">
				{parts.filter(([, all]) => all.length).map(([title, all]) => (
					<table key={title}>
						<caption>{title}</caption>
						<tbody>{all.map(({ name, words, about }) => <tr key={name}><td className="mono">/{name}{words && <span className="quiet"> {words}</span>}</td><td dir="auto">{about}</td></tr>)}</tbody>
					</table>
				))}
			</div>
		</Dialog>
	);
}
