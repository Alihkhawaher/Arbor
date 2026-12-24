/** The session memory: what was said and done in every session, to search in. */

import type { Memo } from "../../api";
import { MoreHorizontal, Search } from "../../view/icons";
import { Button } from "../parts/button";
import { Choice } from "../parts/choice";
import { Field } from "../parts/field";
import { MenuButton } from "../parts/menu";
import { Sheet, Sure } from "../parts/sheet";
import { arbor, go, run, say, sessions, useAsked } from "../program";
import { ago, many, size } from "../say";
import { SessionLink } from "../session/items";
import { type Child, useEffect, useMemo, useRef, useState } from "../view";

const WHO: Record<Memo["kind"], string> = { user: "You", message: "Message", answer: "Answer", tool: "Tool", network: "Network" };

/** The words that were looked for stand out in what was found. */
export function marked(text: string, words: string): Child {
	const each = words.match(/[\p{L}\p{N}]+/gu);
	if (!each) return text;
	return text.split(new RegExp(`(${each.join("|")})`, "giu")).map((part, index) => (index % 2 ? <mark key={index}>{part}</mark> : part));
}

/** Counts the changes of the memory or the history, once a second at most: at work they tell of them several times a second. */
export function useChanges(of: "memory" | "history"): number {
	const [times, setTimes] = useState(0);
	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const leave = arbor.listen((event) => {
			if (event.type !== "changed" || event.what !== of) return;
			timer ??= setTimeout(() => {
				timer = undefined;
				setTimes((before) => before + 1);
			}, 1000);
		});
		return () => {
			leave();
			clearTimeout(timer);
		};
	}, []);
	return times;
}

export function MemoryScreen() {
	const changes = useChanges("memory");
	const [counts, countAgain] = useAsked(() => arbor.memory.counts(), [changes]);
	const [old, oldAgain] = useAsked(() => arbor.memory.old(), [changes]);
	const [projects = []] = useAsked(() => arbor.backend.projects(), [], "projects");
	const [words, setWords] = useState("");
	const [project, setProject] = useState("");
	const [{ found, next }, setFound] = useState<{ found: Memo[] | null; next: string | null }>({ found: null, next: null });
	const [forget, setForget] = useState<Memo | null>(null);
	const last = useRef(0);
	const look = async (from: string | null) => {
		const own = ++last.current;
		try {
			const page = await arbor.memory.search({ words: words.trim(), ...(project && { project }) }, from);
			// What was typed meanwhile has asked anew.
			if (own === last.current) setFound((before) => ({ found: from ? [...(before.found ?? []), ...page.found] : page.found, next: page.next }));
		} catch (error) {
			if (own === last.current) say(error);
		}
	};
	useEffect(() => {
		const timer = setTimeout(() => void look(null), words ? 200 : 0);
		return () => clearTimeout(timer);
	}, [words, project]);
	useEffect(() => {
		// All of the old memory is here: what wasn't found before may be there now.
		if (old === null && found?.length === 0) void look(null);
	}, [old === null]);
	const takeOld = () => {
		void run(arbor.memory.takeOld()).then(oldAgain);
		oldAgain();
	};
	const forgotten = async (session: string) => {
		await arbor.memory.forget(session);
		countAgain();
		await look(null);
	};
	const about = counts && `${many(counts.entries, "entry", "entries")} from ${many(counts.sessions, "session")}, ${size(counts.bytes)}${counts.waiting ? `. ${many(counts.waiting, "session")} still to be read in` : ""}`;
	return (
		<Sheet title="Session memory" about={about} end={<Button onPress={() => go({ page: "settings", at: "memory" })}>Its settings</Button>}>
			<div className="look-for">
				<Field value={words} onChange={setWords} label="Search in all sessions" placeholder="Search in all sessions" icon={<Search size={16} />} autoFocus />
				{projects.length > 0 && <Choice label="Project" value={project} onChange={setProject} options={[{ value: "", label: "Every project" }, ...projects.map(({ id, name }) => ({ value: id, label: name }))]} />}
			</div>
			{old && (
				<div className="title-line">
					<p className="quiet">
						{old.taking ? `Bringing the old memory over: ${many(old.entries, "entry", "entries")} to go` : `The old memory also has ${many(old.entries, "entry", "entries")} of ${many(old.sessions, "deleted session")}`}
					</p>
					{!old.taking && <Button onPress={takeOld}>Bring them over</Button>}
				</div>
			)}
			{found?.map((memo) => <Entry key={memo.id} memo={memo} words={words} onForget={() => setForget(memo)} />)}
			{found?.length === 0 && <p className="quiet">{words ? "Nothing has these words." : "Nothing yet. What is said and done in your sessions will be here."}</p>}
			{next && <Button kind="plain" onPress={() => void look(next)}>More</Button>}
			{forget && (
				<Sure title={`Forget “${forget.title}”?`} does="Forget" onClose={() => setForget(null)} onYes={() => void run(forgotten(forget.session))}>All entries of this session go from the memory. The session itself stays.</Sure>
			)}
		</Sheet>
	);
}

function Entry({ memo, words, onForget }: { memo: Memo; words: string; onForget: () => void }) {
	const [whole, setWhole] = useState<string | null>(null);
	const there = sessions.use().some(({ id }) => id === memo.session);
	const text = useMemo(() => marked(whole ?? memo.text, words), [whole, memo.text, words]);
	return (
		<article className="memo">
			<div className="line-row">
				<span className="quiet">{WHO[memo.kind]}</span>
				<span className="cut">{there ? <SessionLink id={memo.session} /> : <bdi>{memo.title}</bdi>}</span>
				<span className="number end">{ago(memo.at)}</span>
				<MenuButton icon={<MoreHorizontal size={14} />} label="More" items={[{ label: "Forget this session", risky: true, onPick: onForget }]} />
			</div>
			<p dir="auto" className={memo.kind === "tool" || memo.kind === "network" ? "mono" : undefined}>{text}</p>
			{memo.cut && whole === null && <Button kind="plain" onPress={() => void run(arbor.memory.read(memo.id).then(({ text: all }) => setWhole(all)))}>Show all of it</Button>}
		</article>
	);
}
