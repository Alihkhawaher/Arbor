import type { Private } from "../../api";
import { Button } from "../parts/button";
import { Dialog } from "../parts/dialog";
import { List } from "../parts/row";
import { Sheet, Some, Sure } from "../parts/sheet";
import { arbor, notice, run, useAsked } from "../program";
import { many, seen } from "../say";
import { type Child, useState } from "../view";

const PLACES = 3;

/** What was found, never its value: a row for each, however often it stands there. `more`: further buttons of a row. */
export function Finds({ found, more }: { found: Private[]; more?: (mark: string) => Child }) {
	const [fine, setFine] = useState<string[]>([]);
	const isFine = (mark: string) => void run(arbor.privacy.fine([mark])).then((well) => well && setFine((all) => [...all, mark]));
	const left = [...Map.groupBy(found, ({ mark }) => mark)].filter(([mark]) => !fine.includes(mark));
	if (!left.length) return <p className="quiet">Nothing private is left in it.</p>;
	return (
		<List label="Private things">
			<Some all={left} first={30} draw={([mark, places]) => {
				const there = places.find(({ path }) => path !== null);
				return (
					<div role="listitem" key={mark} className="private">
						<div>
							<b>{seen(places[0].what)}</b>
							{places.slice(0, PLACES).map(({ place }) => <bdi key={place} className="quiet">{seen(place)}</bdi>)}
							{places.length > PLACES && <span className="quiet">and in {many(places.length - PLACES, "more place", "more places")}</span>}
						</div>
						<div className="buttons">
							{there && <Button kind="plain" onPress={() => void run(arbor.shell.openFile(there.path as string, there.line || null))}>Open</Button>}
							<Button kind="plain" onPress={() => isFine(mark)}>This is fine</Button>
							{more?.(mark)}
						</div>
					</div>
				);
			}} />
		</List>
	);
}

/** All of a repository, before somebody makes it public. */
export function PrivacyScreen({ folder }: { folder: string }) {
	const [answer, again] = useAsked(() => arbor.privacy.look(folder).then((all) => ({ ...all, why: "" }),
		(error: unknown) => ({ found: [], more: 0, remotes: [], why: error instanceof Error ? error.message : String(error) })), [folder]);
	const [asked, setAsked] = useState<{ marks: string[]; fine?: boolean } | null>(null);
	const [works, setWorks] = useState(false);
	const close = () => setAsked(null);
	const takeOut = (marks: string[], there: boolean) => {
		close();
		setWorks(true);
		void run(arbor.privacy.takeOut(folder, marks, there).then((text) => notice.set({ text, bad: false, stays: true }))).then(() => (setWorks(false), again()));
	};
	const { found, more, remotes, why } = answer ?? { found: [], more: 0, remotes: [], why: "" };
	const marks = [...new Set(found.map(({ mark }) => mark))];
	const names = remotes.join(", ");
	return (
		<Sheet title="Private things" about={<><bdi>{folder}</bdi>: all branches and tags with their history, and what isn't committed.</>}
			end={marks.length > 0 && !works && <><Button onPress={() => setAsked({ marks, fine: true })}>All of it is fine</Button><Button onPress={() => setAsked({ marks })}>Take all of it out…</Button></>}
		>
			{works ? <p className="quiet" role="status">Taking it out…</p> : !answer ? <p className="quiet" role="status">Looking through its files and its whole history…</p> : why ? (
				<p role="alert">It couldn't be looked through: {seen(why)} <Button kind="plain" onPress={again}>Try again</Button></p>
			) : marks.length ? <Finds found={found} more={(mark) => <Button kind="plain" onPress={() => setAsked({ marks: [mark] })}>Take it out…</Button>} />
				: <p className="quiet">Nothing private was found.</p>}
			{more > 0 && !works && <p className="quiet">There are {many(more, "more place", "more places")}. They come once these are done.</p>}
			{asked?.fine && <Sure title="Is all of it fine?" does="All of it is fine" onClose={close} onYes={() => void run(arbor.privacy.fine(asked.marks)).then(again)}>Arbor never asks about these again, in no project.</Sure>}
			{asked && !asked.fine && (
				<Dialog title="Take it out?" onClose={close} foot={<>
					<Button kind="plain" keys="Esc" onPress={close}>Cancel</Button>
					{names && <Button kind="risky" onPress={() => takeOut(asked.marks, true)}>Here and on {names}</Button>}
					<Button kind="go" onPress={() => takeOut(asked.marks, false)}>{names ? "Only here" : "Take it out"}</Button>
				</>}>
					<p>REMOVED takes its place in the files and in the commits, which get new ids. The old commits, and the files as they were, stay on this computer.</p>
					{names && <p>On {names} the new commits can take the place of the old. Everybody who has a copy must fetch a new one then.</p>}
					<p className="quiet">A key or a password that was public once has to be changed all the same.</p>
				</Dialog>
			)}
		</Sheet>
	);
}
