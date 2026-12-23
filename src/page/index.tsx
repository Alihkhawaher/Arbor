/** The page, the same in VS Code and in a browser. Whoever loads it calls `show` with the program behind it. */

import type { Place, Program } from "../api";
import { X } from "../view/icons";
import { watchLook } from "./look";
import { Button, IconButton } from "./parts/button";
import { Empty } from "./parts/mark";
import { Tips } from "./parts/tip";
import { SettingsScreen } from "./pages/settings";
import { NewSessionScreen } from "./pages/start";
import { begin, begun, notice, place } from "./program";
import { SessionScreen } from "./session/session";
import { type Child, createRoot, Guard } from "./view";

/** The screen of a place. */
function Screen({ at }: { at: Place }): Child {
	switch (at.page) {
		case "chat":
			return at.session ? <SessionScreen key={at.session} id={at.session} /> : <NewSessionScreen under={at.under ?? {}} />;
		case "settings":
			return <SettingsScreen at={at.at} />;
		default:
			return null;
	}
}

/** What failed, or can be undone. It stays until it is read: only the next one takes its place. */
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

const Broken = ({ error }: { error: unknown }) => (
	<Empty title="This page has a fault">
		<span>{error instanceof Error ? error.message : String(error)}</span>
		<Button onPress={() => location.reload()}>Load it again</Button>
	</Empty>
);

function Page() {
	const at = place.use();
	// The settings keep what is searched and typed while one goes from page to page.
	const { page } = at;
	return (
		<main className={`arbor ${begun.where}`}>
			<Guard key={page === "settings" ? page : JSON.stringify(at)} instead={(error: unknown) => <Broken error={error} />}><Screen at={at} /></Guard>
			<Notice />
			<Tips />
		</main>
	);
}

export function show(program: Program, into: Element): () => void {
	const root = createRoot(into);
	const unwatch = watchLook();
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
		root.unmount();
	};
}
