/** `arbor -p`: one turn without anybody to ask. The answer goes to the output, everything else beside it. */

import type { Answer, Ask, SessionInfo } from "../api";
import type { Options } from "./args";
import { type Core, Flow, Following, messageOf, pastSession, rests, type Waiting, wanted } from "./follow";
import { linesOf } from "./items";
import { oneLine } from "./text";

export interface Talk {
	/** What came through a pipe; empty: nothing. */
	piped: string;
	out(text: string): void;
	/** The way it goes, for who looks on. */
	beside(text: string): void;
	/** Aborted: Ctrl+C or the end of the terminal. */
	signal: AbortSignal;
}

export const EXIT = { good: 0, failed: 1, wrongUse: 2, refused: 3, stopped: 130 };
/** More than this goes as a file, for the model to read in parts. */
const MOST_PIPED = 50_000;
const NOBODY = "Arbor runs in a script: nobody can be asked.";

export async function script(program: Core, options: Options, { piped, out, beside, signal }: Talk): Promise<number> {
	const { backend } = program;
	const words = options.words.join(" ");
	const file = piped.length > MOST_PIPED && await backend.keepFile("input.txt", Buffer.from(piped).toString("base64"));
	const text = [words, file ? `The input is in the file ${file}.` : piped.trimEnd()].filter(Boolean).join("\n\n");
	// It goes on with what was read of them before, or as if nothing was set.
	await backend.settings().catch((error) => beside(`${error.message}\n`));
	const past = pastSession(await backend.sessions(), options);
	const change = await wanted(program, options);
	let info: SessionInfo;
	if (past) {
		// Without the option it asks as always, also where the session was in Bypass before; Secure stays.
		await backend.change(past.id, { ...change, asking: change.asking ?? (past.asking === "secure" ? "secure" : "auto") });
		info = past;
	} else info = await backend.create({ ...change, folder: options.folder });
	const line = (data: object) => options.json && out(`${JSON.stringify(data)}\n`);

	const refused: string[] = [];
	/** The questions themselves: a step can ask more than once. */
	const answered = new Set<Ask>();
	const answer = ({ session, item }: Waiting) => {
		const { ask } = item;
		// Gone since, as with a sub session that was stopped: nobody needs an answer any more.
		if (!following.waiting.some((one) => one.item.ask === ask)) return;
		const inPerson = ask.type === "approval" && !!ask.inPerson;
		const allowed = ask.type === "approval" && !inPerson && options.allow.some((one) => one === item.title || (item.detailKind === "command" && one === item.detail.trim()));
		if (!allowed) {
			const what = ask.type === "question" ? ask.question : ask.type === "secret" ? ask.name : ask.type === "use" ? `Use "${ask.label}" from the vault` : item.detailKind === "command" ? item.detail.trim() : item.title;
			refused.push(what);
			if (inPerson) beside(`Refused, as only somebody who looks at it can say yes, --allow can't: ${oneLine(what)}\n${ask.why.map((why) => `  ${oneLine(why)}\n`).join("")}`);
			else beside(`Refused, as nobody can be asked: ${oneLine(what)}${ask.type === "approval" ? `  (--allow ${JSON.stringify(what)} says yes to it)` : ""}\n`);
		}
		const given: Answer = ask.type === "approval" ? { type: "approval", yes: allowed, again: false, ...(allowed ? { words: "" } : { words: `${NOBODY} Find a way that needs no yes, or say what is missing.`, nobody: true }) }
			: ask.type === "question" ? { type: "question", text: `${NOBODY} Decide it yourself, and say in your answer what you decided.` }
			: ask.type === "use" ? { type: "use", yes: false } : { type: "secret", value: null };
		backend.answer(session, item.id, given).catch((error) => fail(error));
	};

	const flow = new Flow();
	let said: string[] = [];
	let sent = false;
	let end!: (state: SessionInfo["state"]) => void;
	let fail!: (error: unknown) => void;
	const over = new Promise<SessionInfo["state"]>((done, failed) => ((end = done), (fail = failed)));
	over.catch(() => {}); // It may fail before anybody waits for it.
	/** Made for this message, which never got in: nobody has a use for it. */
	const unmake = async () => {
		if (!past && !sent) await backend.remove(info.id).catch(() => {});
	};
	const look = () => {
		// Before the message is in, a session that rests only hasn't begun.
		if (!sent) return;
		for (const one of following.waiting) {
			if (answered.has(one.item.ask)) continue;
			answered.add(one.item.ask);
			// Not from within the event: the engine may still be telling others of the question.
			setImmediate(answer, one);
		}
		const resting = rests(following.info);
		for (const item of flow.next(following.chat.items, resting).done) {
			line({ type: "item", item });
			if (item.type === "text") said.push(item.text.trim());
			else if (item.type === "tool") said = [];
			if (item.type !== "text" && item.type !== "message" && item.type !== "thinking") beside(`${linesOf(item, 200, following.sessions).join("\n")}\n`);
		}
		if (!following.info) fail(new Error("The session was deleted while it ran."));
		else if (resting) end(following.info.state);
	};
	const following = await Following.start(program, info.id, look, (error) => fail(error)).catch(async (error) => {
		await unmake();
		throw error;
	});
	const stop = () => void backend.stop(info.id).catch(() => {});
	try {
		info = following.info ?? info;
		if (!info.model) await backend.providers(); // Fails with what is wrong in their file.
		if (!info.model) throw new Error(`No model is set up yet: "arbor providers add" does it.`);
		flow.last = following.chat.items.at(-1)?.id ?? 0;
		line({ type: "session", id: info.id, folder: info.folder, model: info.model });
		if (signal.aborted) return EXIT.stopped;
		signal.addEventListener("abort", stop, { once: true });
		await backend.send(info.id, await messageOf(program, info.folder, text, options.files));
		sent = true;
		look();
		const state = await over;
		const stats = await backend.stats(info.id).catch(() => []);
		const answerText = said.filter(Boolean).join("\n\n");
		line({ type: "end", state: signal.aborted ? "stopped" : state, answer: answerText, refused, usage: stats.at(-1) ?? null });
		if (!options.json && answerText) out(`${answerText}\n`);
		beside(`The session: arbor -r ${info.id}\n`);
		return signal.aborted ? EXIT.stopped : state === "failed" ? EXIT.failed : refused.length ? EXIT.refused : EXIT.good;
	} finally {
		signal.removeEventListener("abort", stop);
		following.end();
		await unmake();
	}
}
