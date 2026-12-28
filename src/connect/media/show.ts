/** `show_media`: files of the disk in the chat, for the user alone. */

import { basename } from "node:path";
import { statSync } from "node:fs";
import type { Args, Tool } from "../../api";
import { clip, textOf } from "../util";
import { kindOf, typeByName } from "./kinds";
import { asksToShow, pathOf } from "./places";

const pathsOf = ({ paths }: Args): string[] => [...new Set((Array.isArray(paths) ? paths : [paths]).map(textOf).filter((path) => path.trim()))];
const isShown = (path: string) => /\.pdf$/i.test(path) || ["image", "video", "audio"].includes(kindOf(typeByName(path)));

export const showTool = (): Tool => ({
	name: "show_media", kind: "media",
	about: "Shows the user pictures, videos, sounds and PDFs that are on this computer: they stand in the chat, to look at or to play. You get their names "
		+ "alone, nothing of what is in them. To look at one yourself, use read_media.",
	schema: {
		type: "object", required: ["paths"], additionalProperties: false,
		properties: {
			paths: { type: "array", items: { type: "string" }, description: "The files." },
			caption: { type: "string", description: "What the user reads under them." },
		},
	},
	check: (args, context) => {
		const names = pathsOf(args).map((path) => basename(path));
		return { title: `Show ${clip(names.join(", "), 150)}`, inPlan: true, changes: [], needs: asksToShow(context, pathsOf(args)) };
	},
	run: async (args, context) => {
		const files = pathsOf(args).map((path) => pathOf(context, path));
		if (!files.length) return { ok: false, text: "Give at least one file in paths." };
		const other = files.find((path) => !isShown(path));
		if (other) return { ok: false, text: `${basename(other)} is no picture, video, sound or PDF. For an HTML file there is show_visual.` };
		const missing = files.find((path) => !statSync(path, { throwIfNoEntry: false })?.isFile());
		if (missing) return { ok: false, text: `There is no file ${missing}.` };
		return { ok: true, text: `The user sees in the chat: ${files.map((path) => basename(path)).join(", ")}`, files, show: { caption: textOf(args.caption).trim() } };
	},
});
