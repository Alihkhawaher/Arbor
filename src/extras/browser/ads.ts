/** Ads are left out: what a page of others wants from the large networks for ads and for watching visitors isn't fetched. */

import type { Setting, SettingValue } from "../../api";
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
	key: "browser.adsShown", page: "Browser", label: "Sites with ads",
	help: "Ads are left in on these sites, for one that doesn't work without them. example.com counts for shop.example.com as well.",
	kind: { type: "list" }, default: [],
}, {
	key: "browser.neverKept", page: "Browser", label: "Sites whose sign-ins aren't kept",
	help: "Arbor offers to keep a sign-in that you type into its browser, but not on these sites.",
	kind: { type: "list" }, default: [],
}];

const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).hostname.replace(/\.$/, "") : "");
const among = (host: string, names: string[]) => names.find((name) => host === name || host.endsWith(`.${name}`));

/** The network whose ad this is, for a page at this address that goes without it. A network's own pages keep what is theirs. */
export function networkOf(url: string, page: string, setting: (key: string) => SettingValue): string | undefined {
	const network = among(hostOf(url), NETWORKS);
	const site = hostOf(page);
	if (!network || isOwn(page) || nearby(page) || /\.(home|intranet|corp|test)$/.test(site) || among(site, [network, ...TOOLS]) || setting("browser.ads") !== true) return;
	const shown = (setting("browser.adsShown") as string[]).map((name) => hostOf(name.includes("://") ? name : `http://${name}`).replace(/^www\./, ""));
	return among(site, shown.filter(Boolean)) ? undefined : network;
}
