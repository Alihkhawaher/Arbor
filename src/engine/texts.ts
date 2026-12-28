/** What Arbor says of itself: the guide, and what is new in each version. Both can be read without a model. */

import guide from "./texts/guide.md" with { type: "text" };
import news from "./texts/news.md" with { type: "text" };

export const GUIDE: string = guide;

/** The newest first. `text`: what stands under the version's heading, as Markdown. */
export const NEWS = news.split(/^## /m).slice(1).map((part) => {
	const [head, ...lines] = part.split("\n"), [version, date = ""] = head.split(" · ");
	return { version, date, text: lines.join("\n").trim() };
});
