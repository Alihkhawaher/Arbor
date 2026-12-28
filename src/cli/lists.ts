/** `arbor sessions`, `arbor providers` and `arbor news`. */

import type { News, SessionInfo } from "../api";
import type { Core } from "./follow";
import { MARKS, seconds } from "./items";
import type { Choice } from "./terminal";
import { columns, cut, inline, oneLine, paint, paintAll } from "./text";

const STATES: Record<SessionInfo["state"], string> = {
	idle: "", working: "works", waitsForYou: "waits for you", waitsForOthers: "waits", failed: "failed",
};

export function sessionChoices(sessions: SessionInfo[], now: number): Choice<string>[] {
	return [...sessions].sort((a, b) => b.updated - a.updated).map((info) => ({
		label: info.title || "Without a name", value: info.id,
		about: [STATES[info.state], now - info.updated < 60_000 ? "now" : `${seconds(now - info.updated).replace(/ (min|h) .*/, " $1")} ago`, info.folder].filter(Boolean).join(" · "),
	}));
}

const pad = (text: string, width: number) => {
	const [[, part] = ["", ""]] = cut([["", oneLine(text)]], width);
	return part + " ".repeat(Math.max(0, width - columns(part)));
};

export async function sessions({ backend }: Core, json: boolean, now = Date.now()): Promise<string> {
	const all = (await backend.sessions()).sort((a, b) => b.updated - a.updated);
	if (json) return JSON.stringify(all, null, "\t");
	if (!all.length) return "There is no session yet.";
	const wide = Math.max(...all.map(({ id }) => id.length));
	const about = new Map(sessionChoices(all, now).map(({ value, about }) => [value, about ?? ""]));
	return all.map((info) => `${paint("good", info.id.padEnd(wide))}  ${pad(info.title, 40)}  ${paint("quiet", oneLine(about.get(info.id)!))}`).join("\n");
}

export async function providers({ backend }: Core, json: boolean): Promise<string> {
	const all = await backend.providers();
	const lists = await Promise.all(all.map((provider) => backend.models(provider.id, false).then((models) => ({ models, problem: "" }), (error: Error) => ({ models: [], problem: error.message }))));
	if (json) return JSON.stringify(all.map((provider, at) => ({ ...provider, models: lists[at].models, problem: lists[at].problem })), null, "\t");
	if (!all.length) return `No provider is set up yet. "arbor providers add" does it.`;
	return all.flatMap((provider, at) => {
		const { models, problem } = lists[at];
		const head = `${paint("strong", oneLine(provider.name))}  ${paint("quiet", `${provider.id}${provider.values.url ? ` · ${oneLine(provider.values.url)}` : ""}`)}`;
		return [head, ...(problem ? [paint("bad", `  ${MARKS.failed} ${oneLine(problem)}`)] : []), ...models.map(({ id }) => `  ${provider.id}/${oneLine(id)}`)];
	}).join("\n");
}

/** The newest at the end, where a terminal stands. */
export const newsText = (all: News[]): string =>
	all.toReversed().map(({ version, day, fresh, better, fixed }) => [
		`${paint("strong", version)}  ${paint("quiet", day)}`,
		...([["New", fresh], ["Better", better], ["Fixed", fixed]] as const).flatMap(([name, lines]) => (lines.length ? [name, ...lines.map((line) => `  - ${paintAll(inline(line, ""))}`)] : [])),
	].join("\n")).join("\n\n");
