/** What a coding agent does to a project: files, commands, web pages, questions and skills, with the copies that make it safe. */

import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { Checkpoints, CommandRunner, Files, Host, Setting, Stayed, Tool, ToolSource, Workspace } from "../api";
import { namedBy } from "./args";
import { askTool, Skills } from "./ask";
import { Changes } from "./changes";
import { OwnCheckpoints } from "./checkpoints";
import { Commands } from "./commands";
import { deleteTool } from "./delete";
import { editTool, writeTool } from "./edit";
import { isUnseen } from "./history";
import { readTool } from "./read";
import { runnerWith } from "./runner";
import { endWorkers, findTool, searchTool } from "./search";
import { shellFor } from "./shells";
import { ownTrash } from "./trash";
import { webTool } from "./web";
import { OwnWorkspace } from "./workspace";

const SETTINGS: Setting[] = [
	{
		key: "commands.shell", page: "Commands", label: "Shell",
			help: "Automatic takes PowerShell 7 on Windows and Bash elsewhere. A new session takes a change.", default: "auto",
		kind: { type: "choice", choices: [{ value: "auto", label: "Automatic" }, { value: "powershell", label: "PowerShell" },
			{ value: "bash", label: "Bash" }] },
	},
	{
		key: "commands.timeout", page: "Commands", label: "Leave a command running after",
			help: "It goes on beside the session, which gets a message when it ends.",
		default: 120, kind: { type: "number", min: 5, max: 3600, step: 5, unit: "seconds" },
	},
	{
		key: "checkpoints.on", page: "Checkpoints", label: "Keep checkpoints", default: true, kind: { type: "switch" },
		help: "Keeps the project's files as they were before each message, so that you can go back to them. It needs git, and changes nothing in your repository.",
	},
	{
		key: "skills.off", page: "Skills", label: "Skills that are off", default: [], kind: { type: "list" },
		help: "By their names. A skill that is off is neither offered to the model nor listed behind \"/\".",
	},
];

const withNames = (tool: Tool): Tool => ({ ...tool, named: (args) => namedBy(tool.schema, args) });

/** `files`: the folder of what comes with this part, its skills. `servers`: the names of the MCP servers that are on. */
export function openTools({ data, files, servers }: { data: string; files: string; servers?: () => string[] }): { source: ToolSource; workspace: Workspace;
	files: Files; checkpoints: Checkpoints; commands: CommandRunner } {
	const kept = join(data, "checkpoints");
	const changes = new Changes(kept);
	const checkpoints = new OwnCheckpoints(kept, changes);
	const commands = new Commands(checkpoints);
	let host: Host | null = null;
	const skills = new Skills([join(data, "skills"), join(files, "skills")], () => (host?.setting("skills.off") ?? []) as string[], servers);
	const workspace = new OwnWorkspace(checkpoints, skills);
	const plain = [readTool(changes), writeTool(changes), editTool(changes), deleteTool(changes, ownTrash()), searchTool, findTool,
		webTool, askTool, skills.tool].map(withNames);
	const shell = () => shellFor(String(host?.setting("commands.shell") ?? "auto"));
	const source: ToolSource = {
		settings: SETTINGS,
		start(given) {
			host = checkpoints.host = workspace.host = given;
			void commands.findSurvivors(given).catch(() => {}); // At the next start once more.
		},
		tools() {
			if (!host) return [];
			return [...plain, withNames(commands.tool(shell(), Number(host.setting("commands.timeout"))))];
		},
		prompt: async ({ folder }) => skills.prompt(folder),
		turnEnded: (session, items) => checkpoints.ended(session, isUnseen(items)),
		sessionGone: (session) => void commands.end(session).then(async () => {
			if (!/^[\w-]+$/.test(session)) return; // Never the folder of them all.
			// Its commands' logs and its pictures. What it was at when it was deleted may hold one open for a moment.
			for (const name of ["commands", "web"]) await rm(join(data, name, session), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
		}),
		async stop() {
			endWorkers();
			await commands.end();
			await checkpoints.rest();
		},
	};
	const runner = runnerWith(shell);
	// Not written yet: the page "Files" says so until it is, and the history does without.
	const none = () => Promise.reject(new Error("Arbor can't show files yet."));
	const hand: Files = { places: async () => [], list: none, marks: none, search: none, make: none, rename: none, put: none, bin: none, stop: none };
	const back = async (stayed: Promise<Stayed[]>) => ({ stayed: await stayed, changed: [], mark: "" });
	const copies: Checkpoints = {
		make: (...given) => checkpoints.make(...given), forget: (session) => checkpoints.forget(session),
		restore: (session, item) => back(checkpoints.restore(session, item)), undo: (session) => back(checkpoints.undo(session)),
		changedIn: async () => null, bringBack: async () => ({ can: false, says: "One file alone can't be brought back yet.", change: "" }),
	};
	return { source, workspace, files: hand, checkpoints: copies, commands: { shell: runner.shell, run(command, how) {
		changes.unseen.add(how.session.id); // A hook may change files, too.
		return runner.run(command, how);
	} } };
}
