/**
 * `show_visual`: a page or an HTML file as a picture in the chat, for the user. It is loaded as a tab of the browser would load it, but in
 * one that no screen lists and that closes at once. A press on the picture opens the page itself.
 */

import type { Need, Tool, ToolContext, ToolResult } from "../../api";
import { text } from "../args";
import { clip } from "../memory/text";
import { isOwn, type Place } from "../place";
import { address, type Tabs } from "./index";
import type { Page } from "./page";

/** What it shares with the other tools of the browser. */
interface Ways {
	tabs(): Tabs;
	closed(context: ToolContext, url: string): Promise<Place[]>;
	asking(key: string, asks: Place[]): Need[];
	give(key: string, context: ToolContext): void;
	work(context: ToolContext, page: Page, work: () => Promise<ToolResult>): Promise<ToolResult>;
	keep(session: string, jpeg: Buffer): string;
}

export function showTool(ways: Ways): Tool {
	const keyOf = (url: string, { session }: ToolContext) => `${session.id} show ${url}`;
	return {
		name: "show_visual", kind: "browser",
		about: "Shows the user a web page or an HTML file: its picture stands in the chat, and a press opens the page live. Use it for what they should see: "
			+ "a page that you have built, a chart or a drawing that you wrote into an HTML file, a page that they asked for. You get the title and the "
			+ "address, not the picture. To look at a page yourself, use browser_open.",
		schema: {
			type: "object", required: ["url"], additionalProperties: false,
			properties: {
				url: { type: "string", description: "https://example.com, localhost:3000, or a file's path." },
				caption: { type: "string", description: "What the user reads under it. Without it, the page's title." },
			},
		},
		check: async (args, context) => {
			const url = address(text(args, "url"), context.session.folder);
			const places = await ways.closed(context, url);
			// The model sees nothing of a page in the user's network, so only a file outside of the folder asks, as reading it does.
			const asks = context.session.asking === "secure" ? places : places.filter(({ kind }) => kind === "file" || kind === "far");
			return { title: `Show ${clip(url, 150)}`, inPlan: true, changes: [], needs: ways.asking(keyOf(url, context), asks) };
		},
		run: async (args, context) => {
			const url = address(text(args, "url"), context.session.folder);
			ways.give(keyOf(url, context), context);
			const tabs = ways.tabs();
			const page = await tabs.aside(context.session.asking === "secure");
			try {
				return await ways.work(context, page, async () => {
					const status = await page.go(url, context.signal);
					if (page.url === "about:blank" && url !== "about:blank") throw new Error(`${url} is a download and no page, so there is no picture of it.`);
					const { jpeg } = await page.screenshot(null);
					const { title } = page;
					const wrong = isOwn(url) ? page.problems() : [];
					return {
						ok: true, files: [ways.keep(context.session.id, jpeg)], show: { caption: text(args, "caption") || title, url },
						text: [
							`The user sees it in the chat: ${title || "(no title)"}, ${url}${status && status >= 400 ? ` (answered ${status})` : ""}`,
							...(wrong.length ? [`What went wrong on it:\n${wrong.map((line) => `- ${line}`).join("\n")}`] : []),
						].join("\n\n"),
					};
				});
			} finally {
				for (const one of tabs.of(page.owner)) one.close(); // Its windows, too.
			}
		},
	};
}
