/** Keeps passwords, keys and session cookies out of what the model reads and the memory keeps. */

const HIDDEN = "(hidden)";
/** At the end of a name in any spelling: `accessToken`, `client_secret`, `X-Api-Key`. */
const SECRET = /(^|-)(pass(word|wd|phrase|code)?|pwd|secret|token|(api|access|private|secret)-?key|auth(orization)?|cookie|session(-?id)?|sid|jwt|bearer|credentials?|csrf|xsrf|otp|pin|cvc|cvv|card-?number)(-confirm(ation)?|-?\d)?$/;

export const isSecret = (name: string) => SECRET.test(name.replace(/([a-z\d])([A-Z])/g, "$1-$2").toLowerCase().replace(/[^a-z\d]+/g, "-").replace(/-$/, ""));

export class Hidden {
	/** Passwords typed into a page, in every form in which they can come back. Shorter ones would hide half of a page. */
	private readonly values = new Set<string>();

	learn(value: string): void {
		if (value.length < 4 || value.length > 500) return;
		// A password comes letter by letter: what was known of it goes again.
		for (const known of this.values) if (value.startsWith(known)) this.values.delete(known);
		const coded = encodeURIComponent(value);
		for (const form of [value, coded, coded.replaceAll("%20", "+"), JSON.stringify(value).slice(1, -1), Buffer.from(value).toString("base64")]) this.values.add(form);
	}

	clean(text: string): string {
		for (const value of [...this.values].sort((a, b) => b.length - a.length)) text = text.replaceAll(value, HIDDEN);
		return text
			.replace(/"([^"\\\n]{1,60})"(\s*:\s*)"(?:[^"\\]|\\.)*"/g, (all, name, between) => (isSecret(name) ? `"${name}"${between}"${HIDDEN}"` : all))
			.replace(/([\w.%[\]-]{1,60})=([^&\s"'<>;]+)/g, (all, name) => (isSecret(name) ? `${name}=${HIDDEN}` : all))
			.replace(/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g, HIDDEN)
			.replace(/\b(Bearer|Basic) [\w.~+/=-]{8,}/g, `$1 ${HIDDEN}`);
	}

	header = (name: string, value: string) => `  ${name}: ${isSecret(name) ? HIDDEN : this.clean(value)}`;
}
