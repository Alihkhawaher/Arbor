/** What a file is: by its first bytes, by its name, and which ending it gets. */

/** Empty when the bytes say nothing known. */
export function typeOf(bytes: Uint8Array): string {
	const start = Buffer.from(bytes.subarray(0, 16)).toString("latin1");
	const inside = start.slice(8, 12);
	if (start.startsWith("\x89PNG")) return "image/png";
	if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
	if (start.startsWith("GIF8")) return "image/gif";
	if (start.startsWith("RIFF")) return { WEBP: "image/webp", WAVE: "audio/wav", "AVI ": "video/x-msvideo" }[inside] ?? "";
	if (/^\xff[\xf0\xf1\xf8\xf9]/.test(start)) return "audio/aac";
	if (start.startsWith("ID3") || /^\xff[\xe0-\xff]/.test(start)) return "audio/mpeg";
	if (start.startsWith("OggS")) return "audio/ogg";
	if (start.startsWith("fLaC")) return "audio/flac";
	if (start.startsWith("\x1aE\xdf\xa3")) return "video/webm";
	if (start.slice(4, 8) !== "ftyp") return "";
	return inside.startsWith("M4A") ? "audio/mp4" : inside.startsWith("qt") ? "video/quicktime" : "video/mp4";
}

/** The first ending of a type is the one a new file gets. */
const ENDINGS: Record<string, string> = {
	"image/png": "png", "image/jpeg": "jpg jpeg", "image/webp": "webp", "image/gif": "gif", "image/bmp": "bmp",
	"image/tiff": "tif tiff",
	"image/heic": "heic heif", "image/avif": "avif", "image/svg+xml": "svg",
	"audio/mpeg": "mp3 mpga", "audio/wav": "wav", "audio/mp4": "m4a", "audio/aac": "aac", "audio/flac": "flac",
	"audio/ogg": "ogg oga opus",
	"audio/x-ms-wma": "wma", "audio/amr": "amr", "audio/pcm": "pcm",
	"video/mp4": "mp4 m4v", "video/quicktime": "mov", "video/x-matroska": "mkv", "video/webm": "webm", "video/x-msvideo": "avi",
	"video/mpeg": "mpg mpeg", "video/x-ms-wmv": "wmv", "video/3gpp": "3gp", "video/mp2t": "ts", "video/x-flv": "flv",
};

/** By a file's name; empty when it is no picture, sound or video. */
export function typeByName(name: string): string {
	const ending = /\.(\w+)$/.exec(name)?.[1].toLowerCase() ?? "";
	return Object.keys(ENDINGS).find((type) => ENDINGS[type].split(" ").includes(ending)) ?? "";
}

const OTHER_NAMES: Record<string, string> = {
	"audio/mp3": "audio/mpeg", "audio/x-wav": "audio/wav", "audio/wave": "audio/wav", "audio/opus": "audio/ogg",
};

export const plainType = (type: string) => OTHER_NAMES[type] ?? type;
export const endingOf = (type: string) => ENDINGS[plainType(type)]?.split(" ")[0] ?? "bin";
export const kindOf = (type: string) => type.split("/")[0];

export function sizeOf(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
