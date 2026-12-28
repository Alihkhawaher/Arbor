/** Going back to before a message: first what that would do, then the user's choice. Nothing changes before it. */

import type { MessageItem, Rewind } from "../../api";
import { Button } from "../parts/button";
import { Dialog } from "../parts/dialog";
import { Empty, Mark } from "../parts/mark";
import { Some } from "../parts/sheet";
import { Path } from "../parts/turn";
import { arbor, run, say } from "../program";
import { ago, many, nameOf } from "../say";
import { type Child, useEffect, useState } from "../view";
import type { Followed } from "./follow";
import { Counts } from "./items";

/** `item`: back to before this message; null: the last way back is undone. `edit`: its text goes into the message box then. */
export interface Asks { item: MessageItem | null; edit?: boolean }

const firstOf = ({ text, files }: MessageItem) => text.split("\n").find((line) => line.trim()) ?? files.map(nameOf).join(", ");
const WHY: Record<Rewind["stays"][number]["why"], string> = { changed: "something else changed it", unclear: "it is unclear who changed it", noCopy: "there is no copy of it" };
/** So many of each kind stand there at once. */
const FIRST = 8;

function List<T>({ title, all, draw }: { title: string; all: T[]; draw: (one: T) => Child }) {
	return all.length > 0 && (
		<section>
			<b>{title}</b>
			<div role="list"><Some all={all} first={FIRST} draw={draw} /></div>
		</section>
	);
}

/** `onDone`: it has gone back. */
export function RewindSheet({ session, asks: { item, edit }, onClose, onDone }: { session: string; asks: Asks; onClose: () => void; onDone: () => void }) {
	const [found, setFound] = useState<Rewind | null>(null);
	const [goes, setGoes] = useState(false);
	const undo = () => run(arbor.backend.undoRestore(session));
	const look = async (first: boolean) => {
		try {
			const found = await arbor.backend.rewind(session, item?.id ?? null);
			// All of it can be undone, and that can be taken back: there is nothing to say first.
			if (first && !item && !found.stays.length && !found.beyond.length && !found.why) {
				if (await undo()) onDone();
				return onClose();
			}
			setFound(found);
		} catch (error) {
			say(error);
			onClose();
		}
	};
	useEffect(() => void look(true), []);
	const go = async (files: boolean) => {
		if (goes || !found) return;
		setGoes(true);
		if (await (item ? run(arbor.backend.restore(session, item.id, { files, chat: true }, found)) : undo())) return onDone(), onClose();
		// Something is otherwise by now: it is shown as it is.
		await look(false);
		setGoes(false);
	};
	if (!found && !item) return null;
	const files = Boolean(found?.back.length);
	return (
		<Dialog
			title={item ? "Go back to before this message?" : "Undo the way back?"} wide onClose={onClose}
			foot={<>
				<Button kind="plain" keys="Esc" onPress={onClose}>Cancel</Button>
				{item && <Button kind={files ? undefined : "go"} disabled={!found || goes} onPress={() => void go(false)}>Only the chat</Button>}
				{(files || !item) && <Button kind="go" disabled={goes} onPress={() => void go(true)}>{item ? "Chat and files" : "Undo"}</Button>}
			</>}
		>
			<div className="rewind">
				{item && <blockquote className="cut" dir="auto">{firstOf(item)}</blockquote>}
				{!found ? <p className="quiet"><Mark state="working" /> Looks which files would go back</p> : (
					<>
						<List
							title={item ? `${many(found.back.length, "file")} can go back` : `${many(found.back.length, "file")} will be as before the way back`} all={found.back}
							draw={({ path, name, state, added, removed }) => (
								<div role="listitem" className="line-row" key={path ?? name}>
									<Path>{path ?? name}</Path>
									{state !== "changed" && <span className="quiet">{state === "gone" ? "goes away" : "comes back"}</span>}
									<span className="number end"><Counts added={added} removed={removed} /></span>
								</div>
							)}
						/>
						<List
							title={`${many(found.stays.length, "file")} will stay as now`} all={found.stays}
							draw={({ path, why }) => <div role="listitem" className="line-row" key={path}><Path>{path}</Path><span className="quiet end">{WHY[why]}</span></div>}
						/>
						<List title="What no copy takes back" all={found.beyond} draw={(words) => <div role="listitem" key={words}><bdi>{words}</bdi></div>} />
						{found.why && <p>{found.why}</p>}
						{!files && !found.why && !found.stays.length && item && <p className="quiet">No file has changed since then.</p>}
						{item && <p className="quiet">{edit ? "The message goes back into the box, to be changed." : "This message and all after it leave the chat."} You can undo it.</p>}
					</>
				)}
			</div>
		</Dialog>
	);
}

/** `/rewind`: the user's messages, the newest first. */
export function RewindList({ followed, onPick, onClose }: { followed: Followed; onPick: (item: MessageItem) => void; onClose: () => void }) {
	const { items = [], more = false } = followed.chat ?? {};
	const [looks, setLooks] = useState(false);
	const own = items.filter((item): item is MessageItem => item.type === "message" && item.from.by === "user").reverse();
	return (
		<Dialog title="Back to before which message?" wide onClose={onClose} foot={<Button kind="plain" keys="Esc" onPress={onClose}>Cancel</Button>}>
			<div className="rewind-list">
				{own.map((item) => (
					<button type="button" className="line-row" key={item.id} onClick={() => onPick(item)}><bdi className="cut">{firstOf(item)}</bdi><span className="number end">{ago(item.at)}</span></button>
				))}
				{!own.length && !more && <Empty title="There is no message of yours yet" />}
				{more && <Button kind="plain" disabled={looks} onPress={() => (setLooks(true), void followed.older().finally(() => setLooks(false)))}>Further back</Button>}
			</div>
		</Dialog>
	);
}
