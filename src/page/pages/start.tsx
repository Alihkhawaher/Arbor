/** Before there is a session: the model to connect, once, and then where to begin. */

import { type Asking, type Message, type Mode, type ModelRef, type NewSession, OWN, type Place, type Project, type SearchLevel, type SessionChange, type SessionInfo, type Setting, type SettingValue, type Thinking } from "../../api";
import { Check, Eye, Folder, FolderOpen, FolderPlus } from "../../view/icons";
import { draftOf, keepDraft } from "../kept";
import { goneOf, nameOfRef, refOf, useModelOptions, useOffered } from "../models";
import { Button, IconButton } from "../parts/button";
import { Choice } from "../parts/choice";
import { Segments } from "../parts/field";
import { Mark } from "../parts/mark";
import { Group, List, Row } from "../parts/row";
import { Path, Step } from "../parts/turn";
import { arbor, begun, go, place, run, say, sessions, useAsked, useSession } from "../program";
import { ago, many, nameOf } from "../say";
import { MessageBox } from "../session/box";
import { stateOf } from "../session/items";
import { type Child, useMemo, useState } from "../view";
import { type Card, Cards, cardsFor, withWords } from "./cards";
import { ProviderForm } from "./providers";

const Count = ({ count, state }: { count: number; state?: "done" | "now" }) => (
	<span className={`count ${state ?? ""}`}>{state === "done" ? <Check size={14} strokeWidth={3} /> : count}</span>
);

/** Goes to a session that was made here, unless the user went somewhere else meanwhile. */
const goFrom = (from: Place, id: string) => place.value === from && go({ page: "chat", session: id }, true);

let begins = false;
/** Begins a task that came with Arbor, or shows a finished one. Pressed twice it is still one session. */
async function beginTask(task: string, look: boolean): Promise<void> {
	if (begins) return;
	begins = true;
	const from = place.value;
	await run(arbor.backend.useTemplate(task, look).then(({ id }) => goFrom(from, id)));
	begins = false;
}

/** What the folder for new sessions is called while none is set. */
export const USUAL_FOLDER = "Arbor, in your own folder";
const LEVELS: { value: SearchLevel; label: string; tip: string }[] = [
	{ value: "off", label: "Off", tip: "No search in the web" }, { value: "basic", label: "Basic", tip: "Searches the web" }, { value: "full", label: "Full", tip: "Searches the web and reads the pages it finds" },
];

/** A session can begin as soon as there is a server and one of its models. The rest is chosen already, to be changed here or later. */
function FirstStart({ settings: { table, values }, model, onModel }: { settings: { table: Setting[]; values: Record<string, SettingValue> }; model: string; onModel: (name: string) => void }) {
	const has = (key: string) => table.some((each) => each.key === key);
	const set = (key: string, value: SettingValue) => void run(arbor.backend.set(key, value));
	const folder = String(values[OWN.folder] ?? "");
	const [known] = useAsked(() => arbor.backend.knownProviders(true));
	const offered = useOffered();
	const { options, groups } = useModelOptions(model);
	const [other, setOther] = useState(false);
	const there = (offered?.length ?? 0) > 0 && !other;
	const [templates = []] = useAsked(() => arbor.backend.templates());
	const recorded = templates.find((each) => each.recorded);
	const done = there && options.length > 0;
	return (
		<div className="start">
			<h1>Connect your model</h1>
			<p className="quiet">A server of your own (llama.cpp, LM Studio, Ollama, any address), or a provider with a key or a subscription. <Button kind="plain" onPress={() => go({ page: "guide" })}>Read the guide</Button></p>
			<Step first>
				<Count count={1} state={done ? "done" : "now"} />
				<h2>Server</h2>
				{done ? (
					<div className="buttons">
						<span className="quiet">{many(options.length, "model")} from {offered?.map(({ provider }) => provider.name).join(", ")}</span>
						<Button kind="plain" onPress={() => setOther(true)}>Another one</Button>
					</div>
				) : (
					known && <ProviderForm known={known} begin="custom" first onSaved={() => setOther(false)} />
				)}
			</Step>
			<Step>
				<Count count={2} state={!done ? undefined : model ? "done" : "now"} />
				<h2>Model</h2>
				{done ? <Choice label="Model" none="Choose a model" options={options} groups={groups} value={model || undefined} onChange={onModel} /> : <p className="quiet">What the server has, when it answers.</p>}
			</Step>
			{has(OWN.search) && (
				<Step>
					<Count count={3} state="done" />
					<h2>Web search</h2>
					<Segments label="Web search" value={String(values[OWN.search]) as SearchLevel} options={LEVELS} onChange={(level) => set(OWN.search, level)} />
					<p className="quiet">Full also reads the pages that it finds. There is nothing else to set up.</p>
				</Step>
			)}
			<Step last>
				<Count count={has(OWN.search) ? 4 : 3} state="done" />
				<h2>Folder for new sessions</h2>
				<div className="buttons">
					<span>{folder ? <Path>{folder}</Path> : USUAL_FOLDER}</span>
					<Button kind="plain" icon={<Folder size={16} />} onPress={() => void run(arbor.shell.pickFolder().then((path) => path && set(OWN.folder, path)))}>Another one</Button>
				</div>
				<p className="quiet">Each new session gets a folder of its own in it. One in a project works in the project's.</p>
			</Step>
			{recorded && (
				<p className="quiet">
					No model at hand? <Button kind="plain" onPress={() => void beginTask(recorded.id, true)}>Look at a finished session</Button>
				</p>
			)}
		</div>
	);
}

