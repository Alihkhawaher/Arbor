/** Numbers and times as the page says them. */

/** 850, 1.2k, 66k, 1.2M */
export function short(count: number): string {
	const [value, unit] = count >= 999_500 ? [count / 1e6, "M"] : count >= 1000 ? [count / 1000, "k"] : [count, ""];
	return `${unit && value < 9.95 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)}${unit}`;
}

/** What the user typed for a number of tokens: 120k, 120 (nobody means less than a thousand), 120,000, 1.2M, or a share of the window: 60%. Null: none of these. */
export function tokensOf(text: string, window: number): number | null {
	const [, digits, unit] = /^(\d+(?:\.\d+)?)\s*([km%]?)$/i.exec(text.trim().replace(/,(?=\d{3}(?!\d))/g, "")) ?? [];
	const count = Number(digits) * (unit === "%" ? window / 100 : /m/i.test(unit) ? 1e6 : unit || Number(digits) < 1000 ? 1000 : 1);
	return count > 0 && !(unit === "%" && Number(digits) > 100) ? Math.round(count) : null;
}

const HERE = /^(localhost|127(\.\d+){3}|\[::1\]|.+\.localhost)$/i;
/** The site of an address as people type it, "shop.example/login" too: its whole origin. Null: it is none. */
export function siteOf(typed: string): string | null {
	const text = typed.trim();
	// A browser takes a space into the name of a computer.
	if (/\s/.test(text)) return null;
	try {
		const at = new URL(/^\w+:\/\//.test(text) ? text : `https://${text}`);
		if (!/^https?:$/.test(at.protocol) || !at.hostname || at.username) return null;
		return text.includes("://") || !HERE.test(at.hostname) ? at.origin : at.origin.replace("https:", "http:");
	} catch {
		return null;
	}
}
/** Nobody on the way can read what is sent there. */
export const isSafe = (typed: string): boolean => /^https:/.test(siteOf(typed) ?? "") || HERE.test(new URL(siteOf(typed) ?? "http://none").hostname);

/** 0.1 s, 14 s, 1:10, 2:03:00 */
export function lasted(ms: number): string {
	const seconds = Math.round(ms / 1000);
	if (seconds < 60) return `${ms < 9950 ? Math.max(0.1, ms / 1000).toFixed(1).replace(/\.0$/, "") : seconds} s`;
	const two = (value: number) => String(value).padStart(2, "0");
	const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
	return hours ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}

/** now, 4 min, 2 h, Mon, 12 Dec, 12 Dec 2025 */
export function ago(at: number, now = Date.now()): string {
	const minutes = Math.floor((now - at) / 60_000);
	if (minutes < 1) return "now";
	if (minutes < 60) return `${minutes} min`;
	if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
	const [day, today] = [new Date(at), new Date(now)];
	if (minutes < 6 * 24 * 60) return day.toLocaleDateString("en-GB", { weekday: "short" });
	return dated(day, today);
}
const dated = (day: Date, today: Date) => day.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: day.getFullYear() === today.getFullYear() ? undefined : "numeric" });

/** What is to come: today at 08:00, tomorrow at 08:00, Monday at 08:00, 12 Dec at 08:00 */
export function ahead(at: number, now = Date.now()): string {
	const [day, today] = [new Date(at), new Date(now)];
	const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
	const on = days === 0 ? "today" : days === 1 ? "tomorrow" : days > 1 && days < 7 ? day.toLocaleDateString("en-GB", { weekday: "long" }) : dated(day, today);
	return `${on} at ${day.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

/** What comes next, in few letters: in 38 min, 15:00 within a day, Mon, 12 Dec */
export function soon(at: number, now = Date.now()): string {
	const minutes = Math.max(1, Math.ceil((at - now) / 60_000));
	const [day, today] = [new Date(at), new Date(now)];
	if (minutes < 60) return `in ${minutes} min`;
	if (minutes < 24 * 60) return day.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
	return minutes < 6 * 24 * 60 ? day.toLocaleDateString("en-GB", { weekday: "short" }) : dated(day, today);
}

/** now, 4 min ago, 2 h ago, Mon */
export const since = (at: number): string => ago(at).replace(/ (min|h)$/, "$& ago");

/** 1,260 t/s, 31.9 t/s */
export const speed = (tokens: number): string => `${tokens < 100 ? tokens.toFixed(1) : Math.round(tokens).toLocaleString("en")} t/s`;

/** 340 KB, 1.2 MB */
export const size = (bytes: number): string =>
	bytes < 1024 ** 2 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 ** 2).toFixed(bytes < 1e7 ? 1 : 0)} MB`;

export const money = (dollars: number): string => `$${dollars.toFixed(dollars < 1 ? 3 : 2)}`;

/** 1 file, 3 files */
export const many = (count: number, one: string, more = `${one}s`): string => `${count.toLocaleString("en")} ${count === 1 ? one : more}`;

/** file:///C:/a%20b.png is C:/a b.png, and file://server/a.png is //server/a.png. */
export function pathOf(url: string): string {
	const { host, pathname } = new URL(url);
	const path = decodeURIComponent(pathname);
	return host && host !== "localhost" ? `//${host}${path}` : /^\/[a-z]:/i.test(path) ? path.slice(1) : path;
}

/** Of a strange hand, to be judged: what nobody sees in a text, or what turns it around, stands there by its number. */
export const seen = (text: string): string => text.replace(/[\p{Cf}\p{Zl}\p{Zp}\p{DI}]|(?![\n\t])\p{Cc}/gu, (sign) => `\\u{${sign.codePointAt(0)!.toString(16)}}`);

/** The last part of a path. */
export const nameOf = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
