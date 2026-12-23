/**
 * What needs ffmpeg, which the user installs: pictures and sound out of a video, small copies, and videos that VS Code can play.
 */

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { type Fields, findProgram, isFields, say, textOf } from "../util";
import type { Medium } from "./server";

export const FFMPEG = "media.ffmpeg";
const TIME = 10 * 60_000;
const RATE = 2; // Pictures a second that models look at.
const VIDEO_TOKENS = 32_000; // At most, and never more than a quarter of the model's window.
const PIXELS_PER_TOKEN = 784;
const [SMALLEST, LARGEST] = [256 * 192, 1024 * 576];

/** Only files: what is named as a video can be a playlist that leads elsewhere. */
const QUIET = ["-v", "error", "-protocol_whitelist", "file"];

export interface Film { seconds: number | null; width: number; height: number; picture: string; sound: string; format: string }

export class Ffmpeg {
	constructor(private readonly program: string, private readonly signal: AbortSignal) {}

	/**
	 * ffprobe comes with ffmpeg, in the same folder. Empty: it isn't there, or only named by a path that hangs on the current
	 * folder.
	 */
	private where(tool: "ffmpeg" | "ffprobe"): string {
		const name = basename(this.program).replace(/ffmpeg/i, tool);
		if (/[\\/]/.test(this.program)) return isAbsolute(this.program) ? join(dirname(this.program), name) : "";
		return process.platform === "win32" ? findProgram(name, process.env, "", ".exe") : name;
	}

	private run(args: string[], tool: "ffmpeg" | "ffprobe" = "ffmpeg"): Promise<Buffer> {
		return new Promise((done, fail) => {
			const missing = () => fail(new Error(
				"This needs ffmpeg, which wasn't found. The user can install it, or say in the settings, under Media, where it is."
			));
			const program = this.where(tool);
			if (!program) return missing();
			const options = {
				encoding: "buffer", maxBuffer: 256_000_000, timeout: TIME, windowsHide: true, signal: this.signal,
			} as const;
			execFile(program, args, options, (error, out, errors) => {
				if (!error) return done(out);
				if (error.code === "ENOENT") return missing();
				fail(
					this.signal.aborted ? error : new Error(
						`ffmpeg couldn't do it: ${(errors.toString().trim().split("\n").at(-1) || error.message).slice(0, 300)}`
					)
				);
			});
		});
	}

	/** An MP4 needs a file: its length is written into its beginning at the end. */
	private async made(args: (out: string) => string[]): Promise<Buffer> {
		const folder = await mkdtemp(join(tmpdir(), "arbor-video-"));
		try {
			const out = join(folder, "made.mp4");
			await this.run(["-nostdin", ...QUIET, ...args(out)]);
			return await readFile(out);
		} finally {
			await rm(folder, { recursive: true, force: true }).catch(() => {});
		}
	}

	async film(file: string): Promise<Film> {
		const read = JSON.parse(
			(
				await this.run(
					[
						...QUIET, "-show_entries", "format=duration,format_name:stream=codec_type,codec_name,width,height", "-of",
						"json", file,
					],
					"ffprobe",
				)
			).toString()
		);
		const streams: Fields[] = Array.isArray(read.streams) ? read.streams.filter(isFields) : [];
		const [picture, sound] = ["video", "audio"].map((type) => streams.find((stream) => stream.codec_type === type));
		const seconds = Number(read.format?.duration);
		return {
			seconds: seconds > 0 ? seconds : null, format: textOf(read.format?.format_name),
			width: Number(picture?.width) || 0, height: Number(picture?.height) || 0, picture: textOf(picture?.codec_name),
			sound: textOf(sound?.codec_name),
		};
	}

	/** One picture as a JPEG, no longer than `side`; empty for a time after the last one. */
	picture(file: string, side: number, at?: number): Promise<Buffer> {
		return this.run([
			"-nostdin", ...QUIET, ...(at === undefined ? [] : ["-ss", at.toFixed(3)]), "-i", file, "-frames:v", "1",
			"-vf", `scale='min(${side},iw)':'min(${side},ih)':force_original_aspect_ratio=decrease`, "-c:v", "mjpeg", "-q:v", "4",
			"-f", "image2pipe", "-",
		]);
	}

	/** Speech as a small MP3. */
	sound(file: string, from: number, seconds: number): Promise<Buffer> {
		return this.run([
			"-nostdin", ...QUIET, "-ss", from.toFixed(3), "-t", seconds.toFixed(3), "-i", file, "-vn", "-ac", "1", "-ar", "16000",
			"-b:a", "48k", "-f", "mp3", "-",
		]);
	}

	/** A copy without sound for a model that watches videos, with as many pixels as its window has room for. */
	async copy(
		file: string, film: Film, from: number, seconds: number, window: number, most: number,
	): Promise<{ bytes: Buffer; size: string }> {
		const pictures = Math.max(1, Math.ceil(seconds * RATE));
		const tokens = Math.min(VIDEO_TOKENS, (window || 128_000) / 4);
		const own = film.width * film.height;
		const wanted = Math.min(own, Math.max(SMALLEST, Math.min(LARGEST, (tokens / pictures) * PIXELS_PER_TOKEN)));
		for (let share = Math.sqrt(wanted / own), turn = 0; turn < 5; turn++, share *= 0.7) {
			const [width, height] = [film.width, film.height].map((side) => Math.max(2, 2 * Math.round((side * share) / 2)));
			const [long, short] = [Math.max(width, height), Math.min(width, height)];
			// One held upright comes turned, so its sides may be the other way round than they were read.
			const size = `scale='if(gte(iw,ih),${long},${short})':'if(gte(iw,ih),${short},${long})'`;
			const bytes = await this.made((out) => [
				"-ss", from.toFixed(3), "-t", seconds.toFixed(3), "-i", file, "-an", "-sn", "-dn", "-vf", `fps=${RATE},${size}`,
				"-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out,
			]);
			if (bytes.length <= most) return { bytes, size: `${width}x${height}` };
		}
		throw new Error("Even a small copy of this is too large. Ask for a shorter part");
	}

	/** VS Code plays MP4 with H.264, and of sound MP3 and FLAC only: anything else is turned into that, if ffmpeg is there. */
	async playable(video: Medium): Promise<{ video: Medium; note: string }> {
		const folder = await mkdtemp(join(tmpdir(), "arbor-video-"));
		try {
			const file = join(folder, "made");
			await writeFile(file, video.bytes);
			const { format, picture, sound } = await this.film(file);
			const isFine = format.includes("mp4") && video.type === "video/mp4" && picture === "h264";
			if (isFine && ["", "mp3", "flac"].includes(sound)) return { video, note: "" };
			const how = isFine ? ["-c:v", "copy"] : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"];
			const bytes = await this.made(
				(out) => ["-i", file, ...how, "-c:a", "libmp3lame", "-b:a", "160k", "-movflags", "+faststart", out]
			);
			const was = [picture, sound].filter(Boolean).join(" and ");
			return {
				video: { ...video, bytes, type: "video/mp4" },
				note: `The server sent ${was}. It was turned into ${isFine ? "MP3 sound" : "H.264 and MP3"}, which VS Code plays.`,
			};
		} catch (error) {
			if (this.signal.aborted) throw error;
			return { video, note: `It was saved as the server sent it, and may not play in the chat: ${say(error)}` };
		} finally {
			await rm(folder, { recursive: true, force: true }).catch(() => {});
		}
	}
}
