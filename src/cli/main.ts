/** What `arbor` does with its words, from its start to its exit code. */

import { fstatSync } from "node:fs";
import type { NewSession, Place } from "../api";
import { version } from "../package.json";
import { NEWS } from "../program";
import { HELP, type Options, read, WrongUse } from "./args";
import { ChatScreen } from "./chat";
import { addProvider } from "./commands";
import { pastSession, wanted } from "./follow";
import { newsText, providers, sessions } from "./lists";
import type { Arbor } from "./open";
import { save } from "./save";
import { EXIT, script } from "./script";
import { type Input, type Output, Terminal } from "./terminal";
import { oneLine, useColours } from "./text";
import { startWeb, type Web } from "./web";

/** The program's surroundings, so that a test can put its own in their place. */
export interface Around {
	input: Input; output: Output;
	errors: { write(text: string): unknown };
	env: Record<string, string | undefined>;
	/** Aborted by a signal of the system. */
	signal: AbortSignal;
	/** The folder with `page.js`. */
	files: string;
	browser?: ((url: string) => Promise<void>) | null;
}

export async function main(args: string[], open: (once: boolean, chat: boolean) => Promise<Arbor>, around: Around): Promise<number> {
	const { output, errors, env, input } = around;
	useColours(!!output.isTTY && !env.NO_COLOR && env.TERM !== "dumb");
	const say = (text: string) => void output.write(`${text}\n`);
	let arbor: Arbor | null = null;
	try {
		const options = read(args);
		if (options.command === "help") return say(HELP.trimEnd()), EXIT.good;
		if (options.command === "version") return say(version), EXIT.good;
		if (options.command === "news") return say(newsText(NEWS)), EXIT.good;
		// Only the user takes the questions away: a session that starts Arbor by a command can't do it for the one it starts.
		if (env.ARBOR_SESSION && (options.bypass || options.allow.length || options.command === "web")) {
			throw new WrongUse("A session of Arbor can't use --bypass, --allow and the web page: only the user can.");
		}
		const talks = options.command === "chat" || (options.command === "providers" && options.words[0] === "add");
		if (talks && (!input.isTTY || !output.isTTY || env.TERM === "dumb")) throw new WrongUse(`This needs a terminal. For scripts: arbor -p "..."`);
		const piped = options.command === "script" ? await readPiped(around, options) : "";
		arbor = await open(options.command !== "chat" && options.command !== "web", options.command === "chat");
		const { program } = arbor;
		for (const problem of arbor.problems ?? []) errors.write(`${problem}\n`);
		if (options.command === "sessions") return say(await sessions(program, options.json)), EXIT.good;
		if (options.command === "save") return say(await save(program, options.words[0], options.words[1], options.folder)), EXIT.good;
		if (options.command === "providers" && !talks) return say(await providers(program, options.json)), EXIT.good;
		if (options.command === "script") {
			return await script(program, options, { piped, out: (text) => output.write(text), beside: (text) => errors.write(text), signal: around.signal });
		}
		return options.command === "web" ? await web(arbor, options, around) : await terminal(arbor, options, around);
	} catch (error) {
		errors.write(`${error instanceof Error ? error.message : error}\n${error instanceof WrongUse ? 'See "arbor --help".\n' : ""}`);
		return error instanceof WrongUse ? EXIT.wrongUse : EXIT.failed;
	} finally {
		await arbor?.close();
	}
}

/** What comes through a pipe or from a file. A program that starts Arbor may leave an open pipe behind that never says anything. */
function readPiped({ input }: Around, options: Options): Promise<string> {
	const words = options.words.length > 0;
	return new Promise((done, fail) => {
		let text = "";
		const end = () => (text.trim() || words ? done(text) : fail(new WrongUse('There is no message: arbor -p "..."')));
		if (input.isTTY || (input as object) === process.stdin && nothingThere()) return end();
		input.setEncoding("utf8");
		const timer = words ? setTimeout(() => (input.pause(), end()), 3000) : undefined;
		input.on("data", (chunk: string) => {
			clearTimeout(timer);
			text += chunk;
		});
		input.on("end", end);
		input.on("error", end);
	});
}

function nothingThere(): boolean {
	try {
		return fstatSync(0).isCharacterDevice();
	} catch {
		return true;
	}
}

const aborted = (signal: AbortSignal) => new Promise<void>((done) => (signal.aborted ? done() : signal.addEventListener("abort", () => done(), { once: true })));

async function web({ program }: Arbor, options: Options, around: Around): Promise<number> {
	const server = await startWeb(program, { version, folder: options.folder, port: options.port, files: around.files, browser: options.open ? around.browser : null });
	around.output.write(`Arbor is at ${server.address}\nWho has this address can use Arbor on this computer as you. Ctrl+C ends it.\n`);
	try {
		if (options.open) await server.open({ page: "chat", session: null }).catch((error: Error) => around.errors.write(`${error.message} Open the address yourself.\n`));
		await aborted(around.signal);
	} finally {
		await server.close();
	}
	return EXIT.good;
}

async function terminal({ program }: Arbor, options: Options, around: Around): Promise<number> {
	const screen = new Terminal(around.input, around.output);
	const page: { server: Promise<Web> | null } = { server: null };
	const openPage = async (place: Place) => {
		page.server ??= startWeb(program, { version, folder: options.folder, port: 0, files: around.files, browser: around.browser });
		const started = await page.server;
		chat.say(`The page, as long as this runs: ${started.address}`);
		await started.open(place);
	};
	const begin: NewSession = { ...(await wanted(program, options)), folder: options.folder };
	const past = pastSession(await program.backend.sessions(), options);
	const chat = new ChatScreen(program, screen, begin, openPage);
	const restore = () => screen.close();
	process.once("exit", restore);
	screen.open();
	const close = screen.show(chat);
	try {
		if (options.command === "providers") {
			close();
			await addProvider(program, screen, (text) => screen.print(text));
			return EXIT.good;
		}
		screen.print(`Arbor ${version}  ${oneLine(options.folder)}`, "");
		screen.title("Arbor");
		if (past) {
			const { folder: _, ...change } = begin;
			if (Object.keys(change).length) await program.backend.change(past.id, change);
			await chat.go(past.id);
		}
		// A broken file is named, and the session begins all the same.
		await chat.run(() => program.backend.settings());
		await chat.run(async () => {
			if (!(await program.backend.providers()).length) chat.say("No provider of models is set up yet: /provider does it, /web has the page for it.");
		});
		const text = options.words.join(" ");
		if (text || options.files.length) void chat.send(text, options.files);
		await Promise.race([chat.over, aborted(around.signal).then(() => chat.end())]);
		return EXIT.good;
	} finally {
		screen.close();
		process.off("exit", restore);
		await page.server?.then((started) => started.close(), () => {});
		if (chat.lastSession) around.output.write(`arbor -r ${chat.lastSession} goes on with this session.\n`);
	}
}
