/**
 * The tools that make pictures, speech and videos and write down what is said, and the list of the models for it. Of what a server
 * says only its models' names stand in a tool's text: that is the beginning of every request. A chat keeps the text that it began
 * with, as another word in it would cost it its cache, and hears of other models at its end.
 */

import { basename, join, relative } from "node:path";
import type { Args, Check, Host, SessionInfo, Tool, ToolContext, ToolResult } from "../../api";
import type { VaultStore } from "../vault/store";
import { clip, type Fields, isFields, say, textOf } from "../util";
import { kindOf, sizeOf } from "./kinds";
import { type Job, Offers, type Who } from "./offers";
import { asksToRead, load, look, pathOf, placeFor, save, SAVING } from "./places";
import { ffmpeg, number, partOf, Reader } from "./read";
import { showTool } from "./show";
import { type Medium, type MediaServer, Refused } from "./server";

export const MADE = "media.folder";
/** What every server hears as it is. */
const HEARD = ["audio/mpeg", "audio/wav", "audio/mp4", "audio/ogg", "audio/flac"];
const LONGEST = 4 * 3600; // Seconds of sound in one call.

interface Work {
	name: string; about: string; title: string;
	does: string; // For the model, when there are others for it.
	needed: string[]; // Its arguments besides the model. The first is what it is about.
	fields: Fields;
	reads(args: Args): string[]; // Files that go to the server.
	/** What it made, or the words it heard. `extra` is in `body` already, with the model. `about`: what the server says of that. */
	run(server: MediaServer, body: Fields, args: Args, context: ToolContext, about: Fields): Promise<Medium[] | string>;
	fallback: string; // A file's name when the words give none.
}

const text = (description: string) => ({ type: "string", description });
const count = { type: "number", description: "How many. 1 if you say nothing." };
const size = text("Such as 1024x1536.");
const saved = {
	extra: { type: "object", description: "Other fields for this model, such as {\"seed\": 7}." },
	path: text("Where to save it in the session's folder. The ending comes by itself. Without it, in the folder for media."),
};

/** The arguments that go to the server as they were given; what it can't do is for the server to say. */
const given = (args: Args, ...names: string[]): Fields => Object.fromEntries(
	names.filter((name) => textOf(args[name])).map((name) => [name, args[name]])
);
const several = ({ n }: Args): Fields => ((number(n) ?? 1) > 1 ? { n: Math.round(number(n) ?? 1) } : {});
const imagesOf = ({ images }: Args): string[] => (Array.isArray(images) ? images : [images]).map(textOf).filter(Boolean);
const wordsIn = (value: unknown): string[] => (Array.isArray(value) ? value.map(textOf).filter(Boolean) : []);

