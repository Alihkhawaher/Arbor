/** Ads are left out: what a page of others wants from the large networks for ads and for watching visitors isn't fetched. Before that the own rules count. */

import { OWN, type Setting, type SettingValue } from "../../api";
import { nearby } from "../../net";
import { isOwn } from "../place";
import list from "./ads.txt" with { type: "text" };

const NETWORKS = list.split(/\r?\n/).filter((line) => line && !line.startsWith("#"));

/** Where advertisers and sites look after their ads: previews and reports come from Google's networks. */
const TOOLS = ["ads", "admanager", "adsense", "analytics", "campaignmanager", "displayvideo", "searchads"].map((name) => `${name}.google.com`);

/** What the browser asks Arbor about before it fetches it. It is more than the ads: which ones they are is judged by `networkOf`. */
export const WATCHED = NETWORKS.map((name) => ({ urlPattern: `*${name}*` }));

export const SETTINGS: Setting[] = [{
	key: "browser.ads", page: "Browser", label: "Leave out ads and trackers",
	help: "The browser loads nothing from the big ad networks, so pages come faster and the model doesn't read the ads. Pages of this computer and of your own network are never touched.",
	kind: { type: "switch" }, default: true,
}, {
	key: OWN.ads, page: "Browser", label: "Sites with ads",
	help: "Nothing is left out on these sites, for one that doesn't work without its ads. example.com counts for shop.example.com as well. The page \"Browser\" and the model change this, too.",
	kind: { type: "list" }, default: [],
}, {
	key: "browser.neverKept", page: "Browser", label: "Sites whose sign-ins aren't kept",
	help: "Arbor offers to keep a sign-in that you type into its browser, but not on these sites.",
	kind: { type: "list" }, default: [],
}];

export const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).hostname.replace(/\.$/, "") : "");
const among = (host: string, names: string[]) => names.find((name) => host === name || host.endsWith(`.${name}`));

export type Settings = (key: string) => SettingValue;
/** The sites whose ads are let in, by their names, and what stands in the settings for each. */
export const letIn = (setting: Settings) => (setting(OWN.ads) as string[]).map((entry) => ({ entry, name: hostOf(entry.includes("://") ? entry : `http://${entry}`).replace(/^www\./, "") })).filter(({ name }) => name);
export const isLetIn = (page: string, setting: Settings) => !!among(hostOf(page), letIn(setting).map(({ name }) => name));
/** Whether the list counts on a page at this address: not on the user's own, on those of their network, and where they want none of it. */
export const isGuarded = (page: string, setting: Settings) => !(isOwn(page) || nearby(page) || /\.(home|intranet|corp|test)$/.test(hostOf(page)) || setting("browser.ads") !== true);

/** The network whose ad this is, for a page at this address that goes without it. A network's own pages keep what is theirs. */
export function networkOf(url: string, page: string, setting: Settings): string | undefined {
	const network = among(hostOf(url), NETWORKS);
	return !network || !isGuarded(page, setting) || among(hostOf(page), [network, ...TOOLS]) || isLetIn(page, setting) ? undefined : network;
}
