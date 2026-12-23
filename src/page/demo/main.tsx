import { createRoot } from "../../view";
import { watchLook } from "../look";
import { Tips } from "../parts/tip";
import type { Child } from "../view";
import { Chat, Growing, NewChat } from "./chat";
import * as made from "./made-up";
import { Chats, FirstStart, Settings, Wall } from "./screens";
import { putOn, THEMES } from "./themes";

/** demo.html#<screen>,<theme>,<editor or side> */
const SCREENS: Record<string, () => Child> = {
	chat: () => <Chat entries={made.APPROVAL} box={{ state: "waits", fill: 0.33 }} />,
	busy: () => <Chat entries={made.BUSY} box={{ state: "working", fill: 0.33, text: "Also check the plain text version" }} />,
	question: () => <Chat entries={made.QUESTION} box={{ state: "waits", fill: 0.12, placeholder: "Or type your own answer" }} />,
	answer: () => <Chat entries={made.FINISHED} box={{ fill: 0.36 }} />,
	arabic: () => <Chat entries={made.ARABIC} box={{ fill: 0.08, text: "ثم أرسل لي المعاينة" }} />,
	new: () => <NewChat />,
	first: () => <FirstStart />,
	settings: () => <Settings />,
	chats: () => <Chats />,
	parts: () => <Wall />,
	long: () => <Growing rows={Number(new URLSearchParams(location.search).get("rows") ?? 10_000)} pieces={300} />,
};
const [screen, theme = "dark", place = "editor"] = location.hash.slice(1).split(",");
putOn(theme, place);
watchLook();
Object.assign(globalThis, { themes: Object.keys(THEMES) });
createRoot(document.getElementById("root") as HTMLElement).render(
	<>
		{(SCREENS[screen] ?? SCREENS.chat)()}
		<Tips />
	</>,
);
