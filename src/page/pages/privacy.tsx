import type { Private } from "../../api";
import { Button } from "../parts/button";
import { Dialog } from "../parts/dialog";
import { List, Row } from "../parts/row";
import { Sheet, Some, Sure } from "../parts/sheet";
import { arbor, notice, run, useAsked } from "../program";
import { type Child, useState } from "../view";

/** What was found, never its value. `more`: further buttons of a row. A thing that stands in many places is fine in all of them. */
export function Finds({ found, more }: { found: Private[]; more?: (one: Private) => Child }) {
	const [fine, setFine] = useState<string[]>([]);
	const isFine = (one: Private) => void run(arbor.privacy.fine([one.mark])).then((well) => well && setFine((all) => [...all, one.mark]));
	const left = found.filter(({ mark }) => !fine.includes(mark));
	if (!left.length) return <p className="quiet">Nothing private is left in it.</p>;
	return (
		<List label="Private things">
			<Some all={left} first={30} draw={(one) => (
				<Row key={`${one.mark} ${one.place}`} title={one.what} detail={one.place} onPress={one.path ? () => void run(arbor.shell.openFile(one.path as string, one.line || null)) : undefined}
					acts={<><Button kind="plain" onPress={() => isFine(one)}>This is fine</Button>{more?.(one)}</>} />
			)} />
		</List>
	);
}

/** All of a repository, before somebody makes it public. */
export function PrivacyScreen({ folder }: { folder: string }) {
	const [seen, again] = useAsked(() => arbor.privacy.look(folder), [folder]);
	const [asked, setAsked] = useState<{ marks: string[]; fine?: boolean } | null>(null);
	const [works, setWorks] = useState(false);
	const close = () => setAsked(null);
	const takeOut = (marks: string[], there: boolean) => {
		close();
		setWorks(true);
		void run(arbor.privacy.takeOut(folder, marks, there).then((text) => notice.set({ text, bad: false, stays: true }))).then(() => (setWorks(false), again()));
	};
	const marks = [...new Set(seen?.found.map(({ mark }) => mark))];
	const { remotes = [], found = [], more = 0 } = seen ?? {};
	return (
		<Sheet title="Private things" about={<><bdi>{folder}</bdi>: all branches and tags with their history, and what isn't committed.</>}
			end={found.length > 0 && !works && <><Button onPress={() => setAsked({ marks, fine: true })}>All of it is fine</Button><Button onPress={() => setAsked({ marks })}>Take all of it out…</Button></>}
		>
			{works ? <p className="quiet">Taking it out…</p> : !seen ? <p className="quiet">Looking through it…</p> : found.length ? (
				<Finds found={found} more={(one) => <Button kind="plain" onPress={() => setAsked({ marks: [one.mark] })}>Take it out…</Button>} />
			) : <p className="quiet">Nothing private was found.</p>}
			{more > 0 && !works && <p className="quiet">And {more.toLocaleString("en")} more: they come once these are done.</p>}
			{asked?.fine && <Sure title="Is all of it fine?" does="All of it is fine" onClose={close} onYes={() => void run(arbor.privacy.fine(asked.marks)).then(again)}>Arbor never asks about these again, in no project.</Sure>}
			{asked && !asked.fine && (
				<Dialog title="Take it out?" onClose={close} foot={<>
					<Button kind="plain" keys="Esc" onPress={close}>Cancel</Button>
					{remotes.length > 0 && <Button kind="risky" onPress={() => takeOut(asked.marks, true)}>Here and on {remotes.join(", ")}</Button>}
					<Button kind="go" onPress={() => takeOut(asked.marks, false)}>{remotes.length ? "Only here" : "Take it out"}</Button>
				</>}>
					<p>REMOVED takes its place in the files and in the commits, which get new ids. The old commits, and the files as they were, stay on this computer.</p>
					{remotes.length > 0 && <p>On {remotes.join(", ")} the new commits can take the place of the old. Everybody who has a copy must fetch a new one then.</p>}
					<p className="quiet">A key or a password that was public once has to be changed all the same.</p>
				</Dialog>
			)}
		</Sheet>
	);
}
