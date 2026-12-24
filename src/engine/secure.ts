/** What the choice "Secure" refuses, and nobody is asked: this one place decides. All else is as in Auto. What it is for: `docs/asking.md`. */

import type { Check, SessionInfo, Tool, ToolKind } from "../api";

/** What has none of it, whatever a call says. */
const CLOSED: Partial<Record<ToolKind, string>> = {
	mcp: "MCP servers", connector: "connectors", memory: "the memory, as other projects are in it",
};

/** Why this call is refused, for the model; null: it goes the way of Auto. */
export function refusedBySecure({ asking, web, browser }: SessionInfo, { kind, beyond }: Tool, { needs = [], search }: Check): string | null {
	if (asking !== "secure") return null;
	const off = search ? !web && "web search" : (kind === "web" || kind === "browser") && !browser && "the browser and pages of the web";
	const closed = beyond ?? (off ? `${off}, which the user switched off` : search ? "" : CLOSED[kind]);
	const why = closed ? [`It may not use ${closed}.`] : needs.filter((need) => need.beyond).map((need) => `${need.why}.`);
	if (!why.length) return null;
	return `Refused, and nothing of it was done: the user has set this session to Secure. It works in its own folder only, without the vault, connectors, this computer's servers and its network. ${why.join(" ")} Don't look for a way around it: go on without, or say what you need.`;
}
