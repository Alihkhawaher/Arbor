/** What a secret or a person's data looks like, whoever it belongs to. What is known to be an example is none. */

import { isCommon, isMadeUp, isRandom } from "../../api";

export interface Hit {
	from: number; to: number;
	what: string;
	personal: boolean; // It tells who somebody is or how to reach them. Else it opens something, or pays.
}

/** Keys that say themselves whose they are, one in a line: what it is, then its shape. */
const KEYS = String.raw`
an AWS key: \b(?:AKIA|ASIA|ABIA|ACCA)[A-Z2-7]{16}\b
a GitHub token: \b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_\w{60,255})\b
a GitLab token: \bgl(?:pat|dt|rt|cbt|ptt|soat)-[\w-]{20,}
an Anthropic key: \bsk-ant-[\w-]{32,}
an OpenRouter key: \bsk-or-v1-[\da-f]{64}\b
an API key: \bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9][\w-]{31,}
a Google key: \b(?:AIza[\w-]{35}|ya29\.[\w-]{30,}|GOCSPX-[\w-]{28})
a Slack token: \b(?:xox[abeoprs]|xapp-\d)-[\w-]{20,}
a Slack webhook: \bhooks\.slack\.com/(?:services|workflows)/[\w/]{30,}
a Discord webhook: \bdiscord(?:app)?\.com/api/webhooks/\d{15,}/[\w-]{50,}
a Discord token: \b[MNO][\w-]{23,27}\.[\w-]{6}\.[\w-]{27,}
a Telegram bot's token: \b\d{8,10}:AA[\w-]{33}\b
a Stripe key: \b(?:[sr]k_live_[A-Za-z0-9]{20,}|whsec_[A-Za-z0-9+/]{32,})
an npm token: \bnpm_[A-Za-z0-9]{36}\b
a PyPI token: \bpypi-AgE[\w-]{50,}
a crates.io token: \bcio[A-Za-z0-9]{32}\b
a NuGet key: \boy2[a-z0-9]{43}\b
a Hugging Face token: \bhf_[A-Za-z0-9]{34}\b
a SendGrid key: \bSG\.[\w-]{22}\.[\w-]{43}
a Twilio key: \bSK[\da-f]{32}\b
a Mailgun key: \bkey-[\da-f]{32}\b
a Brevo key: \bxkeysib-[\da-f]{64}-\w{16}\b
a DigitalOcean token: \bdo[opr]_v1_[\da-f]{64}\b
a Shopify token: \bshp(?:at|ca|pa|ss)_[\da-fA-F]{32}\b
a Databricks token: \bdapi[\da-f]{32}\b
a Firecrawl key: \bfc-[\da-f]{32}\b
a Groq key: \bgsk_[A-Za-z0-9]{52}\b
an xAI key: \bxai-[A-Za-z0-9]{80}\b
a Perplexity key: \bpplx-[A-Za-z0-9]{48}\b
a Linear key: \blin_api_[A-Za-z0-9]{40}\b
a Notion token: \b(?:ntn_[A-Za-z0-9]{46}|secret_[A-Za-z0-9]{43})\b
a Postman key: \bPMAK-[\da-f]{24}-[\da-f]{34}\b
a Supabase token: \bsbp_[\da-f]{40}\b
a Vault token: \bhvs\.[\w-]{24,}
a Docker token: \bdckr_pat_[\w-]{27}
an Azure key: \bAccountKey=[A-Za-z0-9+/]{86}==|\b[\w~.-]{3}8Q~[\w~.-]{34}
a signed web token: \beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{20,}
`.trim().split("\n").map((line): [string, RegExp] => {
	const at = line.indexOf(": ");
	return [line.slice(0, at), new RegExp(line.slice(at + 2), "g")];
});

