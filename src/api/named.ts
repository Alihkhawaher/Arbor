/** Which model is meant by the name that a user or another model writes for it: the same in every surface. */

import type { ModelInfo, ModelRef } from "./models";

/** "Opus 5.5" and "claude-opus-5-5" have the same pieces but for one: opus, 5, 5. */
const piecesOf = (name: string) => name.toLowerCase().match(/\p{L}+|\d+/gu) ?? [];

/** How well a name fits, 0 at best; null when it doesn't. A date behind it is no other version, a short number is: "Opus 5" and "Opus 5.5". */
function fit(wanted: string[], name: string): number | null {
	const has = piecesOf(name);
	const places = has.flatMap((_, at) => (wanted.every((piece, n) => has[at + n] === piece) ? [at + wanted.length] : []));
	if (!places.length) return null;
	const own = piecesOf(name.replace(/.*\//, "")); // Without its maker, as in "anthropic/claude-opus-5-5".
	if (wanted.length === has.length || own.join(" ") === wanted.join(" ")) return 0;
	return Math.min(...places.map((end) => (end === has.length ? 1 : /^\d{1,3}$/.test(has[end]) ? 3 : 2)));
}

/**
 * The models meant by "provider/model" or by a name alone, among those that the providers offer: one, or all that fit equally well.
 * An id as it is written goes before everything else. Who names a provider gets none of another.
 */
export function modelsNamed(words: string, offered: { provider: string; models: Pick<ModelInfo, "id" | "name">[] }[]): ModelRef[] {
	const look = (text: string, among: typeof offered) => {
		const wanted = piecesOf(text);
		const found = !wanted.length ? [] : among.flatMap(({ provider, models }) => models.flatMap(({ id, name }) => {
			const fits = [fit(wanted, id), fit(wanted, name)].filter((one) => one !== null);
			return id === text ? [{ ref: { provider, model: id }, rank: -1 }] : fits.length ? [{ ref: { provider, model: id }, rank: Math.min(...fits) }] : [];
		}));
		const best = Math.min(...found.map(({ rank }) => rank));
		return found.filter(({ rank }) => rank === best).map(({ ref }) => ref);
	};
	const text = words.trim();
	const own = offered.find(({ provider }) => text.startsWith(`${provider}/`));
	return own ? look(text.slice(own.provider.length + 1), [own]) : look(text, offered);
}
