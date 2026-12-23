import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";

const MAX_USER_FILE_BYTES = 20 * 1_000 * 1_024;

/** Arbor: attached files that are pictures, sound or video, which aren't read as text. */
const MEDIA_FILES: Record<string, string> = {
	".png": "picture",
	".jpg": "picture",
	".jpeg": "picture",
	".gif": "picture",
	".webp": "picture",
	".bmp": "picture",
	".mp3": "sound recording",
	".wav": "sound recording",
	".m4a": "sound recording",
	".ogg": "sound recording",
	".opus": "sound recording",
	".flac": "sound recording",
	".aac": "sound recording",
	".mp4": "video",
	".mov": "video",
	".mkv": "video",
	".webm": "video",
	".avi": "video",
};

export async function loadUserFileContent(path: string): Promise<string> {
	const fileStat = await stat(path);
	if (!fileStat.isFile()) {
		throw new Error("Path is not a file");
	}
	// Arbor: a picture, sound or video is named, so a tool that reads media can read it, by its full path.
	const kind = MEDIA_FILES[extname(path).toLowerCase()];
	if (kind) {
		return `[${basename(path)} is a ${kind} (${Math.ceil(fileStat.size / 1024)} KB), not text. Its full path is ${path}. Read it with a tool that reads media, if you have one.]`;
	}
	if (fileStat.size > MAX_USER_FILE_BYTES) {
		throw new Error("File is too large to read into context.");
	}
	const content = await readFile(path, "utf8");
	if (content.includes("\u0000")) {
		throw new Error("Cannot read binary file into context.");
	}
	return content;
}
