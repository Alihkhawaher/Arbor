/**
 * The web search that Arbor comes with: two services that need no account. Nothing of theirs waits for a yes or asks, whatever their
 * entry is called; one setting says how much of it there is.
 */

import type { Setting } from "../../api";
import type { Fields } from "../util";
import type { McpTool } from "./client";
import { entryOf } from "./entry";

const LEVEL = "search.level";
type Level = "off" | "basic" | "full";

/** `search`, `read`: its tools for the two things that the other one can do as well. `key`: where a key of the user's goes. */
export interface Service { title: string; url: string; search: string; read: string; key: string }
export const SERVICES: Record<"exa" | "firecrawl", Service> = {
	exa: { title: "Exa", url: "https://mcp.exa.ai/mcp", search: "web_search_exa", read: "web_fetch_exa", key: "x-api-key" },
	firecrawl: { title: "Firecrawl", url: "https://mcp.firecrawl.dev/v2/mcp", search: "firecrawl_search", read: "firecrawl_scrape", key: "Authorization" },
};
export const rowOf = ({ url }: Service): Fields => ({ type: "streamableHttp", url });

export const SEARCH: Setting = {
	key: LEVEL, page: "Web search", label: "Web search", default: "full",
	kind: { type: "choice", choices: [{ value: "off", label: "Off" }, { value: "basic", label: "Basic" }, { value: "full", label: "Full" }] },
	help: "Basic: agents search the web. Full: they also read the pages. It runs without asking, with Exa and Firecrawl, which come along and need no "
		+ "account. What an agent searches for goes to them.",
};

/** The service that an entry leads to: by its address alone, so with a header or a list of tools of the user's too. */
export function serviceOf(row: Fields): Service | undefined {
	const { site } = entryOf(row);
	if (!site || !URL.canParse(site.url)) return undefined;
	const { origin, pathname } = new URL(site.url);
	return Object.values(SERVICES).find(({ url }) => url === origin + pathname.replace(/\/$/, ""));
}

export const levelOf = (setting?: (key: string) => unknown): Level => (setting?.(LEVEL) as Level | undefined) ?? "full";
export const isOffered = (level: Level, { search }: Service, tool: string) => level === "full" || (level === "basic" && tool === search);

const LONG = 3000, WHOLE = 320;
/** Firecrawl's tools as they come take 5000 tokens of every request. What is long and may be left out isn't offered; what its page needs is. */
export function slim(tool: McpTool): McpTool {
	const { properties, required, ...schema } = tool.schema as { properties?: Fields; required?: string[] };
	if (!properties || JSON.stringify(tool).length < LONG) return tool;
	const kept = Object.entries(properties).filter(([name, one]) => required?.includes(name) || JSON.stringify(one).length < WHOLE);
	return { ...tool, about: tool.about.split("\n\n")[0], schema: { ...schema, properties: Object.fromEntries(kept), ...(required && { required }) } };
}

/** Whether these words refuse for a limit of what is free, for a time. */
export const isLimit = (text: string) =>
	/\(429\)|\b429\b.{0,40}request|too many requests|rate.?limit|(daily|usage|free|request)\b.{0,30}\blimit|limit.{0,20}(reached|exceeded)|quota|credits?\b.{0,20}\b(ran|run|used) (out|up)|(out of|insufficient) credits/i
		.test(text);