const WORKS: Record<Job, Work> = {
	picture: {
		name: "generate_image", title: "Make a picture", does: "Pictures", fallback: "picture", needed: ["prompt"], reads: () => [],
		about: "Makes a picture from a description and saves it. The user sees it in the chat.",
		fields: {
			prompt: text("What it shows, in detail."), size, quality: text("Such as low or high."),
			background: text("transparent, opaque or auto."), n: count, ...saved,
		},
		run: (server, body, args) => server.pictures({
			...body, prompt: args.prompt, ...given(args, "size", "quality", "background"), ...several(args),
		}),
	},
	change: {
		name: "edit_image", title: "Change a picture", does: "Changing pictures", fallback: "changed", needed: ["prompt", "images"],
		reads: (args) => [...imagesOf(args), textOf(args.mask)].filter(Boolean),
		about: "Changes a picture, or makes one out of several, and saves it as a new file. The old ones stay as they are.",
		fields: {
			prompt: text("What to change, or what to make of them."),
			images: { type: "array", items: { type: "string" }, description: "Files: png, jpg or webp." },
			mask: text("A png as large as the first picture: only what is clear in it is changed."), size, n: count, ...saved,
		},
		async run(server, body, args, context) {
			const images = imagesOf(args);
			if (!images.length) throw new Error("Name at least one picture in images.");
			const read = (path: string) => load(pathOf(context, path), ["image"]);
			// One goes as `image`, which every server knows.
			const files = (await Promise.all(images.map(read))).map(
				(file): [string, Medium] => [images.length > 1 ? "image[]" : "image", file]
			);
			if (textOf(args.mask)) files.push(["mask", await read(textOf(args.mask))]);
			return server.pictures({ ...body, prompt: args.prompt, ...given(args, "size"), ...several(args) }, files);
		},
	},
	speech: {
		name: "generate_speech", title: "Speak", does: "Speech", fallback: "speech", needed: ["text"], reads: () => [],
		about: "Speaks a text and saves the sound. Pass on the voice, language or dialect that the user wants: if the model "
			+ "doesn't have it, the answer says what it has.",
		fields: {
			text: text("What is said."), voice: text("Without it, the model's own."), language: text("Such as en-US or ar-SA."),
			dialect: text("As the model names it."),
			instructions: text("How it is said: tone, accent, pace."), speed: { type: "number", description: "1 is normal." },
			format: text("Such as mp3 or wav."), ...saved,
		},
		async run(server, body, args, _, about) {
			const formats = wordsIn(about.response_formats);
			return [await server.speech({
				...body, input: args.text,
				voice: textOf(args.voice) || textOf(about.default_voice) || wordsIn(about.voices)[0] || "alloy",
				// VS Code plays these three.
				response_format: textOf(args.format) || ["mp3", "flac", "wav"].find((format) => formats.includes(format))
					|| formats[0] || "mp3",
				...given(args, "language", "dialect", "instructions"), ...(number(args.speed) ? { speed: number(args.speed) } : {}),
			})];
		},
	},
	transcript: {
		name: "transcribe_audio", title: "Write down what is said in", does: "Writing down speech", fallback: "", needed: ["path"],
		reads: ({ path }) => [textOf(path)],
		about: "Writes down what is said in a sound or a video, in the language it is said in.",
		fields: {
			path: text("The file."), language: text("The one spoken, such as en or ar."),
			prompt: text("Names and words to expect."),
			from_seconds: { type: "number", description: "Only from here on." },
			to_seconds: { type: "number", description: "Only up to here." },
		},
		async run(server, body, args, context) {
			const path = pathOf(context, textOf(args.path));
			const { type } = look(path, ["audio", "video"]);
			const isPart = args.from_seconds !== undefined || args.to_seconds !== undefined;
			let file: Medium | null = null;
			if (isPart || !HEARD.includes(type)) {
				const tools = ffmpeg(context.host, context.signal);
				try {
					const film = await tools.film(path);
					if (!film.sound) return "It has no sound.";
					const { from, to } = partOf(film, args, basename(path));
					file = {
						type: "audio/mpeg", name: "sound.mp3", bytes: await tools.sound(path, from, Math.min(to - from, LONGEST)),
					};
				} catch (error) {
					if (isPart || context.signal.aborted) throw error;
					// The server may read what ffmpeg doesn't, or there is no ffmpeg.
				}
			}
			const heard = await server.transcript(
				{ ...body, ...given(args, "language", "prompt") }, file ?? await load(path, ["audio", "video"]),
			);
			return heard || "Nothing is said in it.";
		},
	},
	video: {
		name: "generate_video", title: "Make a video", does: "Videos", fallback: "video", needed: ["prompt"],
		reads: ({ image }) => [textOf(image)].filter(Boolean),
		about: "Makes a short video from a description and saves it. It can take minutes. The user can play it in the chat.",
		fields: {
			prompt: text("What happens in it, in detail."), seconds: { type: "number", description: "How long." },
			size: text("Such as 1280x720."),
			image: text("A picture that it starts from."), ...saved,
		},
		async run(server, body, args, context) {
			const start = textOf(args.image) ? await load(pathOf(context, textOf(args.image)), ["image"]) : null;
			const video = await server.video({
				// A text, as OpenAI has it.
				...body, prompt: args.prompt, ...given(args, "size"),
				...(number(args.seconds) ? { seconds: String(number(args.seconds)) } : {}),
				...(
					start ? {
						input_reference: { image_url: `data:${start.type};base64,${Buffer.from(start.bytes).toString("base64")}` },
					} : {}
				),
			});
			return [video];
		},
	},
};

