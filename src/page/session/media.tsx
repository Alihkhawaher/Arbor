/** Pictures, sound and video of the disk, in a row and beside a message. */

import { nameOf } from "../say";
import type { Show } from "../../api";
import { IconButton } from "../parts/button";
import { Path } from "../parts/turn";
import { File as FileIcon, Pause, Play, Reply, X } from "../../view/icons";
import { type Child, names, useEffect, useRef, useState } from "../view";
import { kindOf, openFile, urlOf } from "../files";
import { arbor, go, run } from "../program";

/** The address of a file; undefined until it is known, null when it can't be shown. */
export function useUrl(path: string): string | null | undefined {
	const [url, setUrl] = useState<string | null | undefined>(undefined);
	useEffect(() => {
		let gone = false;
		if (kindOf(path)) void urlOf(path).then((found) => gone || setUrl(found));
		else setUrl(null);
		return () => void (gone = true);
	}, [path]);
	return url;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

function Sound({ from, name }: { from: string; name: string }) {
	const sound = useRef<HTMLAudioElement | null>(null);
	const [at, setAt] = useState({ now: 0, all: 0, on: false });
	const read = () => {
		const { currentTime: now = 0, duration = 0, paused = true } = sound.current ?? {};
		setAt({ now, all: Number.isFinite(duration) ? duration : 0, on: !paused });
	};
	return (
		<div className="sound">
			<audio ref={sound} src={from} preload="metadata" onLoadedMetadata={read} onTimeUpdate={read} onPlay={read} onPause={read} onEnded={read} />
			<IconButton
				icon={at.on ? <Pause size={16} /> : <Play size={16} />}
				label={at.on ? "Pause" : "Play"}
				onPress={() => (at.on ? sound.current?.pause() : void sound.current?.play().catch(() => {}))}
			/>
			<input
				type="range" className="slide" aria-label={`Where in ${name}`} min={0} max={at.all || 1} step={0.1} value={at.now}
				style={{ "--share": `${(100 * at.now) / (at.all || 1)}%` }}
				onChange={(event) => sound.current && (sound.current.currentTime = Number(event.target.value))}
			/>
			<span className="number">{clock(at.now)} of {clock(at.all)}</span>
		</div>
	);
}

/** One file of a row, to answer to: `quote` says which. `show`: the agent showed it. */
export function Media({ path, show, onReply }: { path: string; show?: Show; onReply?: (quote: string, file: string) => void }): Child {
	return (
		<div className="medium">
			<Seen path={path} show={show} />
			{onReply && <IconButton icon={<Reply size={16} />} label={`Reply to ${show?.caption || nameOf(path)}`} onPress={() => onReply(show?.url ?? path, path)} />}
		</div>
	);
}

const openPage = (url: string) => void run(arbor.browser.open(url).then(({ id }) => go({ page: "browser", id })));

/** What can be seen or heard is, any other is its name, which opens. The picture of a page opens the page itself. */
function Seen({ path, show }: { path: string; show?: Show }): Child {
	const url = useUrl(path);
	const kind = kindOf(path);
	const name = show?.caption || nameOf(path);
	const page = show?.url;
	if (url && kind === "picture") {
		return (
			<button type="button" className="picture" data-tip={page ? `Open the page: ${page}` : `Open ${name}`} onClick={() => (page ? openPage(page) : openFile(path))}>
				<img src={url} alt={name} />
			</button>
		);
	}
	if (page) return <button type="button" className="link" onClick={() => openPage(page)}><bdi>{page}</bdi></button>;
	if (url && kind === "video") return <video src={url} controls preload="metadata" aria-label={name} />;
	if (url && kind === "sound") return <Sound from={url} name={name} />;
	return (
		<button type="button" className="link" data-file={path} onClick={() => openFile(path)}>
			<Path>{path}</Path>
		</button>
	);
}

interface Goes {
	/** For one that isn't sent yet. */
	onRemove?: (path: string) => void;
	/** What a press on a picture does; without it, it opens as any file does. */
	onSee?: (path: string) => void;
}
/** Files that go with a message: a picture as such, any other by its name. */
export function Attached({ files, ...goes }: { files: string[] } & Goes) {
	return files.length ? (
		<div className="attached">
			{files.map((path) => <One key={path} path={path} {...goes} />)}
		</div>
	) : null;
}
function One({ path, onRemove, onSee = openFile }: { path: string } & Goes) {
	const url = useUrl(path);
	const isSeen = Boolean(url) && kindOf(path) === "picture";
	return (
		<span className={names("file-chip", isSeen && "seen")} data-file={path}>
			<button type="button" data-tip={path} onClick={() => (isSeen ? onSee : openFile)(path)}>
				{isSeen ? <img src={url as string} alt={nameOf(path)} /> : <><FileIcon size={16} /><bdi className="cut">{nameOf(path)}</bdi></>}
			</button>
			{onRemove && <IconButton icon={<X size={14} />} label={`Take out ${nameOf(path)}`} onPress={() => onRemove(path)} />}
		</span>
	);
}
