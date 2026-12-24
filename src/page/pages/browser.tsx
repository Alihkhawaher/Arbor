/** Arbor's browser: the page a session works on, or one's own, as a picture that takes the mouse and the keys. */

import type { BrowserInput, BrowserPage } from "../../api";
import { ArrowLeft, ArrowRight, ExternalLink, Globe, Plus, RefreshCw, X } from "../../view/icons";
import { Button, IconButton } from "../parts/button";
import { Choice } from "../parts/choice";
import { Field } from "../parts/field";
import { Empty } from "../parts/mark";
import { arbor, go, run, say, useAsked } from "../program";
import { seen } from "../say";
import { SessionLink } from "../session/items";
import { type Happening, useEffect, useRef, useState } from "../view";

export function BrowserScreen({ id }: { id: string | null }) {
	const [pages] = useAsked(() => arbor.browser.pages(), [], "browser");
	const [typed, setTyped] = useState<string | null>(null);
	const address = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
	if (!pages) return <div className="screen" />;
	const page = pages.find((each) => each.id === id) ?? (id === null ? pages[0] : undefined);
	const show = (to: string | null) => (setTyped(null), go({ page: "browser", id: to }, true));
	const act = (to: Parameters<typeof arbor.browser.go>[1]) => page && void run(arbor.browser.go(page.id, to));
	const enter = () => {
		const url = typed?.trim();
		if (!url) return;
		if (page) act({ url });
		else void run(arbor.browser.open(url).then((opened) => show(opened.id)));
		setTyped(null);
		address.current?.blur();
	};
	return (
		<div className="screen narrow-aware">
			<div className="browser-head">
				<IconButton icon={<ArrowLeft size={16} />} label="Back" disabled={!page?.back} onPress={() => act("back")} />
				<IconButton icon={<ArrowRight size={16} />} label="Forward" disabled={!page?.forward} onPress={() => act("forward")} />
				{page?.loading ? <IconButton icon={<X size={16} />} label="Stop" onPress={() => act("stop")} /> : <IconButton icon={<RefreshCw size={16} />} label="Load again" disabled={!page} onPress={() => act("reload")} />}
				<Field value={typed ?? page?.url ?? ""} onChange={setTyped} onEnter={enter} label="Address" placeholder="Type an address" mono hold={address} autoFocus={!page} />
				{page && <IconButton icon={<ExternalLink size={16} />} label="Open in your own browser" onPress={() => void run(arbor.shell.openLink(page.url))} />}
				{pages.length > 1 && <Choice label="Page" none="Pages" value={page?.id} onChange={show} options={pages.map((each) => ({ value: each.id, label: `${each.incognito ? "Incognito: " : ""}${each.title || each.url}` }))} />}
				{page && <IconButton icon={<Plus size={16} />} label="Another page" onPress={() => show("")} />}
				{page && <IconButton icon={<X size={16} />} label="Close this page" onPress={() => void run(arbor.browser.close(page.id).then(() => show(null)))} />}
			</div>
			{page?.session && <div className="browser-by quiet">{page.incognito && <strong>Incognito. </strong>}Used by <SessionLink id={page.session} />. What you do here, it sees.</div>}
			{page?.offer && <Offer key={`${page.id} ${page.offer.site} ${page.offer.user}`} id={page.id} offer={page.offer} />}
			{page ? (
				<Stage key={page.id} page={page} onAddress={() => (address.current?.focus(), address.current?.select())} />
			) : (
				<Empty icon={<Globe size={24} />} title={id ? "This page is closed" : "No page is open"}>Type an address above, or let a session open one.</Empty>
			)}
		</div>
	);
}

const NEVER = "browser.neverKept";

