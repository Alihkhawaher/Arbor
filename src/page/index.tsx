/** The page, the same in VS Code and in a browser. Whoever loads it calls `show` with the program behind it. */

import type { Place, Program } from "../api";
import { FolderOpen, X } from "../view/icons";
import { watchLook } from "./look";
import { Button, IconButton } from "./parts/button";
import { Empty } from "./parts/mark";
import { Tips } from "./parts/tip";
import { Aside, BrowserScreen } from "./pages/browser";
import { ConnectorsScreen } from "./pages/connectors";
import { FilesScreen } from "./pages/files";
import { GuideScreen } from "./pages/guide";
import { HistoryScreen } from "./pages/history";
import { MemoryScreen } from "./pages/memory";
import { NewsScreen } from "./pages/news";
import { Bell, NoticesScreen, useLooked } from "./pages/notices";
import { PrivacyScreen } from "./pages/privacy";
import { SchedulesScreen } from "./pages/schedules";
import { Sessions } from "./pages/sessions";
import { SettingsScreen } from "./pages/settings";
import { NewSessionScreen } from "./pages/start";
import { AllStats, SessionStats } from "./pages/stats";
import { VaultScreen } from "./pages/vault";
import { begin, begun, go, news, notice, place } from "./program";
import { SessionScreen } from "./session/session";
import { type Child, createRoot, Guard, useEffect } from "./view";

/** The screen of a place. */
function Screen({ at }: { at: Place }): Child {
	switch (at.page) {
		case "chat":
			return at.session ? <SessionScreen key={at.session} id={at.session} item={at.item} /> : <NewSessionScreen key={JSON.stringify(at.under)} under={at.under ?? {}} />;
		case "settings":
			return <SettingsScreen at={at.at} />;
		case "stats":
			return at.session ? <SessionStats id={at.session} /> : <AllStats />;
		case "browser":
			return <BrowserScreen id={at.id} session={at.session} />;
		case "sessions":
			return <div className="screen"><Sessions /></div>;
		case "memory":
			return <MemoryScreen />;
		case "vault":
			return <VaultScreen />;
		case "connectors":
			return <ConnectorsScreen />;
		case "files":
			return <FilesScreen folder={at.folder} />;
		case "history":
			return <HistoryScreen session={at.session} />;
		case "privacy":
			return <PrivacyScreen key={at.folder} folder={at.folder} />;
		case "schedules":
			return <SchedulesScreen />;
		case "notices":
			return <NoticesScreen />;
		case "news":
			return <NewsScreen />;
		case "guide":
			return <GuideScreen />;
	}
}

/** What failed. It stays until it is read: only the next one takes its place. */
function Notice() {
	const said = notice.use();
	return said && (
		<div className={said.bad ? "notice bad" : "notice"} role={said.bad ? "alert" : "status"}>
			<span dir="auto">{said.text}</span>
			{said.act && <Button onPress={said.act.run}>{said.act.label}</Button>}
			<IconButton icon={<X size={16} />} label="Close" onPress={() => notice.set(null)} />
		</div>
	);
}

/** It takes no keyboard, neither when it comes nor by the click that takes it away. */
function News() {
	const said = news.use();
	useEffect(() => {
		const timer = said && setTimeout(() => news.set(null), 8_000);
		return () => void (timer && clearTimeout(timer));
	}, [said]);
	return said && (
		<div className="notice news" role="status" onMouseDown={(event) => event.preventDefault()} onClick={() => news.set(null)}>
			<span dir="auto">{said.text}</span>
			<Button onPress={() => go(said.to)}>Show</Button>
		</div>
	);
}

const Broken = ({ error }: { error: unknown }) => (
	<Empty title="This page has a fault">
		<span>{error instanceof Error ? error.message : String(error)}</span>
		<Button onPress={() => location.reload()}>Load it again</Button>
	</Empty>
);

function Page() {
	const at = place.use();
	// The settings, and the files, keep what is searched and typed while one goes from page to page.
	const { page } = at;
	useLooked(at.page === "chat" ? at.session : null);
	const beside = begun.where === "browser" && page !== "sessions";
	return (
		<main className={`arbor ${begun.where}`}>
			{beside && <Sessions />}
			{beside && <div className="way-back"><Button icon={<FolderOpen size={16} />} kind="plain" onPress={() => go({ page: "sessions" })}>Sessions</Button><Bell /></div>}
			<Guard key={page === "settings" || page === "browser" || page === "files" ? page : JSON.stringify(at)} instead={(error: unknown) => <Broken error={error} />}><Screen at={at} /></Guard>
			{begun.where === "browser" && <Guard key="aside" instead={(error: unknown) => <Broken error={error} />}><Aside session={at.page === "chat" ? at.session : null} /></Guard>}
			<Notice />
			{page !== "sessions" && <News />}
			<Tips />
		</main>
	);
}

/** A file or a link that is dropped where nothing takes it would open in place of the page. Words go into a field as always. */
function stay(event: DragEvent): void {
	const field = (event.target as Element).matches?.("input, textarea");
	if (!field || event.dataTransfer?.types.includes("Files")) event.preventDefault();
}

export function show(program: Program, into: Element): () => void {
	const root = createRoot(into);
	const unwatch = watchLook();
	for (const what of ["dragover", "drop"] as const) addEventListener(what, stay);
	let leave = () => {};
	let gone = false;
	begin(program).then(
		(end) => {
			if (gone) return end();
			leave = end;
			root.render(<Page />);
		},
		(error) => gone || root.render(<Broken error={error} />),
	);
	return () => {
		gone = true;
		leave();
		unwatch();
		for (const what of ["dragover", "drop"] as const) removeEventListener(what, stay);
		root.unmount();
	};
}
