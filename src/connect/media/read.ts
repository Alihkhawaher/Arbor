/** `read_media`: shows a model what it takes of a picture, a video or a sound, or has another model tell it about them. */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { Args, Host, ModelInfo, ModelRef, Tool, ToolContext, ToolResult } from "../../api";
import { say, textOf, writeWhole } from "../util";
import { FFMPEG, Ffmpeg, type Film } from "./ffmpeg";
import { endingOf, kindOf } from "./kinds";
import { asksToRead, look, pathOf } from "./places";

/** What every model that sees takes as it is, and up to which size. */
const PLAIN = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const LARGEST_PICTURE = 3 * 1024 * 1024;
const [PICTURE_SIDE, VIDEO_SIDE] = [2048, 1024];
const [PICTURES, MOST_PICTURES] = [8, 24];
const LONGEST_SOUND = 600; // Seconds in one call.
const LARGEST_VIDEO = 20_000_000; // It goes along with every request.
const DAY = 24 * 3600_000;

export const number = (value: unknown): number | null => {
	const read = typeof value === "string" && value.trim() ? Number(value) : value;
	return typeof read === "number" && Number.isFinite(read) ? read : null;
};
export const ffmpeg = (host: Host, signal: AbortSignal) => new Ffmpeg(String(host.setting(FFMPEG)).trim() || "ffmpeg", signal);

/** "01:05", or "1:01:05". */
function clock(seconds: number): string {
	const all = Math.floor(seconds);
	const [hours, ...rest] = [Math.floor(all / 3600), Math.floor(all / 60) % 60, all % 60];
	return [...(hours ? [hours] : []), ...rest.map((part) => String(part).padStart(2, "0"))].join(":");
}

/** The part of a film that a call wants. */
export function partOf(film: Film, args: Args, name: string): { from: number; to: number } {
	const end = film.seconds ?? Number.POSITIVE_INFINITY;
	const from = Math.max(0, number(args.from_seconds) ?? 0);
	const to = Math.min(end, number(args.to_seconds) || end);
	if (from >= to)
		throw new Error(
			`There is nothing from ${clock(from)}${Number.isFinite(to) ? ` to ${clock(to)}` : ""}: ${name} is ${clock(end)} long.`
		);
	return { from, to };
}

/** Who looks: the session's model, or the one that the call names. */
interface Eyes { model: ModelRef | null; name: string; takes: ModelInfo["takes"]; window: number }

