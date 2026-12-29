/** A session in the terminal: what is over scrolls away as lines, what still changes stands below them, above the box. */

import type { Answer, Ask, Item, Message, NewSession, Place, SessionChange, SessionInfo } from "../api";
import { Box } from "./box";
import { commandOf, completions } from "./commands";
import { type Core, Flow, Following, type Waiting, messageOf, rests } from "./follow";
import { block, count, detailLines, linesOf, MARKS, seconds, toolSpans } from "./items";
import type { Key } from "./keys";
import { choose, fit, type Live, type Terminal, type View } from "./terminal";
import { honest, oneLine, paint, paintAll, Prose, type Span, wrap } from "./text";

/** A question that has only just come takes no key: it was meant for something else. */
const NOT_YET = 700;
/** The same keys where the keyboard writes Arabic. */
const ARABIC: Record<string, string> = { غ: "y", ش: "a", ى: "n", ق: "r", ر: "v" };
const keyOf = ({ item, session }: Waiting) => `${session} ${item.id}`;

export class ChatScreen implements View {
	readonly box = new Box();
	following: Following | null = null;
	/** What the session begins with, as long as there is none. */
	draft: NewSession;
	#flow = new Flow();
	#prose = new Prose();
	#text = { id: 0, seen: 0 };
	#last = "";
	/** The items that still change. */
	#open: Item[] = [];
	/** What waits for the user and has been shown; `box`: for an answer in words. */
	#ask: { key: string; what: Waiting; since: number; box: Box | null; why: boolean; entered: boolean } | null = null;
	/** The question itself: a step can ask more than once. */
	#answered: Ask | null = null;
	#full = "";
	#worked = false;
	#leaving = 0;
	#clock: NodeJS.Timeout | undefined;
	#done!: () => void;
	/** The last one shown, to go on with later. */
	lastSession = "";
	readonly over = new Promise<void>((done) => (this.#done = done));

	constructor(readonly program: Core, readonly terminal: Terminal, begin: NewSession, readonly web: (place: Place) => Promise<void>) {
		this.draft = begin;
	}

	get folder(): string { return this.info?.folder ?? this.draft.folder ?? ""; }
	get info(): SessionInfo | null { return this.following?.info ?? null; }

	/** Shows a session that is there, from its last two messages on. */
	async go(id: string): Promise<void> {
		const following = await Following.start(this.program, id, () => this.#update(), (error) => this.fail(error));
		this.leaveSession();
		this.following = following;
		this.lastSession = id;
		const { items } = following.chat;
		const own = items.filter((item) => item.type === "message" && item.from.by === "user");
		this.box.history = own.map((item) => (item.type === "message" ? item.text : ""));
		const from = own.at(-2) ?? items[0];
		if (from) this.#flow.last = from.id - 1;
		if (following.chat.more || from !== items[0]) this.say("What was before is not shown here; /web has all of it.");
		this.#clock = setInterval(() => rests(this.info) || this.terminal.draw(), 1000);
		this.#update();
	}

	/** Back to no session: the next message begins one. */
	leaveSession(): void {
		clearInterval(this.#clock);
		this.following?.end();
		this.following = null;
		this.#flow = new Flow();
		this.#prose = new Prose();
		this.#ask = null;
		this.#open = [];
		this.#full = this.#last = "";
		this.#worked = false;
	}

	end(): void {
		this.leaveSession();
		this.#done();
	}

	say(text: string): void {
		this.#gap("step");
		this.terminal.print(...text.split("\n").flatMap((line) => wrap([["quiet", line]], this.terminal.width - 1)).map(paintAll));
	}

	fail(error: unknown): void {
		this.#gap("step");
		const text = oneLine(error instanceof Error ? error.message : String(error));
		this.terminal.print(...wrap([["bad", `${MARKS.failed} ${text}`]], this.terminal.width - 1, 2).map(paintAll));
	}

	/** Runs what may fail; the user sees why. */
	async run(work: () => Promise<unknown>): Promise<boolean> {
		try {
			await work();
			return true;
		} catch (error) {
			this.fail(error);
			return false;
		} finally {
			this.terminal.draw();
		}
	}

	async change(change: SessionChange): Promise<void> {
		if (this.following) await this.program.backend.change(this.following.id, change);
		else Object.assign(this.draft, change);
		this.terminal.draw();
	}

	/** To Act: a finished plan is carried out, with what stands in the box. */
	async mode(mode: "plan" | "act"): Promise<void> {
		if (mode === "plan" || !this.following || this.info?.mode !== "plan") return this.change({ mode });
		const text = this.box.text.startsWith("/") ? "" : this.box.text;
		if (await this.program.backend.carryOut(this.following.id, await messageOf(this.program, this.folder, text)) && text) this.box.take();
	}

	/** Sends a message, or does what a command says. */
	async send(text: string, files: string[] = []): Promise<void> {
		const typed = text.trim();
		if (!typed && !files.length) return;
		const command = await commandOf(this, typed);
		if (command) return void (await this.run(command));
		const sent = await this.run(async () => {
			const message: Message = await messageOf(this.program, this.folder, text, files);
			if (!this.following) await this.go((await this.program.backend.create(this.draft)).id);
			if (!this.info?.model) throw new Error("No model is chosen yet: /provider sets one up, /model chooses one.");
			await this.program.backend.send(this.following!.id, message);
		});
		if (!sent && !this.box.text) this.box.set(text);
	}

	// ---- What is out for good

	#gap(kind: "text" | "step" | "message"): void {
		if (this.#last && (this.#last !== kind || kind === "message")) this.terminal.print("");
		this.#last = kind;
	}

	#update(): void {
		const { following } = this;
		if (!following) return;
		const resting = rests(following.info);
		const { done, open } = this.#flow.next(following.chat.items, resting);
		for (const item of done) {
			if (item.type === "text") {
				this.#stream(item.id, item.text);
				this.terminal.print(...this.#prose.end());
			} else if (item.type !== "thinking" || (item.took ?? 0) >= 2000) {
				this.#gap(item.type === "message" ? "message" : "step");
				this.terminal.print(...linesOf(item, this.terminal.width, following.sessions));
			}
		}
		this.#open = open;
		if (open[0]?.type === "text") this.#stream(open[0].id, open[0].text);
		this.#asks(following.waiting);
		if (resting === this.#worked) this.#turned(resting);
		this.terminal.draw();
	}

	#stream(id: number, text: string): void {
		if (this.#text.id !== id) {
			this.#text = { id, seen: 0 };
			this.#gap("text");
		}
		this.terminal.print(...this.#prose.add(text.slice(this.#text.seen), this.terminal.width - 1));
		this.#text.seen = Math.max(this.#text.seen, text.length);
	}

	/** A turn began or ended. */
	#turned(resting: boolean): void {
		this.#worked = !resting;
		const { following, info } = this;
		if (!following || !info) return;
		this.terminal.title(`${resting ? "" : `${MARKS.works} `}${info.title || "Arbor"}`);
		if (!resting) return;
		this.program.backend.context(following.id).then(({ window, parts }) => {
			const used = Object.values(parts).reduce((sum, part) => sum + part, 0);
			this.#full = window ? `${Math.round((100 * used) / window)}% of ${count(window)} full` : `${count(used)} tokens`;
			this.terminal.draw();
		}, () => {});
	}

	// ---- What waits for the user

	#asks(waiting: Waiting[]): void {
		const what = waiting.find((one) => one.item.ask !== this.#answered);
		if (what && this.#ask?.key === keyOf(what)) return void (this.#ask.what = what);
		if (!what) {
			this.#ask = null;
			return;
		}
		const { ask } = what.item;
		this.#ask = {
			key: keyOf(what), what, since: Date.now(), why: false, entered: false,
			box: ask.type === "approval" || ask.type === "use" ? null : new Box(ask.type === "secret"),
		};
		const { width } = this.terminal;
		this.#gap("step");
		const of = what.session === this.following?.id ? "" : ` (session "${oneLine(this.following?.sessions.get(what.session)?.title ?? "")}")`;
		const print = (spans: Span[], hang = 2) => this.terminal.print(...wrap(spans, width - 1, hang).map(paintAll));
		if (ask.type === "approval") {
			print([...toolSpans(what.item), ["quiet", of]]);
			this.terminal.print(...detailLines(what.item, width, Math.max(8, this.terminal.height - 12)));
			// It may name files, one in a line: the rest of a long name must not look like another one.
			for (const why of ask.why) this.terminal.print(...block(honest(why), width, "wait", 2));
			// A sub session's yes is its own: /auto here is for the session that is shown.
			if (ask.commands) this.terminal.print(...block(`"Don't ask again" lets commands run without a question, but for what can't be undone or leaves this computer.${of ? "" : " /auto takes it back."}`, width, "quiet", 2));
		} else if (ask.type === "question") {
			print([["wait", `${MARKS.waits} `], ["strong", oneLine(ask.question)], ["quiet", of]]);
			for (const { what, place } of ask.found?.slice(0, 30) ?? []) print([["", `  ${oneLine(place)}`], ["quiet", `  ${oneLine(what)}`]], 4);
			if (ask.found && ask.found.length > 30) print([["quiet", `  and ${ask.found.length - 30} more`]]);
			ask.options.forEach((option, at) => print([["good", `  ${at + 1} `], ["", oneLine(option)]], 4));
		} else if (ask.type === "use") {
			const what = [ask.label, ask.about].filter(Boolean).join(", ");
			print([["wait", `${MARKS.waits} `], ["strong", `Use "${honest(what)}" from the vault${ask.at ? ` on ${honest(ask.at)}` : ""}?`], ["quiet", of]]);
			this.terminal.print(...block(honest(`For ${ask.who}: ${ask.fields.join(", ")}.`), width, "", 2));
			this.terminal.print(...block(ask.each ? "You chose in the vault to be asked each time, in Bypass too." : "It is the first time on this site.", width, "quiet", 2));
		} else {
			print([["wait", `${MARKS.waits} `], ["strong", `A secret for the vault: ${honest(ask.name)}`], ["quiet", of]]);
			this.terminal.print(...block(honest(ask.why), width, "", 2));
		}
		this.terminal.title(`${MARKS.waits} ${this.info?.title ?? "Arbor"}`);
		this.terminal.bell();
	}

	async #answer(answer: Answer): Promise<void> {
		const asked = this.#ask;
		if (!asked) return;
		this.#answered = asked.what.item.ask;
		this.#ask = null;
		this.terminal.title(`${MARKS.works} ${this.info?.title ?? "Arbor"}`);
		if (answer.type === "question") this.terminal.print(`  ${paint("good", "›")} ${oneLine(answer.text)}`);
		if (!(await this.run(() => this.program.backend.answer(asked.what.session, asked.what.item.id, answer)))) this.#answered = null;
		this.#update();
	}

	/** True when the key was for the question. */
	#askKey(key: Key): boolean {
		const asked = this.#ask;
		if (!asked || key.name === "interrupt") return false;
		const { ask } = asked.what.item;
		const early = Date.now() - asked.since < NOT_YET;
		if (asked.box) {
			if (key.name === "enter") {
				const text = asked.box.text.trim();
				if (early) return true;
				if (asked.why) void this.#answer({ type: "approval", yes: false, again: false, words: text });
				else if (ask.type === "secret") void (asked.box.text && this.#answer({ type: "secret", value: asked.box.text }));
				else if (ask.type === "question" && text) void this.#answer({ type: "question", text: ask.options[/^\d+$/.test(text) ? Number(text) - 1 : -1] ?? text });
			} else if (key.name === "escape") {
				if (asked.why) asked.box = null;
				else if (ask.type === "secret") void this.#answer({ type: "secret", value: null });
				else return false;
			} else asked.box.key(key);
			return true;
		}
		// What is being written goes on being written: only with an empty box are the keys an answer.
		if ((ask.type !== "approval" && ask.type !== "use") || this.box.text) return false;
		// A hand presses Enter by habit: where something may be lost or goes out, or the vault gives something, it says so, and only the letter is a yes.
		if (key.name === "enter" && (ask.type === "use" || ask.warns)) {
			asked.entered ||= !early;
			return true;
		}
		const letter = key.name === "enter" ? "y" : key.name === "escape" ? "n" : key.name === "text" ? ARABIC[key.text] ?? key.text.toLowerCase() : "";
		// Any other begins a message.
		if (!["y", "n", "r", "v", "a"].includes(letter)) return false;
		if (ask.type === "use") {
			if (!early && (letter === "y" || letter === "n")) void this.#answer({ type: "use", yes: letter === "y" });
			return true;
		}
		if (early || (letter === "a" && ask.again === null)) return true;
		if (letter === "v") void this.show(asked.what);
		else if (letter === "r") Object.assign(asked, { box: new Box(), why: true });
		else void this.#answer({ type: "approval", yes: letter !== "n", again: letter === "a", words: "" });
		return true;
	}

	/** All of a step: what it would do or did, and what came of it. */
	async show({ session, item }: { session: string; item: Waiting["item"] | null }): Promise<void> {
		await this.run(async () => {
			const whole = item?.cut ? await this.program.backend.item(session, item.id) : item;
			if (whole?.type !== "tool") return this.say("There is no step yet.");
			this.#gap("step");
			const { width } = this.terminal;
			this.terminal.print(paintAll(toolSpans(whole)), ...detailLines(whole, width, Infinity));
			if (whole.output) this.terminal.print(...detailLines({ ...whole, detail: whole.output, detailKind: "text" }, width, Infinity));
		});
	}

	// ---- What still changes

	above(width: number): string[] {
		const rows: string[] = [];
		for (const item of this.#open) {
			if (item.type === "text" && item.id === this.#text.id) rows.push(fit(this.#prose.open, width));
			if (item.type !== "tool" || item.state === "waits") continue;
			rows.push(fit(toolSpans(item, Date.now()), width));
			const said = item.state === "running" ? oneLine(item.output.trimEnd().split("\n").at(-1) ?? "") : "";
			if (said) rows.push(fit([["quiet", `  ${said}`]], width));
		}
		for (const { text } of this.info?.queued ?? []) rows.push(fit([["quiet", `  waits for its turn: ${oneLine(text)}`]], width));
		return rows;
	}

	#state(): Span[] {
		const { info, following } = this;
		if (!info || !following || rests(info)) return [];
		if (info.state === "waitsForOthers") {
			if (info.jobs.some(({ waits }) => waits)) return [["wait", `${MARKS.waits} a timer waits for your yes: /jobs · `]];
			return [["wait", `${MARKS.waits} `], ["quiet", `waits for ${info.jobs.map(({ title }) => oneLine(title)).join(", ") || "its sub sessions"} · `]];
		}
		const { live } = following;
		const words = !live ? "works" : live.phase === "waiting" ? "waits for the model"
			: live.phase === "reading" ? `reads ${live.toRead ? `${Math.round((100 * live.read) / live.toRead)}% of ${count(live.toRead)}` : ""}`
			: live.phase === "thinking" ? `thinks, ${count(live.written)}` : `writes, ${count(live.written)}`;
		const speed = live && live.speed >= 1 ? ` at ${Math.round(live.speed)}/s` : "";
		return [["good", `${MARKS.works} `], ["", `${words}${speed}${live ? ` · ${seconds(live.time)}` : ""}`], ["quiet", " · Esc stops · "]];
	}

	draw(width: number): Live {
		const now = this.info ?? this.draft;
		const bypass: Span[] = now.asking === "bypass" ? [["wait", "Bypass"]] : this.info?.keptBypass ? [["quiet", this.info.keptBypass === "reading" ? "Bypass, still being read" : "Bypass couldn't be read, so it asks"]] : now.asking === "secure" ? [["good", ["Secure", now.web === false && "no search", now.browser === false && "no browser"].filter(Boolean).join(", ")]] : [["quiet", "Auto"], ...(this.info?.commands ? [["wait", ", commands run"] as Span] : [])];
		const rest = [now.model?.model ?? "", now.thinking && now.thinking !== "default" ? `thinking ${now.thinking}` : "", this.#full].filter(Boolean);
		const status = fit([...this.#state(), ["quiet", `${now.mode === "plan" ? "Plan" : "Act"} · `], ...bypass, ["quiet", rest.map((part) => ` · ${oneLine(part)}`).join("")]], width);
		const asked = this.#ask;
		const rows: string[] = [];
		if (asked) {
			const { ask } = asked.what.item;
			const keys = (text: string) => fit([["wait", `${MARKS.waits} `], ["", text]], width);
			if (ask.type === "approval" && !asked.why) {
				rows.push(keys(this.box.text ? "It asks: send or clear what you are writing, then answer" : `${asked.entered ? "Enter is no yes to this: " : ""}y yes · n no · r no, and why${ask.again === null ? "" : ` · a don't ask again ${honest(ask.again)}`}`));
			} else {
				rows.push(keys(ask.type === "use" ? `${asked.entered ? "Enter is no yes to this: " : ""}y use it this time · n no` : asked.why ? "Why not? It goes to the model. Esc goes back" : ask.type === "secret" ? "Only the vault gets it. Esc: no" : "Your answer, in words or by its number"));
			}
		}
		rows.push(status);
		const box = (asked?.box ?? this.box).draw(width, asked || this.following ? "" : "What is to be done? /help shows what there is");
		return { rows: [...rows, ...box.rows], cursor: [rows.length + box.cursor[0], box.cursor[1]] };
	}

	key(key: Key): void {
		if (key.name !== "interrupt") this.#leaving = 0;
		if (this.#askKey(key)) return this.terminal.draw();
		const working = !rests(this.info);
		if (key.name === "enter") {
			// A backslash at the end is a new line, for terminals that know no other key for it.
			if (this.box.at === this.box.text.length && this.box.text.endsWith("\\")) {
				this.box.key({ name: "back", text: "" });
				this.box.key({ name: "newline", text: "" });
			} else void this.send(this.box.take());
		} else if (key.name === "escape") {
			if (working) void this.stop();
		} else if (key.name === "interrupt") {
			if (working) void this.stop();
			else if (this.box.text) this.box.set("");
			else if (Date.now() - this.#leaving < 2000) this.end();
			else {
				this.#leaving = Date.now();
				this.say("Ctrl+C once more leaves Arbor.");
			}
		} else if (key.name === "endOfInput" && !this.box.text) this.end();
		else if (key.name === "backTab") void this.run(() => this.mode((this.info ?? this.draft).mode === "plan" ? "act" : "plan"));
		else if (key.name === "tab") void this.run(() => this.#complete());
		else if (key.name === "up" && !this.box.text && this.info?.queued.length) void this.run(() => this.#unqueue());
		else this.box.key(key);
		this.terminal.draw();
	}

	stop = () => this.run(async () => this.following && this.program.backend.stop(this.following.id));

	async #unqueue(): Promise<void> {
		const message = await this.program.backend.unqueue(this.following!.id, this.info!.queued.at(-1)!.id);
		if (message && !this.box.text) this.box.set(message.text);
	}

	/** Tab: the rest of a command, or a file after "@". */
	async #complete(): Promise<void> {
		const before = this.box.text.slice(0, this.box.at);
		const command = /^\/(\S*)$/.exec(before);
		const file = /(?:^|\s)@"?([^\s"]*)$/.exec(before);
		if (!command && !file) return;
		const found = command ? await completions(this, command[1])
			: (await this.program.workspace.find(this.folder, file![1], 20)).map((path) => ({ label: path, value: /\s/.test(path) ? `"${path}"` : path }));
		const taken = found.length > 1 ? await choose<string>(this.terminal, command ? "Commands" : "Files", found) : found[0]?.value ?? null;
		if (taken === null || !this.box.text.startsWith(before)) return;
		const from = before.length - (command ? command[1].length : before.length - before.lastIndexOf("@") - 1);
		this.box.text = `${before.slice(0, from)}${taken} ${this.box.text.slice(before.length)}`;
		this.box.at = from + taken.length + 1;
	}
}
