/** Files that stand on the disk otherwise than git holds them: with CR LF where it has LF, or made by a filter. */

import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import type { Answer } from "./git";

export const names = (answer: Answer) => answer.out.toString().split("\0").filter(Boolean);
type Git = (args: string[], input?: string) => Promise<Answer>;

/** The files in an index with the size that each had on the disk when git last saw it. */
export const indexed = async (git: Git, own: string) => [...(await git(["ls-files", "-s", "-z", "--debug", "--", own])).out.toString()
	.matchAll(/(100\d{3}) (\w{40,}) 0\t([^\0]+)\0[^]*?\n +size: (\d+)\t.*\n/g)].map(([, , id, name, size]) => ({ id, name, size: Number(size) })).filter(({ size }) => size);

/**
 * Of the files in an index as git last saw them, without reading them: `turned` can be made again from git's object, the `odd` ones,
 * with line ends of both kinds or through a filter, only from a copy. The size tells: turned line ends change it.
 */
export async function lookForTurned(git: Git, own: string): Promise<{ turned: string[]; odd: string[] }> {
	const all = await indexed(git, own);
	if (!all.length) return { turned: [], odd: [] };
	const [sizes, filters] = await Promise.all([git(["cat-file", "--batch-check=%(objectsize)"], all.map(({ id }) => `${id}\n`).join("")),
		git(["check-attr", "-z", "--stdin", "filter"], all.map(({ name }) => name).join("\0"))]);
	const sizeOf = sizes.out.toString().split("\n").map(Number);
	const filterOf = names(filters).filter((_, at) => at % 3 === 2);
	const some = all.map((file, at) => ({ ...file, more: file.size - sizeOf[at], filter: /^(?:unspecified|unset|set)$/.test(filterOf[at] ?? "unset") ? "" : filterOf[at] }))
		.filter(({ more, filter }) => more || (filter && filter !== "lfs"));
	const lines = new Map(some.length ? [...(await git(["grep", "--cached", "--no-color", "-c", "-a", "-z", "-e", "", "--", own])).out.toString()
		.matchAll(/([^\0]+)\0(\d+)\n/g)].map(([, name, count]) => [name, Number(count)]) : []);
	const isPlain = ({ name, more, filter }: (typeof some)[number]) => (filter ? filter === "lfs" : more === lines.get(name));
	return { turned: some.filter(isPlain).map(({ name }) => name), odd: some.filter((one) => !isPlain(one)).map(({ name }) => name) };
}

/** What stands for a large file in git: only its own program has the content. */
export const isPointer = (bytes: Buffer) => bytes.length < 1_000 && bytes.toString("latin1").startsWith("version https://git-lfs");
export const withReturns = (bytes: Buffer) => Buffer.from(bytes.toString("latin1").replace(/\r?\n/g, "\r\n"), "latin1");

/** A file as an object of git's: its name, and what is written under it. */
export function objectOf(bytes: Buffer, like: string): { id: string; packed: Buffer } {
	const whole = Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]);
	return { id: createHash(like.length > 40 ? "sha256" : "sha1").update(whole).digest("hex"), packed: deflateSync(whole) };
}
