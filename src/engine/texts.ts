/** What Arbor says of itself: the guide, and what is new in each version. Both can be read without a model. */

import type { News } from "../api";
import guide from "./texts/guide.md" with { type: "text" };
import news from "./texts/news.md" with { type: "text" };

export const GUIDE: string = guide;

const day = (date: string) => new Date(`${date} UTC`).toISOString().slice(0, 10);

/** The newest version first, each line as Markdown. */
export const NEWS: News[] = news.split(/^## /m).slice(1).map((part) => {
	const [version, date] = part.split("\n", 1)[0].split(" · ");
	const under = (head: string) => (part.split(`**${head}**\n`)[1]?.split(/^\*\*/m)[0] ?? "").split("\n").filter((line) => line.startsWith("- ")).map((line) => line.slice(2));
	return { version, day: day(date), fresh: under("New"), better: under("Better"), fixed: under("Fixed") };
});