export class MediaTools {
	private readonly offers: Offers;
	private readonly reader: Reader;

	constructor(folder: string, vault: VaultStore) {
		this.offers = new Offers(join(folder, "media-models.json"), vault);
		this.reader = new Reader(join(folder, "media-files"));
	}

	start(host: Host): void {
		this.offers.start(host);
	}

	/** Before a turn's tools are gathered. */
	ready(session: SessionInfo): Promise<void> {
		return this.offers.ready(session);
	}

	renew(what: "providers" | "settings" | "vault"): void {
		this.offers.renew(what);
	}

	stop(): void {
		this.offers.stop();
	}

	makes(session: Who): Job[] {
		return this.offers.known(session);
	}

	/** Reading and showing always; the others when the server has a model for it. */
	tools(session: SessionInfo): Tool[] {
		const jobs = this.offers.jobs(session);
		return [this.reader.tool(), showTool(), ...(jobs.length ? [this.list()] : []), ...jobs.map((job) => this.make(job, session))];
	}

	/** Which models the tools name, a line for each kind of work. Of a chat that knows some, only of the kinds that it has tools for. */
	news(session: SessionInfo, told: string | null): { now: string; says: string } | null {
		const jobs = told === null ? this.offers.jobs(session)
			: (Object.keys(WORKS) as Job[]).filter((job) => told.split("\n").some((line) => line.startsWith(`${WORKS[job].does}: `)));
		const now = jobs.map((job) => `${WORKS[job].does}: ${this.offers.names(session, job) || "none"}`).join("\n");
		return now && now !== told ? { now, says: `The media models are others now than you know of. ${now.replaceAll("\n", ". ")}.` } : null;
	}

	private list(): Tool {
		return {
			name: "list_media_models", kind: "media", outside: true, mostChars: 50_000,
			about: "Lists the models that make pictures, speech and videos or write down speech, as their server describes them "
				+ "now: what each can do, its voices and languages, whether it is loaded, and how long it takes. Look here before "
				+ "you name one: of those that can do it, weigh how good each is against the time. One that isn't loaded has to "
				+ "load first.",
			schema: { type: "object", properties: {}, additionalProperties: false },
			check: () => ({ title: "List the media models", inPlan: true, changes: [] }),
			run: async (_, context) => ({ ok: true, text: await this.offers.list(context.session, context.signal) }),
		};
	}

	private make(job: Job, session: SessionInfo): Tool {
		const { name, about, needed, fields } = WORKS[job];
		const properties = {
			...fields,
			model: text(`The model that does it: ${this.offers.names(session, job) || "see list_media_models"}. What each can do and how long it takes, `
				+ "list_media_models tells. Nobody chooses one for you."),
		};
		return {
			name, about, kind: "media", outside: true, mostChars: 50_000,
			schema: { type: "object", properties, required: [...needed, "model"], additionalProperties: false },
			check: (args, context) => this.check(job, args, context),
			run: (args, context) => this.run(job, args, context),
		};
	}

