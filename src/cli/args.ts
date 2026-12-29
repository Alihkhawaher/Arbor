/** The words after `arbor`, and its help. */

import { resolve } from "node:path";
import type { Thinking } from "../api";

export interface Options {
	command: "chat" | "script" | "web" | "sessions" | "providers" | "save" | "news" | "version" | "help";
	words: string[];
	folder: string;
	continue: boolean; resume: string | null;
	model: string | null; thinking: Thinking | null;
	plan: boolean; bypass: boolean; secure: boolean; allow: string[];
	files: string[];
	json: boolean; port: number; open: boolean;
}

/** A wrong word on the command line: the message, and exit code 2. */
export class WrongUse extends Error {}

const LEVELS: Thinking[] = ["default", "off", "low", "medium", "high", "max"];
/** What takes a value; `short` in one letter. */
const VALUES = { "--resume": "-r", "--model": "-m", "--folder": "-C", "--file": "-f", "--thinking": "", "--allow": "", "--port": "" };
const SWITCHES = { "--print": "-p", "--continue": "-c", "--help": "-h", "--version": "-v", "--json": "", "--plan": "", "--bypass": "", "--secure": "", "--no-open": "" };
type Value = keyof typeof VALUES;
type Switch = keyof typeof SWITCHES;
const FOR: Partial<Record<Value | Switch, Options["command"][]>> = {
	"--allow": ["script"], "--json": ["script", "sessions", "providers"], "--port": ["web"], "--no-open": ["web"],
	"--continue": ["chat", "script"], "--resume": ["chat", "script"], "--model": ["chat", "script"], "--thinking": ["chat", "script"],
	"--plan": ["chat", "script"], "--bypass": ["chat", "script"], "--secure": ["chat", "script"], "--file": ["chat", "script"],
};

export function read(args: string[], here = process.cwd()): Options {
	const options: Options = {
		command: "chat", words: [], folder: here, continue: false, resume: null, model: null, thinking: null, plan: false, bypass: false, secure: false,
		allow: [], files: [], json: false, port: 0, open: true,
	};
	const files: string[] = [];
	const used = new Set<Value | Switch>();
	const long = (given: string) => Object.entries({ ...VALUES, ...SWITCHES }).find(([name, short]) => given === name || (short && given === short))?.[0];
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (word === "--") {
			options.words.push(...args.slice(at + 1));
			break;
		}
		if (word[0] !== "-" || word === "-") {
			options.words.push(word);
			continue;
		}
		const equals = word.startsWith("--") ? word.indexOf("=") : -1;
		const name = long(equals < 0 ? word : word.slice(0, equals)) as Value | Switch | undefined;
		if (!name) throw new WrongUse(`Arbor doesn't know "${word}".`);
		used.add(name);
		if (name in SWITCHES) {
			if (equals >= 0) throw new WrongUse(`${name} takes no value.`);
			if (name === "--continue") options.continue = true;
			else if (name === "--json") options.json = true;
			else if (name === "--plan") options.plan = true;
			else if (name === "--bypass") options.bypass = true;
			else if (name === "--secure") options.secure = true;
			else if (name === "--no-open") options.open = false;
			continue;
		}
		const value = equals < 0 ? args[++at] : word.slice(equals + 1);
		if (value === undefined || value === "") throw new WrongUse(`${name} needs a value.`);
		if (name === "--resume") options.resume = value;
		else if (name === "--model") options.model = value;
		else if (name === "--folder") options.folder = resolve(here, value);
		else if (name === "--file") files.push(value);
		else if (name === "--allow") options.allow.push(value);
		else if (name === "--thinking") {
			if (!LEVELS.includes(value as Thinking)) throw new WrongUse(`--thinking is one of: ${LEVELS.join(", ")}`);
			options.thinking = value as Thinking;
		} else if (name === "--port") {
			options.port = /^\d{1,5}$/.test(value) ? Number(value) : -1;
			if (options.port < 1 || options.port > 65535) throw new WrongUse("--port is a number from 1 to 65535.");
		}
	}
	// A file is meant from where the user stands, not from the folder to work in.
	options.files = files.map((file) => resolve(here, file));
	if (used.has("--help")) return { ...options, command: "help" };
	if (used.has("--version")) return { ...options, command: "version" };
	if (used.has("--print")) options.command = "script";
	else if (["web", "sessions", "providers", "save", "news"].includes(options.words[0])) options.command = options.words.shift() as Options["command"];
	for (const name of used) {
		if (FOR[name] && !FOR[name].includes(options.command)) throw new WrongUse(`${name} doesn't go with this.`);
	}
	if (options.bypass && options.secure) throw new WrongUse("--bypass and --secure don't go together.");
	if (options.continue && options.resume) throw new WrongUse("--continue and --resume don't go together.");
	if (options.command === "providers" && options.words.length === 1 && options.words[0] === "add") return options;
	if (options.command === "save" && ![1, 2].includes(options.words.length)) throw new WrongUse("It is: arbor save <session> [file]");
	if (["web", "sessions", "providers", "news"].includes(options.command) && options.words.length) {
		throw new WrongUse(`"arbor ${options.command}" doesn't know "${options.words[0]}".`);
	}
	return options;
}

export const HELP = `Arbor, a management interface for agents.

  arbor [message]        a session in this folder
  arbor -p [message]     one turn for scripts: prints the answer and ends
  arbor web              the same as a page in the browser, of this computer only
  arbor sessions         all sessions, the newest first
  arbor save <id> [file] a session's chat as a file, by its ending in HTML (.html), as text (.txt) or in Markdown; without
                         a name in Markdown in this folder. Secrets in the chat aren't looked for
  arbor providers        the providers that are set up; "arbor providers add" sets one up
  arbor news             what is new in each version, the newest at the end

A session, with and without -p
  -c, --continue         goes on with the last session of this folder
  -r, --resume <id>      goes on with this one; the beginning of its id is enough
  -C, --folder <path>    works in this folder
  -m, --model <name>     provider/model
      --thinking <level> ${LEVELS.join(", ")}
      --plan             changes nothing, makes a plan
      --bypass           doesn't ask; what can't be taken back still asks
      --secure           only the project folder; no vault, no connectors, no local network
  -f, --file <path>      goes with the message; can be given several times

Only with -p
      --json             a line of JSON for each step
      --allow <text>     yes to the call with exactly this text, e.g. --allow "npm test"; can be given several times;
                         not to one whose guard, a hook you agreed to, was changed since: that needs you to look
  What comes through a pipe is added to the message. What would ask is refused.
  It ends with 0 when all went well, 1 when it failed, 2 on a wrong option, 3 when it is done but something was refused,
  130 when it was stopped.

arbor web
      --port <number>    always the same port
      --no-open          only shows the address

arbor sessions, arbor providers
      --json             as JSON

  -v, --version          -h, --help
`;