/** A new session: where, what was going on there, and what it should do. It is made with its first message. */
export function NewSessionScreen({ under }: { under: NewSession }) {
	const [projects = []] = useAsked<Project[]>(() => arbor.backend.projects(), [], "projects");
	const [settings, askAgain] = useAsked(() => arbor.backend.settings(), [], "settings");
	const [templates] = useAsked(() => arbor.backend.templates());
	const offered = useOffered();
	const parent = useSession(under.parent ?? null);
	const draft = `new ${under.parent ?? under.project ?? under.folder ?? ""}`;
	const [own, setChosen] = useState<NewSession>(() => draftOf(draft).own ?? {});
	const setOwn = (next: NewSession) => {
		setChosen(next);
		keepDraft(draft, { ...draftOf(draft), own: next });
	};
	const chosen = { ...under, ...own };
	// One that is made for the open folder is meant, until another place is chosen.
	const project = projects.find(({ id, folder: at }) => (chosen.project === undefined && !under.parent && chosen.folder === undefined ? at === begun.folders[0] : id === chosen.project));
	/** Empty: it gets one of its own, made with its first message. */
	const folder = chosen.folder ?? parent?.folder ?? project?.folder ?? begun.folders[0] ?? "";
	const all = sessions.use();
	const last = useMemo(() => all.filter((info) => !info.parent && (project ? info.project === project.id : folder ? info.folder === folder : !info.project)).sort((a, b) => b.updated - a.updated).slice(0, 5), [all, project, folder]);
	const usual = refOf(String(settings?.values["models.default"] ?? ""));
	const model: ModelRef | null = chosen.model ?? parent?.model ?? usual;
	const asking = chosen.asking ?? (parent?.asking === "secure" ? "secure" : "auto");
	const [makes] = useAsked(() => arbor.media.makes({ model, asking }), [model?.provider, asking], "providers");
	/** Changed when a card has put something into the box, and where the keyboard is then. */
	const [filled, setFilled] = useState<{ again: number; caret?: number }>({ again: 0 });
	const ownFolder = () => setOwn({ ...own, folder: "", project: null });
	const pick = () => void run(arbor.shell.pickFolder().then((path) => path && setOwn({ ...own, folder: path, project: null })));
	const fill = (more: Partial<Message>, caret?: number) => {
		keepDraft(draft, { ...draftOf(draft), ...more });
		setFilled(({ again }) => ({ again: again + 1, caret }));
	};
	const begin = ({ id, task, words }: Card) => {
		if (task) void beginTask(task, false);
		else if (words) fill({ text: withWords(words, draftOf(draft).text) }, words.length);
		else if (id === "files") pick();
		else void run(arbor.shell.pickFiles().then((files) => files.length > 0 && fill({ files: [...new Set([...draftOf(draft).files, ...files])] })));
	};

	const create = async (message: Message): Promise<boolean> => {
		const from = place.value;
		const gone = goneOf(offered, model);
		if (gone) return say(gone), false;
		try {
			const { id } = await arbor.backend.create({ ...chosen, ...(folder ? { folder } : { folder: undefined, first: message.text }), project: project?.id ?? parent?.project ?? null, ...(model ? { model } : {}) });
			keepDraft(draft, { ...draftOf(draft), own: undefined });
			// The session is there: what didn't go waits in its own message box.
			if (!(await run(arbor.backend.send(id, message)))) keepDraft(id, message);
			goFrom(from, id);
			return true;
		} catch (error) {
			say(error);
			return false;
		}
	};
	if (!offered || !settings) return <div className="screen" />;
	const first = !offered.length || !model;
	const isTask = ({ folder: at }: SessionInfo) => templates?.some(({ id }) => at.replaceAll("\\", "/").endsWith(`/tasks/${id}`));
	const cards = under.parent || !templates || !makes ? [] : cardsFor({
		tasks: templates.map(({ id }) => id), makes, worked: all.some((info) => !info.recorded && !info.parent && !isTask(info)),
		search: ["basic", "full"].includes(String(settings.values[OWN.search])) && !(asking === "secure" && chosen.web === false),
	});
	const standard = String(settings.values[OWN.folder] ?? "");
	const useModel = async (name: string) => {
		setOwn({ ...own, model: refOf(name) ?? undefined });
		// The first one chosen is the one for new sessions.
		if (!usual) await run(arbor.backend.set("models.default", name)).then(askAgain);
	};
	const places: Child = projects.length > 0 && !parent && (
		<Choice
			bare label="Project" none="No project" value={project?.id ?? ""} onChange={(id) => setOwn({ ...own, project: id || null, folder: undefined })}
			options={[{ value: "", label: "No project" }, ...projects.map(({ id, name, folder: at }) => ({ value: id, label: name, detail: nameOf(at) }))]}
		/>
	);
	return (
		<div className="screen narrow-aware">
			<div className="scrolls low">
				{first ? (
					<FirstStart settings={settings} model={nameOfRef(model)} onModel={(name) => void useModel(name)} />
				) : (
					<div className="column">
						<div className="title-line">
							<h1><bdi>{parent ? "New sub session" : (project?.name ?? (folder ? nameOf(folder) : "New session"))}</bdi></h1>
							{folder && !parent && <IconButton icon={<FolderPlus size={16} />} label="A new folder for it" onPress={ownFolder} />}
							<IconButton icon={<FolderOpen size={16} />} label="Another folder" onPress={pick} />
						</div>
						<div className="quiet">{parent ? <>of <bdi>{parent.title}</bdi></> : folder ? <Path>{folder}</Path> : <>In a new folder, named after your first words, in {standard ? <bdi>{standard}</bdi> : USUAL_FOLDER}</>}</div>
						<List label={folder ? "Last sessions here" : "Last sessions"}>
							{last.map((info) => (
								<Row key={info.id} title={info.title} lead={stateOf(info.state) ? <Mark state={stateOf(info.state) as "done"} /> : null} end={ago(info.updated)} onPress={() => go({ page: "chat", session: info.id })} />
							))}
						</List>
						{cards.length > 0 && <Cards cards={cards} onPress={begin} />}
						{!under.parent && templates && templates.length > 0 && (
							<Group title="Ideas to start with" closed>
								<List label="Ideas to start with">
									{templates.map(({ id, title, about, recorded: seen }) => (
										<Row
											key={id} title={title} detail={about} onPress={() => void beginTask(id, false)}
											acts={seen && <IconButton icon={<Eye size={16} />} label="Look at a finished one" onPress={() => void beginTask(id, true)} />}
										/>
									))}
								</List>
							</Group>
						)}
					</div>
				)}
			</div>
			<div className="column foot">
				{!first && (
					<MessageBox
						draft={draft} folder={folder} placeholder="What should it do?"
						chosen={{ model, thinking: (chosen.thinking ?? parent?.thinking ?? "default") as Thinking, mode: (chosen.mode ?? parent?.mode ?? "act") as Mode, asking: asking as Asking, web: chosen.web ?? parent?.web, browser: chosen.browser ?? parent?.browser }}
						onChange={(change: SessionChange) => setOwn({ ...own, ...change })} onSend={create}
						first={places} again={filled.again} caret={filled.caret}
					/>
				)}
			</div>
		</div>
	);
}
