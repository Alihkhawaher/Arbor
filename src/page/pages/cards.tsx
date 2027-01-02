/** The cards over the message box of a new session: what one can begin with, each with a drawing that says it without words. */

import app from "../cards/app.svg" with { type: "text" };
import askFile from "../cards/ask-file.svg" with { type: "text" };
import bug from "../cards/bug.svg" with { type: "text" };
import clip from "../cards/clip.svg" with { type: "text" };
import files from "../cards/files.svg" with { type: "text" };
import learn from "../cards/learn.svg" with { type: "text" };
import lookUp from "../cards/look-up.svg" with { type: "text" };
import pc from "../cards/pc.svg" with { type: "text" };
import picture from "../cards/picture.svg" with { type: "text" };
import write from "../cards/write.svg" with { type: "text" };
import { useArrows } from "../parts/keys";

/** `words`: how its request begins, for the message box. `task`: one of the tasks that come with Arbor. */
export interface Card { id: string; name: string; about: string; drawing: string; words?: string; task?: string }
/** In the order in which they are shown. */
const CARDS: Card[] = [
	{ id: "learn", drawing: learn, name: "Learn Arbor", about: "Start here: a lesson in six small steps", task: "first-lesson" },
	{ id: "app", drawing: app, name: "Build a small app", about: "From one sentence to a page you can use", words: "Build me a small app that " },
	{ id: "files", drawing: files, name: "Work on my files", about: "It reads and changes a folder you choose" },
	{ id: "look-up", drawing: lookUp, name: "Look something up", about: "On the web, with its sources", words: "Look this up on the web, and name your sources: " },
	{ id: "ask-file", drawing: askFile, name: "Ask about a file", about: "A PDF, a picture, a table" },
	{ id: "write", drawing: write, name: "Write something", about: "A letter, a reply, a plan", words: "Help me write " },
	{ id: "picture", drawing: picture, name: "Make a picture", about: "Say what it shows, and the style", words: "Make a picture of " },
	{ id: "clip", drawing: clip, name: "Make a short clip", about: "A few seconds of film", words: "Make a short clip of " },
	{ id: "bug", drawing: bug, name: "Find a bug", about: "It finds out why, and repairs it", words: "Find out why this goes wrong, and repair it: " },
	{ id: "pc", drawing: pc, name: "Check my PC", about: "Finds what is slow, fixes what you approve", task: "check-my-pc" },
];
const MOST = 8;

/** Only what works here. `tasks`: those that fit this computer. `makes`: what a server makes, as `Media` has it. `worked`: the user has work of their own. */
export function cardsFor({ tasks, makes, search, worked }: { tasks: string[]; makes: string[]; search: boolean; worked: boolean }): Card[] {
	const works: Record<string, boolean> = { learn: !worked, "look-up": search, picture: makes.includes("picture"), clip: makes.includes("video") };
	return CARDS.filter(({ id, task }) => (works[id] ?? true) && (!task || tasks.includes(task))).slice(0, MOST);
}

/** What was typed stays, behind the card's words; those of a card before it go. */
export const withWords = (words: string, text: string) => words + text.slice(CARDS.find((card) => card.words && text.startsWith(card.words))?.words!.length ?? 0);

export const Cards = ({ cards, onPress }: { cards: Card[]; onPress: (card: Card) => void }) => (
	<div className="cards" role="list" aria-label="What to begin with" {...useArrows(".card", { across: true, letters: true })}>
		{cards.map((card) => (
			<div key={card.id} role="listitem">
				<button type="button" className="card" onClick={() => onPress(card)}>
					<img src={`data:image/svg+xml,${encodeURIComponent(card.drawing)}`} alt="" />
					<span className="title">{card.name}</span>
					<span className="quiet">{card.about}</span>
				</button>
			</div>
		))}
	</div>
);