export class Reader {
	constructor(private readonly folder: string) {
		// The engine keeps its own copy of what a chat shows.
		for (const name of existsSync(folder) ? readdirSync(folder) : []) {
			const file = join(folder, name);
			if (Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) > DAY) rmSync(file, { force: true });
		}
	}

	tool(): Tool {
		const text = (description: string) => ({ type: "string", description });
		const seconds = (description: string) => ({ type: "number", description });
		return {
			name: "read_media", kind: "read", mostChars: 30_000,
			about: "Shows you a picture, a video or a sound from a file: a video as itself if you can watch one, else as pictures "
				+ "at even times. If you don't take that kind, name a model that does, and it tells you what is there.",
			schema: {
				type: "object", required: ["path"], additionalProperties: false, properties: {
					path: text("The file."), question: text("What you want to know from it."),
					model: text("Another model that looks or listens in your place. Its id, or \"provider/model\"."),
					from_seconds: seconds("Only from here on."), to_seconds: seconds("Only up to here."),
					pictures: {
						type: "number",
						description: `So many pictures of a video, ${MOST_PICTURES} at most, also if you can watch it: they are `
							+ `larger. Without it ${PICTURES}, if you can't.`,
					},
				},
			},
			check: (args, context) => ({
				title: `Look at ${basename(textOf(args.path))}`, detail: textOf(args.question), inPlan: true, changes: [],
				needs: asksToRead(context, [textOf(args.path)]),
			}),
			run: (args, context) => this.read(args, context),
		};
	}

	private async eyes(named: string, { host, session }: ToolContext): Promise<Eyes> {
		const provider = host.providers().find(({ id }) => named.startsWith(`${id}/`))?.id;
		const model = !named ? session.model
			: provider ? { provider, model: named.slice(provider.length + 1) }
				: session.model && { provider: session.model.provider, model: named };
		const list = model ? await host.models(model.provider).catch(() => []) : [];
		const found = list.find(({ id }) => id === model?.model);
		// Where nobody knows, it is tried.
		return {
			model: named ? model : null, name: found?.name ?? named, takes: found ? found.takes : ["image"],
			window: found?.context ?? 0,
		};
	}

	/** Models that take what the session's own doesn't, for the answer that says so. */
	private async others(kinds: ModelInfo["takes"], { host, session }: ToolContext): Promise<string> {
		const own = session.model?.provider;
		const found = await Promise.all(host.providers().map(async ({ id }) => {
			const list = await host.models(id).catch(() => []);
			return list.filter(
				({ takes }) => kinds.some((kind) => takes.includes(kind))
			).map((model) => (id === own ? model.id : `${id}/${model.id}`));
		}));
		const names = found.flat();
		return names.length
			? `These do: ${names.slice(0, 30).join(", ")}${names.length > 30 ? " and more" : ""}. Name one as "model", and it `
				+ `tells you what is there.`
			: "";
	}

	private keep(bytes: Uint8Array, type: string): string {
		const file = join(this.folder, `${createHash("sha256").update(bytes).digest("hex").slice(0, 24)}.${endingOf(type)}`);
		writeWhole(file, bytes);
		return file;
	}

	private async read(args: Args, context: ToolContext): Promise<ToolResult> {
		const path = pathOf(context, textOf(args.path));
		const name = basename(path);
		const { type, size } = look(path, ["image", "video", "audio"]);
		const eyes = await this.eyes(textOf(args.model).trim(), context);
		const tools = ffmpeg(context.host, context.signal);
		const notes: string[] = [];
		const files: string[] = [];
		const isTaken = (kind: ModelInfo["takes"][number]) => eyes.takes.includes(kind);
		const kind = kindOf(type);

		if (kind === "image") {
			if (isTaken("image"))
				files.push(
					PLAIN.includes(type) && size <= LARGEST_PICTURE ? path
						: this.keep(await tools.picture(path, PICTURE_SIDE), "image/jpeg")
				);
			notes.push(`The picture ${name}.`);
		} else {
			const film = await tools.film(path).catch((error) => {
				// Without ffmpeg a whole sound goes as it is.
				if (
					kind === "audio" && isTaken("audio") && ["audio/mpeg", "audio/wav"].includes(type) && size < LARGEST_VIDEO
						&& args.from_seconds === undefined && args.to_seconds === undefined
				) return null;
				throw error;
			});
			if (!film) {
				files.push(path);
				notes.push(`The sound ${name}.`);
			} else {
				const { from, to } = partOf(film, args, name);
				notes.push(
					`${film.picture && kind === "video" ? "The video" : "The sound"} ${name}, `
						+ `${film.seconds === null ? "of unknown length" : `${clock(film.seconds)} long`}.`
				);
				if (film.picture && kind === "video")
					await this.watch({ path, film, from, to, args, eyes, tools, notes, files, context });
				if (film.sound) await this.hear({ path, from, to, eyes, tools, notes, files, isVideo: kind === "video" });
			}
		}
		if (!files.length) {
			const kinds: ModelInfo["takes"] = kind === "image" ? ["image"] : kind === "audio" ? ["audio"] : ["video", "image"];
			const who = eyes.model ? `The model ${eyes.name} doesn't` : "You don't";
			const why = `${who} take ${{ image: "pictures", audio: "sound", video: "videos or pictures" }[kind]}.`;
			return { ok: false, text: [...notes.slice(1), why, await this.others(kinds, context)].filter(Boolean).join("\n") };
		}
		if (!eyes.model) return { ok: true, text: notes.join("\n"), files };
		const question = textOf(args.question) || "Say in detail what is there, with any words in it exactly as they are.";
		const told = await context.host.complete(
			eyes.model, { text: `${notes.join("\n")}\n\n${question}`, files }, context.signal, context.session.id,
		);
		return { ok: true, text: `${notes.join("\n")}\n\n${eyes.name} says:\n${told}` };
	}

	private async watch(all: {
		path: string; film: Film; from: number; to: number; args: Args; eyes: Eyes; tools: Ffmpeg; notes: string[]; files: string[];
		context: ToolContext;
	}): Promise<void> {
		const { path, film, from, to, args, eyes, tools, notes, files, context } = all;
		const wanted = number(args.pictures);
		if (eyes.takes.includes("video") && !wanted && film.width && Number.isFinite(to)) {
			try {
				const { bytes, size } = await tools.copy(path, film, from, to - from, eyes.window, LARGEST_VIDEO);
				files.push(this.keep(bytes, "video/mp4"));
				notes.push(
					`It follows from ${clock(from)} to ${clock(to)}, without sound and as small as ${size}. For small writing `
						+ `ask for a shorter part, or for pictures.`
				);
				return;
			} catch (error) {
				context.signal.throwIfAborted();
				notes.push(`The video itself can't be shown, so there are pictures. ${say(error)}.`);
			}
		}
		if (!eyes.takes.includes("image")) return;
		const count = Math.min(MOST_PICTURES, Math.max(1, Math.round(wanted ?? PICTURES)));
		const times = Number.isFinite(to) ? Array.from(
			{ length: count }, (_, at) => from + ((to - from) * (at + 0.5)) / count,
		) : [from];
		const seen: string[] = [];
		// Two at a time, as each reads the video from its nearest beginning.
		for (let at = 0; at < times.length; at += 2) {
			const some = times.slice(at, at + 2);
			for (const [n, bytes] of (await Promise.all(some.map((time) => tools.picture(path, VIDEO_SIDE, time)))).entries()) {
				if (!bytes.length) continue;
				files.push(this.keep(bytes, "image/jpeg"));
				seen.push(clock(some[n]));
			}
		}
		notes.push(seen.length ? `Pictures from it, in order, at ${seen.join(", ")}.` : "No pictures could be taken from it.");
	}

	private async hear({ path, from, to, eyes, tools, notes, files, isVideo }: {
		path: string; from: number; to: number; eyes: Eyes; tools: Ffmpeg; notes: string[]; files: string[]; isVideo: boolean;
	}): Promise<void> {
		if (!eyes.takes.includes("audio")) {
			notes.push(
				`${isVideo ? "Its sound isn't here. transcribe_audio" : "transcribe_audio"}, where there is such a tool, writes `
					+ `down what is said.`
			);
			return;
		}
		const until = Math.min(to, from + LONGEST_SOUND);
		files.push(this.keep(await tools.sound(path, from, until - from), "audio/mpeg"));
		notes.push(
			`Its sound, from ${clock(from)} to `
				+ `${clock(until)}.${until < to ? ` There is more: call again with from_seconds ${Math.floor(until)}.` : ""}`
		);
	}
}
