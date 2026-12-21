// Fork: an attached picture, sound or video is named for the media tools, not read as text.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadUserFileContent } from "./user-files";

describe("attached files", () => {
	let dir: string;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "arbor-user-files-"));
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	it("names a sound or video file with its full path", async () => {
		const sound = join(dir, "talk.wav");
		writeFileSync(sound, Buffer.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]));
		const note = await loadUserFileContent(sound);
		expect(note).toContain("talk.wav is a sound recording");
		expect(note).toContain(`Its full path is ${sound}.`);
		const video = join(dir, "clip.MP4");
		writeFileSync(video, Buffer.alloc(30 * 1024 * 1024));
		// A large video too: it isn't read.
		expect(await loadUserFileContent(video)).toContain("clip.MP4 is a video");
	});

	it("still reads text, and refuses other binary files", async () => {
		const text = join(dir, "notes.txt");
		writeFileSync(text, "hello");
		expect(await loadUserFileContent(text)).toBe("hello");
		const binary = join(dir, "data.bin");
		writeFileSync(binary, Buffer.from([1, 0, 2]));
		await expect(loadUserFileContent(binary)).rejects.toThrow("binary");
	});
});