// The key itself has to follow: code that reads such a file has the first line, too.
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ ){0,3}PRIVATE KEY(?: BLOCK)?-----(?:\\[nr]|[^\w/\\]|[A-Z][\w-]{2,30}: [^\r\n]*){1,80}?[A-Za-z0-9+/=]{40}|PuTTY-User-Key-File-\d: [\w-]+/g;
const KEY_ENDS = /-----END [A-Z0-9 ]{3,40}-----|Private-MAC: \w+/;
const LONGEST_KEY = 20_000;
const IN_ADDRESS = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"'<>`]{0,80}:([^\s/@"'<>`]{3,120})@[\w.[-]/dgi;
const GIVEN = /(pass(?:word|wd|phrase|code)?|pwd|secret|api[_-]?key|access[_-]?key|private[_-]?key|token|credentials?)["'\]]{0,2}[ \t]{0,4}(?::[ \t]*[\w<>&?]+[ \t]*)?(?::=|=>|=|:)[ \t]{0,4}(?:["'`]([^"'`\s]{6,200})["'`]|([^\s"'`,;(){}[\]<>$]{8,200}))/dgi;
const TOLD = /(?:\b(?:password|passwort|passcode|passphrase|pin)|كلمة المرور|كلمة السر|الرقم السري)(?: (?:for|of) [\w .-]{1,40}?)?[ \t]*(?:is|was|=|:|->|هي|هو)[ \t]*["'`*]{0,2}([^\s"'`*]{4,80})/dgi;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g;
const CARD = /\b[2-6]\d{3}([ -]?)\d{4}[ -]?\d{4}[ -]?\d{4}\b|\b3[47]\d{2}[ -]?\d{6}[ -]?\d{5}\b/g;
const SOCIAL = /\b(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g;
const IDENTITY = /(?:\b(?:national id|identity (?:number|no|card)|iqama|passport|ssn|social security|personalausweis|tax id)|هوية|إقامة|اقامة|جواز)[^\r\n\d]{0,24}\b([A-Z]{0,2}\d{6,12})\b/dgi;
const MAIL = /\b([a-z0-9][a-z0-9._%+-]{0,63})@((?:[a-z0-9-]{1,63}\.)+([a-z]{2,24}))\b/gi;
const HOME = /(?:(?:\b[A-Za-z]:|\/mnt\/[a-z]|\/[a-z])?(?:\\{1,4}|\/{1,2})(?:Users|Documents and Settings)(?:\\{1,4}|\/{1,2})|\/home\/)([^\\/\s"'`<>|:*?$%{}[\]();,&]{1,64})/dg;
const PHONES: [RegExp, least: number][] = [
	[/(\+[1-9]\d{0,2}(?:[ .-]?\(?\d{1,4}\)?){2,5})/dg, 9],
	[/(\(\d{3}\) ?\d{3}[ .-]\d{4}\b|\b\d{3}-\d{3}-\d{4}\b|\b05\d(?:[ -]?\d{3}[ -]?\d{4}|\d{7}|(?:[ -]\d{2,3}){3})\b)/dg, 10],
	[/(?:\b(?:phone|tel|telephone|mobile|cell|whatsapp|fax|handy|telefon)|هاتف|جوال|موبايل)[^\w\r\n]{0,3}(?: ?(?:no|number|nr)\.?)?[^\w\r\n+(]{0,4}(\(?\d[\d ()./-]{5,18}\d)/dgi, 7],
];
const INNER = /\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b/g;
const INNER_NAME = /(?::\/\/|\\\\|@)((?:[a-z0-9-]{1,63}\.)+(?:local|lan|intra|intranet|corp|home\.arpa))\b/dgi;
const OF_AN_AUTHOR = /copyright|\(c\)|author|maintain|contribut|licen[sc]e|signed-off|©/i;

const set = (words: string) => new Set(words.split(" "));
/** Before the @: an address of a service, or no person's. */
const NOBODY = set("noreply no-reply donotreply do-not-reply git hg example user username name someone somebody you me test tester foo bar john john.doe jane jane.doe mailer-daemon root");
/** Everybody is meant to write to these. */
const FOR_ALL = set("info support contact hello help security admin webmaster postmaster sales legal privacy abuse team office press billing feedback opensource conduct");
const NO_HOST = /(?:^|\.)(?:example\.(?:com|org|net)|(?:my|your)?(?:domain|company)\.com|(?:acme|foo|bar|test|email|mail|host|server)\.com|noreply\.github\.com|localhost\.localdomain)$/;
/** What stands behind the last dot of a file or a package. */
const NO_END = set("example test invalid localhost local png jpg jpeg gif svg webp ico css scss js mjs cjs ts tsx jsx json html py rs go java so dll service socket timer target yml yaml");
/** Folders of nobody in particular, and those of examples. */
const NO_HOME = set("user users username user_name user-name yourname name you me myself myuser runner runneradmin ubuntu debian node vscode app dev developer admin administrator root "
	+ "public default shared all someone somebody john jane alice bob demo test build builder circleci travis git www linuxbrew coder gitpod pi vagrant ec2-user index page dashboard "
	+ "docker jenkins codespace foo");
const CARDS_OF_TESTS = set("4242424242424242 4111111111111111 4012888888881881 4000056655665556 5555555555554444 5105105105105100 2223003122003222 378282246310005 371449635398431 6011111111111117");
const IBANS_OF_PAGES = set("DE89370400440532013000 DE91100000000123456789 GB82WEST12345698765432 GB29NWBK60161331926819 GB33BUKB20201555555555 FR1420041010050500013M02606 SA0380000000608010167519 NL91ABNA0417164300");
const SOCIALS_OF_PAGES = set("078-05-1120 123-45-6789 219-09-9999");
/** The last number of an address that every router and every manual has. */
const OF_MANUALS = set("0 1 2 3 5 10 50 100 200 254 255");

/** Where a part of a match stands. */
const partAt = ({ indices }: { indices?: ([number, number] | undefined)[] }, part: number) => indices![part] as [number, number];
const digitsOf = (text: string) => text.replace(/\D/g, "");
/** From the right each second digit of a card counts twice. */
const addsUp = (digits: string) => [...digits].reverse().reduce((sum, digit, at) => {
	const one = Number(digit) * (at % 2 ? 2 : 1);
	return sum + (one > 9 ? one - 9 : one);
}, 0) % 10 === 0;
/** With its first four signs at the end, and letters as 10 to 35, the rest by 97 is 1. */
const isIban = (iban: string) => iban.length >= 15 && iban.length <= 34
	&& [...iban.slice(4) + iban.slice(0, 4)].reduce((left, sign) => Number(`${left}${Number.parseInt(sign, 36)}`) % 97, 0) === 1;
/** Digits that somebody typed as an example. */
function isRow(digits: string): boolean {
	const steps = [...digits].slice(1).map((digit, at) => Number(digit) - Number(digits[at]));
	const most = Math.max(4, digits.length - 4);
	return new Set(digits).size < 3 || [1, -1, 0].some((step) => steps.filter((one) => one === step).length >= most);
}
/** No part of a longer number or word: `1-078-…`, `0.078-…`. */
const isAlone = (text: string, from: number, to: number) => !/[\p{L}\p{N}_.+/-]/u.test(text[from - 1] ?? "") && !/^(?:[\p{L}\p{N}_]|[-.+/]\d)/u.test(text.slice(to, to + 2));

export class Hits {
	readonly all: Hit[] = [];

	constructor(readonly text: string) {}

	/** What was found first stays: the vault knows more of it than its shape. */
	add(from: number, to: number, what: string, personal = false): void {
		if (this.all.every((one) => one.to <= from || to <= one.from)) this.all.push({ from, to, what, personal });
	}
}

/** `toSomebody`: it is a message, where a name says more than in a file, in which others stand by right. */
export function findShapes(hits: Hits, toSomebody: boolean): void {
	findKeys(hits);
	findGiven(hits, toSomebody);
	findNumbers(hits);
	findPersons(hits, toSomebody);
	findPlaces(hits);
}

export function findKeys(hits: Hits): void {
	const { text } = hits;
	for (const [what, shape] of KEYS) for (const { 0: key, index } of text.matchAll(shape)) {
		// A name in small letters begins like a key, too: `sk-button-with-a-very-long-name-indeed`.
		if (key.startsWith("eyJ") || (/\d/.test(key) && !isMadeUp(key) && new Set(key).size > 5)) hits.add(index, index + key.length, what);
	}
	for (const { 0: { length }, index } of text.matchAll(PRIVATE_KEY)) {
		const rest = text.slice(index + length, index + length + LONGEST_KEY); // To its end: the whole of it is the secret.
		const end = KEY_ENDS.exec(rest);
		hits.add(index, index + length + (end ? end.index + end[0].length : 0), "a private key");
	}
}

/** What stands where a password stands, and looks like one. */
function findGiven(hits: Hits, toSomebody: boolean): void {
	const { text } = hits;
	const isShown = (word: string) => isCommon(word) || isMadeUp(word) || /^(?:pass|pw|pwd)$/i.test(word);
	for (const found of text.matchAll(IN_ADDRESS)) {
		const [word, [from, to]] = [found[1], partAt(found, 1)];
		if (!/^[$%{[*]/.test(word) && !isShown(word)) hits.add(from, to, "a password in an address");
	}
	for (const found of text.matchAll(GIVEN)) {
		const [, name, quoted, bare] = found;
		const [from, to] = partAt(found, quoted === undefined ? 3 : 2);
		// `token = getToken2(`, `secret: env.KEY_2[`
		if ((quoted !== undefined || !/[([{$<]/.test(text[to] ?? "")) && isRandom(quoted ?? bare) && !isMadeUp(quoted ?? bare)) hits.add(from, to, /^(?:pass|pwd)/i.test(name) ? "a password" : "a key");
	}
	if (!toSomebody) return;
	for (const found of text.matchAll(TOLD)) {
		const [from] = partAt(found, 1);
		const word = found[1].replace(/[.,;:!?)]+$/, "");
		const isCode = /^[A-Za-z_][\w.]*[([{]|::|^[$<{]/.test(word);
		const isPassword = /^\d{4,8}$/.test(word) || (/[a-z]/i.test(word) && /[^a-z\-'._:,\u0080-\uffff]/i.test(word));
		if (word.length > 3 && isPassword && !isCode && !isShown(word)) hits.add(from, from + word.length, "a password");
	}
}

/** Money and papers: each has a sum, or a word that says what it is. */
function findNumbers(hits: Hits): void {
	const { text } = hits;
	for (const { 0: iban, index } of text.matchAll(IBAN)) {
		const plain = iban.replaceAll(" ", "");
		if (isIban(plain) && !IBANS_OF_PAGES.has(plain)) hits.add(index, index + iban.length, "an IBAN");
	}
	for (const { 0: card, index } of text.matchAll(CARD)) {
		const digits = digitsOf(card);
		// One in ten long numbers adds up by chance.
		const isMeant = card.length > digits.length || /card|visa|master|amex|\bpan\b|بطاقة/i.test(text.slice(Math.max(0, index - 40), index));
		if (isMeant && addsUp(digits) && !CARDS_OF_TESTS.has(digits)) hits.add(index, index + card.length, "a card's number");
	}
	for (const { 0: { length }, index } of text.matchAll(SOCIAL)) {
		if (!SOCIALS_OF_PAGES.has(text.slice(index, index + length)) && isAlone(text, index, index + length)) hits.add(index, index + length, "a social security number");
	}
	for (const found of text.matchAll(IDENTITY)) if (!isRow(digitsOf(found[1]))) hits.add(...partAt(found, 1), "an identity number");
}

function findPersons(hits: Hits, toSomebody: boolean): void {
	const { text } = hits;
	for (const { 0: mail, 1: who, 2: host, 3: end, index } of text.matchAll(MAIL)) {
		const [name, to] = [who.toLowerCase(), index + mail.length];
		// `https://$USER@shop.example`, `git clone deploy@shop.example:hats`
		const isNone = NOBODY.has(name) || NO_END.has(end.toLowerCase()) || NO_HOST.test(host.toLowerCase()) || /[$%{}]/.test(text[index - 1] ?? "") || /^:[a-z]/i.test(text.slice(to, to + 2));
		const line = text.slice(Math.max(text.lastIndexOf("\n", index) + 1, index - 200), index);
		if (!isNone && (toSomebody || !(FOR_ALL.has(name) || OF_AN_AUTHOR.test(line)))) hits.add(index, to, "a mail address", true);
	}
	for (const [shape, least] of PHONES) for (const found of text.matchAll(shape)) {
		const [from, to] = partAt(found, 1);
		const digits = digitsOf(found[1]);
		// American films have 555-01…, and nobody answers.
		if (digits.length >= least && digits.length < 16 && !isRow(digits) && !/555\d{4}$/.test(digits) && isAlone(text, from, to)) hits.add(from, to, "a telephone number", true);
	}
}

function findPlaces(hits: Hits): void {
	const { text } = hits;
	for (const found of text.matchAll(HOME)) {
		const { 0: all, 1: name, index } = found;
		const goesOn = /[\\/]/.test(text[index + all.length] ?? "");
		const word = name.replace(/\.+$/, "").toLowerCase();
		// `https://shop.example/home/products`, `src/home/index`
		const isOfPath = /[\p{L}\p{N}_.~*}]/u.test(text[index - 1] ?? "");
		const isNobody = !word || NO_HOME.has(word) || isMadeUp(word) || (word.includes(".") && !goesOn);
		if (!isOfPath && !isNobody && (goesOn || !all.startsWith("/home/"))) hits.add(...partAt(found, 1), "a folder with a person's name", true);
	}
	for (const { 0: address, index } of text.matchAll(INNER)) {
		const parts = address.split(".");
		const isOfManuals = OF_MANUALS.has(parts[3]) || /^\/\d/.test(text.slice(index + address.length, index + address.length + 2));
		const isPart = /[\w.]/.test(text[index - 1] ?? "") || /^\.\d/.test(text.slice(index + address.length, index + address.length + 2)); // Of a version, of a longer number.
		if (parts.every((part) => Number(part) < 256) && !isOfManuals && !isPart) hits.add(index, index + address.length, "an address inside a network", true);
	}
	for (const found of text.matchAll(INNER_NAME)) {
		if (!/cluster\.local|docker/i.test(found[1]) && !isMadeUp(found[1])) hits.add(...partAt(found, 1), "a server inside a network", true);
	}
}

/** What a file is that has no business in public, by its name alone. */
export function badFile(path: string): string | null {
	const all = path.toLowerCase();
	const name = all.slice(all.lastIndexOf("/") + 1);
	if (/example|sample|template|dist|defaults/.test(name)) return null;
	const isOfTest = /(?:^|\/)(?:tests?|testdata|fixtures|__tests__)\//.test(all);
	if (/^\.env(?:\.(?!test$|ci$).+)?$/.test(name)) return "a file of settings with keys";
	if (/^id_(?:rsa|dsa|ecdsa|ed25519)$/.test(name) || (!isOfTest && /\.(?:pfx|p12|jks|keystore|ppk)$/.test(name))) return "a private key";
	if (/^(?:vault\.(?:json|db)|[._]netrc|\.git-credentials|\.pgpass|\.htpasswd)$|\.(?:kdbx?|1pux|agilekeychain|keychain-db|psafe3)$/.test(name)) return "a file that keeps passwords";
	if (/^(?:\.(?:bash|zsh)_history|consolehost_history\.txt)$/.test(name)) return "a list of typed commands";
	if (!isOfTest && /\.(?:sqlite3?|db3?|mdf|accdb|mdb)$/.test(name)) return "a database";
	return /\.jsonl$/.test(name) && /\.claude\/|\.arbor\/|sessions\//.test(all) ? "a saved chat" : null;
}

/** Pictures, films, sounds, fonts, packed files: nothing in them can be read as text. */
export const isMedia = (path: string) =>
	/\.(?:png|jpe?g|gif|webp|ico|icns|bmp|tiff?|psd|avif|heic|mp3|wav|ogg|flac|m4a|mp4|webm|mov|avi|mkv|[ot]tf|woff2?|zip|gz|7z|rar|xz|bz2|zst)$/i.test(path);