/** A sign-in that was typed here, for the vault. It takes no keyboard: who types on in the page isn't stopped. No model hears of it. */
function Offer({ id, offer: { site, user, changed } }: { id: string; offer: NonNullable<BrowserPage["offer"]> }) {
	const [sent, setSent] = useState(false);
	const answer = async (work: () => Promise<void>) => {
		if (sent) return;
		setSent(true);
		if (!(await run(work()))) setSent(false);
	};
	const never = async () => {
		const was = (await arbor.backend.settings()).values[NEVER];
		const sites = Array.isArray(was) ? was : [];
		if (!sites.includes(site)) await arbor.backend.set(NEVER, [...sites, site], was);
		await arbor.browser.offered(id, false);
	};
	const where = <bdi className="mono">{site.replace(/^https:\/\//, "")}</bdi>;
	const who = user && <bdi className="mono">{seen(user)}</bdi>;
	return (
		<div className="offer" role="status">
			<span>{changed ? <>Another password {who && <>for {who} </>}on {where}. Update it in your vault?</> : <>Keep your sign-in {who && <>{who} </>}for {where} in your vault?</>}</span>
			<div className="buttons">
				<Button kind="go" disabled={sent} onPress={() => void answer(() => arbor.browser.offered(id, true))}>{changed ? "Update" : "Keep"}</Button>
				<Button disabled={sent} onPress={() => void answer(() => arbor.browser.offered(id, false))}>Not now</Button>
				{!changed && <Button kind="plain" disabled={sent} onPress={() => void answer(never)}>Never for this site</Button>}
			</div>
		</div>
	);
}

type Picture = { width: number; height: number; jpeg: string };
const held = (event: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) =>
	Number(event.altKey) + 2 * Number(event.ctrlKey) + 4 * Number(event.metaKey) + 8 * Number(event.shiftKey);

/** The picture, and over it an unseen field: only a field is given pasted text, and what is written by several keys. */
function Stage({ page: { id, title }, onAddress }: { page: BrowserPage; onAddress: () => void }) {
	const [picture, setPicture] = useState<Picture | null>(null);
	const stage = useRef<HTMLDivElement | null>(null);
	const busy = useRef(false);

	useEffect(() => {
		let gone = false;
		let version = 0;
		let asks = false;
		let late = false;
		const ask = async (): Promise<void> => {
			if (asks) return void (late = true);
			asks = true;
			try {
				do {
					late = false;
					const next = await arbor.browser.frame(id, version);
					if (gone) return;
					if (next) version = next.version, setPicture(next);
				} while (late);
			} catch (error) {
				gone || say(error);
			} finally {
				asks = false;
			}
		};
		const measure = () => {
			const { clientWidth, clientHeight } = stage.current as HTMLDivElement;
			if (clientWidth && clientHeight) arbor.browser.size(id, clientWidth, clientHeight, devicePixelRatio).catch(() => {});
		};
		const leave = arbor.listen((event) => event.type === "frame" && event.page === id && void ask());
		const watch = new ResizeObserver(measure);
		watch.observe(stage.current as HTMLDivElement);
		void ask();
		return () => (void (gone = true), leave(), watch.disconnect());
	}, [id]);

	// What the page can't be told now, because it is closing or hangs, is not worth a word for each move.
	const tell = (input: BrowserInput) => arbor.browser.input(id, input).catch(() => {});
	const at = (event: Happening<MouseEvent>) => {
		const box = event.currentTarget.getBoundingClientRect();
		const scale = picture ? picture.width / box.width : 1;
		return { x: Math.round((event.clientX - box.left) * scale), y: Math.round((event.clientY - box.top) * scale) };
	};
	const mouse = (what: "down" | "up") => (event: Happening<MouseEvent>) => {
		if (what === "down") event.preventDefault(), event.currentTarget instanceof HTMLElement && event.currentTarget.focus();
		void tell({ type: "mouse", what, ...at(event), button: event.button, clicks: Math.max(1, event.detail), keys: held(event) });
	};
	const move = async (event: Happening<MouseEvent>) => {
		if (busy.current) return;
		busy.current = true;
		await tell({ type: "mouse", what: "move", ...at(event), button: event.buttons & 1 ? 0 : event.buttons & 2 ? 2 : event.buttons & 4 ? 1 : -1, clicks: 0, keys: held(event) });
		busy.current = false;
	};
	const key = (what: "down" | "up") => (event: Happening<KeyboardEvent>) => {
		// A letter that several keys write comes at its end, as text.
		if (event.nativeEvent.isComposing || event.key === "Process" || event.key === "Dead") return;
		const command = event.ctrlKey || event.metaKey;
		if (command && event.key.toLowerCase() === "v") return;
		event.preventDefault();
		if (command && event.key.toLowerCase() === "l") return void (what === "down" && onAddress());
		if (event.key === "F5" || (command && event.key.toLowerCase() === "r")) return void (what === "down" && !event.repeat && run(arbor.browser.go(id, "reload")));
		void tell({ type: "key", what, key: event.key, code: event.code, keys: held(event) });
	};
	const text = (words: string) => words && void tell({ type: "text", text: words });
	return (
		<div className="stage" ref={stage}>
			{picture && <img src={`data:image/jpeg;base64,${picture.jpeg}`} alt="" />}
			<textarea
				aria-label={`${title || "The page"}. Ctrl L goes to the address`} spellCheck={false} autoFocus
				onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
				onMouseDown={mouse("down")} onMouseUp={mouse("up")} onMouseMove={(event) => void move(event)} onContextMenu={(event) => event.preventDefault()}
				onWheel={(event) => void tell({ type: "wheel", ...at(event), dx: event.deltaX, dy: event.deltaY })}
				onKeyDown={key("down")} onKeyUp={key("up")}
				onPaste={(event) => (event.preventDefault(), text(event.clipboardData?.getData("text/plain") ?? ""))}
				onCompositionEnd={(event: Happening<CompositionEvent>) => (text(event.data), (event.target.value = ""))}
				onInput={(event) => (event.nativeEvent as InputEvent).isComposing || (event.target.value = "")}
			/>
		</div>
	);
}
