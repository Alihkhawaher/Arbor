/** Keeps passwords, keys and session cookies out of what the model reads and the memory keeps. */

const HIDDEN = "(hidden)";
/** At the end of a name in any spelling: `accessToken`, `client_secret`, `X-Api-Key`. */
const SECRET = /(^|-)(pass(word|wd|phrase|code)?|pwd?|secret|token|(api|access|private|secret)-?key|auth(orization)?|cookie|session(-?id)?|sid|jwt|bearer|credentials?|csrf|xsrf|otp|pin|cvc|cvv|card-?number|(verification|security|sms|login|auth(orization)?|one-time|confirm(ation)?|reset|access|recovery|backup|[2m]fa)-?code)(-confirm(ation)?|-?\d)?$/;

export const isSecret = (name: string) => SECRET.test(name.replace(/([a-z\d])([A-Z])/g, "$1-$2").toLowerCase().replace(/[^a-z\d]+/g, "-").replace(/-$/, ""));

/** A bare "code" is mostly one of an error; of a sign-in are those of some digits, and the long ones. */
const hides = (name: string, value: string) => isSecret(name) || (/^code$/i.test(name) && /^(\d{4,10}|(?=.*\d)(?=.*[a-z])\S{10,})$/i.test(value));

export class Hidden {
	/** Passwords typed into a page, in every form in which they can come back. Shorter ones would hide half of a page. */
	private readonly values = new Set<string>();

	learn(value: string): void {
		if (value.length < 4 || value.length > 500) return;
		// A password comes letter by letter: what was known of it goes again.
		for (const known of this.values) if (value.startsWith(known)) this.values.delete(known);
		const coded = encodeURIComponent(value);
		for (const form of [value, coded, coded.replaceAll("%20", "+"), new URLSearchParams({ a: value }).toString().slice(2), JSON.stringify(value).slice(1, -1), Buffer.from(value).toString("base64")]) this.values.add(form);
	}

	/** Without these values alone. */
	strip = (text: string) => [...this.values].sort((a, b) => b.length - a.length).reduce((text, value) => text.replaceAll(value, HIDDEN), text);
	clean(text: string): string {
		return this.strip(text)
			// JSON, also inside of a text, also cut off at its end; numbers too.
			.replace(/(\\?")([^"\\\n]{1,60})\1(\s*:\s*)(?:\1((?:\\\\\\"|(?!\1)(?:\\[^]|[^\\]))*)(?:\1|\\?$)|(-?\d[\w.+-]*))/g, (all, quote, name, between, words, digits) =>
				(hides(name, words ?? digits) ? `${quote}${name}${quote}${between}${quote}${HIDDEN}${quote}` : all))
			.replace(/([\w.%[\]-]{1,60})=([^&\s"'<>;]+)/g, (all, name, value) => (hides(name, value) ? `${name}=${HIDDEN}` : all))
			// A form with files. With an end to all that repeats before the value: the text can be a page's, made to take long.
			.replace(/((?<![^\n])[^\r\n]{0,60}?form-data;(?:[^"\r\n]{0,60}"[^"\r\n]{0,300}";){0,3}?[^"\r\n]{0,60}?\bname="([^"\r\n]{1,200})"[^\r\n]{0,1000}(?:\r?\n[^\r\n]{1,1000}){0,8}\r?\n\r?\n)([^]*?)(?=\r?\n--|$)/g,
				(all, head, name, value) => (hides(name, value) ? head + HIDDEN : all))
			.replace(/(?<![\w-])eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g, HIDDEN)
			.replace(/\b(Bearer|Basic) [\w.~+/=-]{8,}/g, `$1 ${HIDDEN}`);
	}

	header = (name: string, value: string) => `  ${name}: ${isSecret(name) ? HIDDEN : this.clean(value)}`;
}