	private check(job: Job, args: Args, context: ToolContext): Check {
		const { name, title, needed: [first], reads } = WORKS[job];
		const { [first]: words, ...others } = args;
		const isText = job === "transcript";
		const about = clip((isText ? basename(textOf(words)) : textOf(words)).split("\n")[0], 100);
		const rest = Object.entries(others).map(
			([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`
		);
		// It may cost money there, and what goes along is the user's.
		const model = textOf(args.model).trim();
		const where = model && this.offers.where(context.session, model);
		const by = where && ` with ${where}`;
		return {
			title: isText ? `${title} ${about}${by}` : `${title}${by}: ${about}`, detail: [textOf(words), ...rest].join("\n"),
			inPlan: isText || `${name} makes a file, and plan mode only reads. Put it into the plan.`,
			changes: isText ? [] : [this.place(job, args, context)],
			needs: [...asksToRead(context, reads(args)), ...(isText ? [] : [SAVING])],
		};
	}

	private place(job: Job, args: Args, context: ToolContext): string {
		const { fallback, needed: [first] } = WORKS[job];
		return placeFor(
			context, String(context.host.setting(MADE)).trim() || "media", textOf(args.path), textOf(args[first]), fallback,
		);
	}

	private async run(job: Job, args: Args, context: ToolContext): Promise<ToolResult> {
		const { needed, run } = WORKS[job];
		const missing = needed.find((name) => (name === "images" ? !imagesOf(args).length : !textOf(args[name]).trim()));
		if (missing) return { ok: false, text: `Give ${missing} as well.` };
		const { session, signal } = context;
		const named = textOf(args.model).trim();
		const choose = async () => "Name the model that suits best. There "
			+ `are:\n${await this.offers.list(session, signal, job)}`;
		if (!named) return { ok: false, text: await choose() };
		const found = await this.offers.server(session, signal, (line) => context.output(line), named).catch((error: unknown) => {
			if (error instanceof Refused && error.status === 501) return say(error);
			throw error;
		});
		const isOff = (words: string) => ({ ok: false, text: `${words}\nIt is turned off there, so don't try it again now. Tell the user what the server says.` });
		if (typeof found === "string") return isOff(found);
		const { server, model, about } = found;
		// Before anything is made: a wrong place would cost minutes of work.
		const place = job === "transcript" ? "" : this.place(job, args, context);
		let made: Medium[] | string;
		try {
			made = await run(server, { ...extraOf(args), model }, args, context, about ?? {});
		} catch (error) {
			context.signal.throwIfAborted();
			if (error instanceof Refused && error.status === 501) {
				this.offers.turnedOff(found, say(error));
				return isOff(say(error));
			}
			// When it may be the model that is wrong, the answer says which there are.
			const isModel = error instanceof Refused && [400, 404, 422].includes(error.status)
				&& (error.field ? error.field === "model" : error.status === 404 || !about);
			return { ok: false, text: [say(error), isModel && await choose().catch(() => "")].filter(Boolean).join("\n") };
		}
		const by = `Model: ${server.used || model}`;
		if (typeof made === "string") return { ok: true, text: `${made}\n\n${by}` };
		let note = "";
		if (kindOf(made[0].type) === "video") {
			const { video, note: said } = await ffmpeg(context.host, context.signal).playable(made[0]);
			[made, note] = [[video], said];
		}
		const files = save(made, place);
		const lines = files.map(
			(file, at) => `Saved: ${relative(context.session.folder, file)} (${(made as Medium[])[at].type}, `
				+ `${sizeOf((made as Medium[])[at].bytes.length)})`
		);
		return { ok: true, text: [...lines, by, note].filter(Boolean).join("\n"), files };
	}
}

/** Fields of the model's own. Those that Arbor fills in come after them, so they never count. */
function extraOf({ extra }: Args): Fields {
	if (extra === undefined || extra === null || extra === "") return {};
	let read = extra;
	try {
		if (typeof extra === "string") read = JSON.parse(extra); // Some models write an object as a text.
	} catch {
		// Refused below.
	}
	if (!isFields(read)) throw new Error("extra has to be an object, such as {\"seed\": 7}.");
	const { stream, stream_format, partial_images, ...others } = read;
	return others;
}
