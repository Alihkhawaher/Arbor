/** The tools that ask the user and that read a skill; and where skills are. */

import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { Tool } from "../api";
import { listOf, neededText, oneLine, schema } from "./args";
import { leadsFar, slashes } from "./files";
import { projectFolders } from "./ignore";

export const askTool: Tool = {
	name: "ask_user_question",
	about: "Asks the user one question and waits for the answer. Only for what you can't find out yourself and what changes what you do next.",
	schema: schema({
		question: ["string", "The question, with what the user has to know to answer it."],
		"options?": ["array", "2 to 5 short answers to choose from, the one you advise first. The user can also write another."],
	}),
	kind: "question",
	also: ["ask_followup_question", "ask_question", "ask_user", "AskUserQuestion", "question"],
	check: (args) => ({ title: oneLine(neededText(args, "question")), inPlan: true }),
	async run(args, context) {
		const options = [...new Set(listOf(args, "options").map((one) => one.trim()).filter(Boolean))].slice(0, 5);
		const answer = await context.ask(neededText(args, "question"), options);
		if (answer === null) throw new Error("The user stopped this call.");
		return { ok: true, text: answer.trim() ? `The user's answer: ${answer}`
			: "The user gave no answer. Decide yourself, and say what you decided." };
	},
};

export interface Skill { name: string; about: string; folder: string; hides?: boolean } // `hides`: a project's skill of the same name.

/** The lines between the two `---` at the top of a file: `name: text`, also over several lines. */
export function heading(text: string): Record<string, string> {
	const [, head = ""] = /^\uFEFF?---\r?\n(.*?)\r?\n---/s.exec(text) ?? [];
	const out: Record<string, string> = {};
	let last = "";
	for (const line of head.split(/\r?\n/)) {
		const [, name, value] = /^([\w-]+):\s*(.*)$/.exec(line) ?? [];
		if (name) out[(last = name.toLowerCase())] = /^[|>][+-]?$/.test(value) ? "" : value;
		else if (last && /^\s+\S/.test(line)) out[last] = `${out[last]} ${line.trim()}`.trim();
	}
	for (const name of Object.keys(out)) out[name] = out[name].trim().replace(/^(["'])(.*)\1$/s, "$2");
	return out;
}

/** A project's skills are in one of these, as other programs have them there too. */
const FOLDERS = [".arbor/skills", ".agents/skills", ".claude/skills"];

export class Skills {
	/** `own`: the folder of the user's, then that of Arbor's own. `off`: the names of those that the user turned off. `servers`: the MCP servers. */
	constructor(private readonly own: string[], private readonly off: () => string[] = () => [], private readonly servers: () => string[] = () => []) {}

	/** One of Arbor's own may say at its top that it is for one system (`platform`) or for the tools of one MCP server (`server`) alone. */
	private fits({ platform = process.platform, server }: Record<string, string>): boolean {
		return platform === process.platform && (!server || this.servers().includes(server));
	}

	/** The user's go before a project's of the same name, as anybody may have written those, and both before Arbor's own. Without a folder there is no project. */
	all(folder: string): Skill[] {
		const ofProject = (folder ? projectFolders(folder) : []).reverse().flatMap((at) => FOLDERS.map((name) => join(at, name)));
		const found = new Map<string, Skill>();
		const [users, ...ofArbor] = this.own;
		const trusted = new Set<Skill>();
		for (const place of [...(users ? [users] : []), ...ofProject, ...ofArbor]) {
			for (const entry of !leadsFar(place) && existsSync(place) ? readdirSync(place).sort() : []) {
				const file = join(place, entry, "SKILL.md");
				if (leadsFar(file) || !existsSync(file)) continue;
				const top = heading(readFileSync(file, "utf8"));
				if (ofArbor.includes(place) && !this.fits(top)) continue;
				const { name = entry, description = "" } = top;
				const first = found.get(name.toLowerCase());
				const skill = { name, about: oneLine(description, 400), folder: realpathSync(join(place, entry)) };
				if (!first) found.set(name.toLowerCase(), skill);
				else if (trusted.has(first) && ofProject.includes(place)) first.hides = true;
				if (place === users) trusted.add(skill);
			}
		}
		for (const name of this.off()) found.delete(name.trim().toLowerCase());
		return [...found.values()];
	}

	prompt(folder: string): string {
		const all = this.all(folder);
		if (!all.length) return "";
		const about = "Skills are guides for certain work. When one fits the task, read it with the tool skill before you begin:";
		return [about, ...all.map(({ name, about, hides }) => `- ${name}${hides ? " (the user's, not the project's)" : ""}: ${about}`)].join("\n");
	}

	readonly tool: Tool = {
		name: "skill",
		about: "Gives the guide of a skill, by its name in the list of skills.",
		schema: schema({ skill: ["string", "Its name."] }),
		kind: "read",
		also: ["skills", "use_skill", "activate_skill"],
		mostChars: 50_000,
		check: (args) => ({ title: `Use the skill ${oneLine(neededText(args, "skill"), 60)}`, inPlan: true, changes: [] }),
		run: async (args, { session }) => {
			const wanted = neededText(args, "skill").trim().replace(/^\//, "").toLowerCase();
			const all = this.all(session.folder);
			const skill = all.find(({ name }) => name.toLowerCase() === wanted);
			if (!skill) throw new Error(`There is no skill ${wanted}. ${all.length ? `There are: ${all.map(({ name }) => name).join(", ")}.` : "There are none here."}`);
			const text = readFileSync(join(skill.folder, "SKILL.md"), "utf8").replace(/^\uFEFF?---\r?\n.*?\r?\n---\r?\n/s, "");
			return { ok: true, text: `[The skill's folder, for the files it names: ${slashes(skill.folder)}]\n${text.trim()}` };
		},
	};
}
