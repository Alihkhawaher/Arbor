/** Tasks that come with Arbor: each has a folder of its own in the data folder, and the message that begins it. */

import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { PastSession, Project, SessionInfo } from "../api";
import { adopt } from "./backend";
import { newId, putAside } from "./disk";
import { type Core, isFolder } from "./engine";
import { EXAMPLE } from "./example";
import adviserLetter from "./templates/ask-a-stronger-model/letter.md" with { type: "text" };
import adviserPrompt from "./templates/ask-a-stronger-model/prompt.md" with { type: "text" };
import adviserSteps from "./templates/ask-a-stronger-model/steps.md" with { type: "text" };
import linuxGuide from "./templates/check-my-linux/GUIDE.md" with { type: "text" };
import linuxLook from "./templates/check-my-linux/look.sh" with { type: "text" };
import linuxPrompt from "./templates/check-my-linux/prompt.md" with { type: "text" };
import pcGuide from "./templates/check-my-pc/GUIDE.md" with { type: "text" };
import pcLook from "./templates/check-my-pc/look.ps1" with { type: "text" };
import pcPrompt from "./templates/check-my-pc/prompt.md" with { type: "text" };
import lessonPrompt from "./templates/first-lesson/prompt.md" with { type: "text" };
import lessonSteps from "./templates/first-lesson/steps.md" with { type: "text" };
import websitePrompt from "./templates/website-to-connector/prompt.md" with { type: "text" };
import websiteSteps from "./templates/website-to-connector/steps.md" with { type: "text" };
import { GUIDE } from "./texts";

export interface Template {
	id: string; title: string; about: string;
	project: { folder: string; name: string }; // Its folder's name in `tasks`, for what else the user does in the project.
	/** The user reads all of it: an example of how one asks an agent. What only the agent needs is in a file. */
	prompt: string;
	files: Record<string, string>;
	platform?: NodeJS.Platform; // The only one it is for.
	recorded?: (project: Project) => PastSession[]; // The first is the one to look at.
}

const LEARN = { folder: "learn", name: "Get to know Arbor" };
const HEALTH = { folder: "health-check", name: "Health Check" };
/** The first is the one place to begin for somebody new. */
const TEMPLATES: Template[] = [
	{
		id: "first-lesson",
		title: "Start here: learn Arbor",
		project: LEARN,
		prompt: lessonPrompt,
		files: { "GUIDE.md": GUIDE, "STEPS.md": lessonSteps },
		about: "Six small steps that you do yourself, with an agent beside you: models, projects, sessions, sub sessions, agents that work together, and the way back.",
	},
	{
		id: "website-to-connector",
		title: "Turn a website into a connector",
		project: LEARN,
		prompt: websitePrompt,
		files: { "STEPS.md": websiteSteps },
		about: "Finds the request behind a page and builds a tool from it, first on a made-up shop on this computer, then on a site of yours. The vault keeps the sign-in and the key.",
	},
	{
		id: "ask-a-stronger-model",
		title: "Ask a stronger model",
		project: LEARN,
		prompt: adviserPrompt,
		files: { "letter.md": adviserLetter, "STEPS.md": adviserSteps },
		about: "Your model asks another one for advice and leaves names, addresses and sums out. First with a made-up letter, then with a question of yours.",
	},
	EXAMPLE,
	{
		id: "check-my-pc",
		title: "Check my PC",
		project: HEALTH,
		platform: "win32",
		prompt: pcPrompt,
		files: { "GUIDE.md": pcGuide, "look.ps1": pcLook },
		about: "Finds what slows this PC down, what isn't healthy and what is missing for coding, and fixes what you approve. What it finds goes to the model you use, and to its provider.",
	},
	{
		id: "check-my-linux",
		title: "Check my Linux",
		project: HEALTH,
		prompt: linuxPrompt,
		files: { "GUIDE.md": linuxGuide, "look.sh": linuxLook },
		about: "Finds what slows a Linux server or WSL down, what isn't healthy or safe and what is missing for coding, and fixes what you approve. What it finds goes to the model you use, and to its provider.",
	},
];

export const templates = () =>
	TEMPLATES.filter(({ platform }) => !platform || platform === process.platform)
		.map(({ id, title, about, recorded }) => ({ id, title, about, recorded: recorded !== undefined }));

export async function useTemplate(core: Core, id: string, look: boolean): Promise<SessionInfo> {
	const template = TEMPLATES.find((one) => one.id === id);
	if (!template) throw new Error(`Arbor has no task "${id}".`);
	const folder = join(core.store.data, "tasks", id);
	if (look) {
		if (!template.recorded) throw new Error("There is no recording of this task.");
		if (!isFolder(folder)) makeFolder(core, template, folder);
		const pasts = template.recorded(projectOf(core, template));
		for (const past of pasts) adopt(core, past);
		return core.info(pasts[0].info.id);
	}
	const model = await core.servers.find();
	if (!model) throw new Error("No model is set up yet. Add a provider in the settings first.");
	makeFolder(core, template, folder);
	const { id: session } = core.create(
		{ folder, project: projectOf(core, template).id, title: template.title, model, asking: "auto" },
		{ by: "user" },
	);
	core.send(session, { text: template.prompt.trim(), files: [] }, { by: "user" });
	return core.info(session);
}

/** Its files as they came. What an earlier run left is kept aside. */
function makeFolder(core: Core, { id, files }: Template, folder: string) {
	const { data } = core.store;
	if (isFolder(folder)) {
		if (untouched(folder, files)) return;
		if (core.sessions().some((session) => session.folder === folder && !["idle", "failed"].includes(session.state))) {
			throw new Error("A session still works on this task. Stop it first, or wait for its end.");
		}
		// Only the last one: with every run another copy would lie there.
		const earlier = join(data, "tasks-earlier");
		rmSync(join(earlier, id), { recursive: true, force: true });
		putAside(folder, earlier, id);
	}
	const making = join(data, "tasks", `.${newId()}`);
	mkdirSync(making, { recursive: true });
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(dirname(join(making, name)), { recursive: true });
		writeFileSync(join(making, name), text);
	}
	renameSync(making, folder);
}

function untouched(folder: string, files: Record<string, string>): boolean {
	const there = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory());
	return there.length === Object.keys(files).length && Object.entries(files).every(([name, text]) => {
		try {
			return readFileSync(join(folder, name), "utf8") === text;
		} catch {
			return false;
		}
	});
}

function projectOf(core: Core, { project: { folder: place, name } }: Template): Project {
	const { store } = core;
	const folder = join(store.data, "tasks", place);
	mkdirSync(folder, { recursive: true });
	const known = store.projects.get().find((project) => project.folder === folder);
	if (known) return known;
	const project = { id: newId(), name, folder };
	store.projects.change((all) => [...all, project]);
	core.changed("projects");
	return project;
}
