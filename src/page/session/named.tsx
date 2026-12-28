/** The menu of a file's name, wherever it stands in the chat: what carries `data-file` has it. */

import { type Files, kindOf, openFile, partsOfName } from "../files";
import type { Place } from "../parts/float";
import { Menu } from "../parts/menu";
import { arbor, run } from "../program";
import { nameOf } from "../say";
import { copyPlain } from "../text/copy";
import { type Child, type Happening, useState } from "../view";

/** The system is that of the program, which a browser may not share: its paths tell. */
export const showIn = (path: string): string =>
	/^([a-z]:|[\\/]{2})/i.test(path) ? "Show in Windows Explorer" : /^\/(Users|Volumes|Applications)\//.test(path) ? "Show in Finder" : "Show in its folder";

/** What is looked at or listened to is answered as a whole; of any other file a piece is marked. */
const isSeenOrHeard = (path: string) => Boolean(kindOf(path)) || /\.html?$/i.test(path);

/** `open` goes to onContextMenuCapture, before the menus of messages; `menu` anywhere beside it. */
export function useFileMenu(files: Files, onReply?: (quote: string, file: string) => void): { open: (event: Happening<MouseEvent>) => void; menu: Child } {
	const [on, setOn] = useState<{ at: Place; name: string; path: string | null } | null>(null);
	const open = (event: Happening<MouseEvent>) => {
		const target = event.target as Element;
		// The menu key is pressed on the row, not on the name in it.
		const name = (target.closest("[data-file]") ?? target.closest("button")?.querySelector("[data-file]"))?.getAttribute("data-file");
		if (!name) return;
		event.preventDefault();
		event.stopPropagation();
		const at = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : target;
		void files.whole(name).then((path) => setOn({ at, name, path }));
	};
	if (!on) return { open, menu: null };
	const { at, name, path } = on;
	const [bare, line] = partsOfName(name);
	return {
		open,
		menu: (
			<Menu
				at={at} label={`The file ${nameOf(bare)}`} onClose={() => setOn(null)}
				items={[
					{ label: "Open", detail: path === null ? "It isn't there now" : undefined, disabled: path === null, onPick: () => openFile(`${path}${line}`) },
					path !== null && onReply && isSeenOrHeard(path) && { label: "Reply", onPick: () => onReply(path, path) },
					path !== null && { label: showIn(path), onPick: () => void run(arbor.shell.showFile(path)) },
					"-",
					{ label: "Copy the path", onPick: () => void run(copyPlain(path ?? bare)) },
					{ label: "Copy the name", onPick: () => void run(copyPlain(nameOf(bare))) },
				]}
			/>
		),
	};
}
