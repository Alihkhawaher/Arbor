/** Arbor's browser: the page a session works on, or one's own, as a picture that takes the mouse and the keys. */

import type { BrowserInput, BrowserPage } from "../../api";
import { ArrowLeft, ArrowRight, ExternalLink, Globe, Plus, RefreshCw, Shield, ShieldOff, Volume2, VolumeX, X } from "../../view/icons";
import { Button, IconButton } from "../parts/button";
import { Choice } from "../parts/choice";
import { Field } from "../parts/field";
import { Float } from "../parts/float";
import { formOf, keepForm } from "../kept";
import { Empty } from "../parts/mark";
import { arbor, begun, go, run, say, Store, useAsked } from "../program";
import { seen } from "../say";
import { pageOf, SessionLink } from "../session/items";
import { type Happening, useEffect, useRef, useState } from "../view";

const ASIDE = "browser beside";
/** The session whose chat has the browser beside it, in a browser. VS Code has a tab for that. */
const aside = new Store<string | null>(null);
const setAside = (session: string | null) => (aside.set(session), keepForm(ASIDE, session));
/** A second press takes it away again, where it is a part of this page. */
export const openBeside = (session: string): void => (begun.where === "browser" ? setAside(aside.value === session ? null : session) : go({ page: "browser", id: null, session }));

export function Aside({ session }: { session: string | null }) {
	const open = aside.use();
	const [id, setId] = useState<string | null>(null);
	useEffect(() => aside.set(formOf<string>(ASIDE) ?? null), []);
	useEffect(() => setId(null), [session]);
	return session !== null && open === session && <BrowserScreen id={id} session={session} onShow={setId} onClose={() => setAside(null)} />;
}

/** `session`: beside its chat, so without an `id` it shows the page of that one, and what is opened here is its. `onShow`: it isn't the place that is shown, but a part of it. */
export function BrowserScreen({ id, session, onShow, onClose }: { id: string | null; session?: string; onShow?: (id: string | null) => void; onClose?: () => void }) {
	const [pages] = useAsked(() => arbor.browser.pages(), [], "browser");
	const [typed, setTyped] = useState<string | null>(null);
	const address = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
	/** What comes once this is there may be the agent's: it has the keyboard only when that is here already, and not in the chat. */
	const later = useRef(false);
	useEffect(() => void (later.current = Boolean(pages)));
	const takes = () => !later.current || (document.hasFocus() && document.activeElement!.matches("body, .browser-head *, .stage *"));
	if (!pages) return <div className="screen" />;
	const page = pages.find((each) => each.id === id) ?? (id !== null ? undefined : session ? pageOf(pages, session) : pages[0]);
	const show = (to: string | null) => (setTyped(null), onShow ? onShow(to) : go({ page: "browser", id: to, ...(session && { session }) }, true));
	const act = (to: Parameters<typeof arbor.browser.go>[1]) => page && void run(arbor.browser.go(page.id, to));
	const enter = () => {
		const url = typed?.trim();
		if (!url) return;
		if (page) act({ url });
		else void run(arbor.browser.open(url, session).then((opened) => show(opened.id)));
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
				{page?.sound !== undefined && <IconButton icon={page.sound ? <Volume2 size={16} /> : <VolumeX size={16} />} label="Sound of this page" pressed={page.sound} onPress={() => void run(arbor.browser.sound(page.id, !page.sound))} />}
				{page?.ads && <LeftOut key={page.id} id={page.id} ads={page.ads} />}
				{page && <IconButton icon={<ExternalLink size={16} />} label="Open in your own browser" onPress={() => void run(arbor.shell.openLink(page.url))} />}
				{pages.length > 1 && <Choice label="Page" none="Pages" value={page?.id} onChange={show} options={pages.map((each) => ({ value: each.id, label: `${each.incognito ? "Incognito: " : ""}${each.title || each.url}` }))} />}
				{page && !session && <IconButton icon={<Plus size={16} />} label="Another page" onPress={() => show("")} />}
				{page && <IconButton icon={<X size={16} />} label="Close this page" onPress={() => void run(arbor.browser.close(page.id).then(() => show(null)))} />}
				{onClose && <Button kind="plain" onPress={onClose}>Done</Button>}
			</div>
			{page?.session && <div className="browser-by quiet">{page.incognito && <strong>Incognito. </strong>}<Hand page={page} /></div>}
			{page?.offer && <Offer key={`${page.id} ${page.offer.site} ${page.offer.user}`} id={page.id} offer={page.offer} />}
			{page ? (
				<Stage key={page.id} page={page} takes={takes()} onAddress={() => (address.current?.focus(), address.current?.select())} />
			) : (
				<Empty icon={<Globe size={24} />} title={id ? "This page is closed" : "No page is open"}>{session ? "Type an address above. The agent of this chat sees the page, too." : "Type an address above, or let a session open one."}</Empty>
			)}
		</div>
	);
}

/** Whose page it is, and who is at work on it. Nobody has to take it over: the user's first click or key counts. */
function Hand({ page: { session, hand } }: { page: BrowserPage }) {
	const who = <SessionLink id={session!} />;
	if (hand === "user") return <>You are at work here. {who} waits until you are done.</>;
	return hand ? <>{who} is at work here. Click or type whenever you like.</> : <>Used by {who}. What you do here, it sees.</>;
}

/** What this page went without, and the way to have it all the same. */
function LeftOut({ id, ads: { count, by, shown } }: { id: string; ads: NonNullable<BrowserPage["ads"]> }) {
	const [at, setAt] = useState<Element | null>(null);
	const box = useRef<HTMLDivElement | null>(null);
	useEffect(() => void (at && box.current?.querySelector<HTMLElement>(".button")?.focus()), [at]);
	const label = shown ? "Ads are let in for this site" : `What was left out: ${count.toLocaleString("en")}`;
	const change = () => (setAt(null), void run(arbor.browser.showAds(id, !shown)));
	return (
		<span className="bell quiet-count">
			<IconButton icon={shown ? <ShieldOff size={16} /> : <Shield size={16} />} label={label} open={at !== null} onPress={(event) => setAt(at ? null : (event.currentTarget as Element))} />
			{!shown && count > 0 && <i aria-hidden="true">{count > 99 ? "99+" : count}</i>}
			{at && (
				<Float at={at} end className="left-out" onClose={() => setAt(null)} role="dialog" aria-label={label}>
					<div ref={box}>
						<b>{shown ? "Ads are let in for this site" : count ? "Left out of this page" : "Nothing was left out of this page"}</b>
						{!shown && by.map((one) => <div key={one.name} className="numbered"><bdi className="cut">{seen(one.name)}</bdi><span className="number">{one.count.toLocaleString("en")}</span></div>)}
						<Button onPress={change}>{shown ? "Leave out again" : "Let in for this site"}</Button>
					</div>
				</Float>
			)}
		</span>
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
function Stage({ page: { id, title }, takes, onAddress }: { page: BrowserPage; takes: boolean; onAddress: () => void }) {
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
				aria-label={`${title || "The page"}. Ctrl L goes to the address`} spellCheck={false} autoFocus={takes}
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
