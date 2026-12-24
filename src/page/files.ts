/** The files a message names: which of them are there, and where the page can load them from. */

import { arbor, run, Store } from "./program";
import type { Leads } from "./text/text";

const KINDS: [kind: "picture" | "sound" | "video", ends: RegExp][] = [
	["picture", /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i],
	["sound", /\.(mp3|wav|ogg|m4a|flac|opus)$/i],
	["video", /\.(mp4|webm|mov|m4v)$/i],
];
export const kindOf = (path: string) => KINDS.find(([, ends]) => ends.test(path))?.[0];

/** On another computer, by any of Windows' ways to write it: only to look for it would sign the user in there. So only a press leads to it. */
const isFar = (path: string) => /^\s*([\\/]{2}|[\\/]\?\?[\\/])/.test(path);

const urls = new Map<string, Promise<string | null>>();
export function urlOf(path: string): Promise<string | null> {
	if (isFar(path)) return Promise.resolve(null);
	const url = urls.get(path) ?? arbor.shell.fileUrl(path).catch(() => null);
	urls.set(path, url);
	return url;
}

/** "src/a.ts:12-20": the name, and the lines with their colon. */
export const partsOfName = (name: string): [bare: string, lines: string] => {
	const bare = name.replace(/:\d+(?:[-:]\d+)?$/, "");
	return [bare, name.slice(bare.length)];
};

export const openFile = (name: string): void => {
	const [, path, line] = /^(.*?)(?::(\d+)(?:[-:]\d+)?)?$/.exec(name) as unknown as [string, string, string | undefined];
	void run(arbor.shell.openFile(path, line ? Number(line) : null));
};

/** Asked for what a text names, it says at once what it knows, and looks up the rest, many names in one question. */
export class Files {
	/** The whole path; null: there is no such file. A picture has its address. */
	private readonly known = new Map<string, string | null>();
	private readonly asked = new Set<string>();
	private timer: ReturnType<typeof setTimeout> | undefined;
	readonly leads: Store<Leads>;

	constructor(private readonly folder: string) {
		this.leads = new Store(this.made());
	}

	/** A new object each time: what is drawn with the old one is drawn again. */
	private made(): Leads {
		return {
			open: (address) => void run(arbor.shell.openLink(address)),
			file: (name) => {
				const [bare, lines] = partsOfName(name);
				const path = this.look(bare);
				return path ? () => openFile(path + lines) : undefined;
			},
			picture: (from) => (from.startsWith("data:image/") ? from : /^\w{2,}:/.test(from) ? undefined : (this.look(`picture ${from}`) ?? undefined)),
		};
	}

	private look(name: string): string | null {
		if (isFar(name.replace(/^picture /, ""))) return null;
		const path = this.known.get(name);
		// A long piece of code is no name.
		if (path === undefined && name.length < 500 && !this.asked.has(name)) {
			this.asked.add(name);
			this.timer ??= setTimeout(() => void this.ask(), 150);
		}
		return path ?? null;
	}

	/** For a menu: the whole path as it is now; null when it isn't there. One on another computer isn't looked for. */
	async whole(name: string): Promise<string | null> {
		const [bare] = partsOfName(name);
		return isFar(bare) ? bare : ((await arbor.workspace.exist(this.folder, [bare]).catch(() => []))[0] ?? null);
	}

	/** What was not there before may be there now. */
	again(): void {
		const gone = [...this.known].filter(([, path]) => path === null);
		for (const [name] of gone) this.known.delete(name), this.asked.delete(name);
		if (gone.length) this.leads.set(this.made());
	}

	private async ask(): Promise<void> {
		const names = [...this.asked].filter((name) => !this.known.has(name));
		const paths = await arbor.workspace.exist(this.folder, names.map((name) => name.replace(/^picture /, ""))).catch(() => []);
		for (const [index, name] of names.entries()) {
			const path = paths[index] ?? null;
			this.known.set(name, path && name.startsWith("picture ") ? await urlOf(path) : path);
		}
		this.timer = undefined;
		if (names.some((name) => this.known.get(name))) this.leads.set(this.made());
		if ([...this.asked].some((name) => !this.known.has(name))) this.timer = setTimeout(() => void this.ask(), 150);
	}
}
