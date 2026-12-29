/**
 * The options of a program that writes files, read as the program itself reads them: one that takes a value never leaves it standing
 * among the file names, however the two are written: `-t web`, `-rtweb`, `--target=web`, `-Dest:web`, `/e/y`.
 */

import { onWindows } from "./files";
import type { Piece } from "./line";
import type { Step } from "./steps";

export interface Options {
	plain: Piece[]; // What is no option and no value of one.
	lists: Piece[][]; // The same, with those together that PowerShell has commas between.
	all: Piece[]; // `plain`, and all values.
	style: "posix" | "cmdlet" | "slash";
	has(name: string): boolean;
	/** The values of the first of these options that has some. */
	of(...names: string[]): Piece[];
	/** Whether the first of the two is there, and stands after the other. */
	isAfter(name: string, other: string): boolean;
}

/** `t=target-directory` takes a value, `n:no-clobber` doesn't. An option goes by its letter, or by its name when it has none. */
const COPY = "t=target-directory S=suffix T:no-target-directory n:no-clobber f:force";
const POSIX: Record<string, string> = {
	cp: COPY, mv: COPY, ln: COPY, install: `${COPY} m=mode o=owner g=group =strip-program`, tee: "a:append",
	rsync: `n:dry-run :ignore-existing :delete :del e=rsh f=filter T=temp-dir B=block-size M=remote-option =${`exclude include exclude-from
		include-from files-from backup-dir suffix compare-dest copy-dest link-dest log-file log-file-format out-format password-file port timeout
		contimeout bwlimit max-size min-size max-delete partial-dir chmod chown usermap groupmap rsync-path modify-window sockopts skip-compress
		compress-level compress-choice checksum-choice checksum-seed protocol address info debug iconv write-batch read-batch only-write-batch
		stop-after stop-at`.split(/\s+/).join(" =")}`,
	curl: `o=output O:remote-name :remote-name-all =output-dir A=user-agent b=cookie c=cookie-jar C=continue-at d=data D=dump-header e=referer
		E=cert F=form H=header K=config m=max-time P=ftp-port Q=quote r=range t=telnet-option T=upload-file u=user U=proxy-user w=write-out
		x=proxy X=request y=speed-time Y=speed-limit z=time-cond`,
	wget: `O=output-document o=output-file P=directory-prefix a=append-output U=user-agent e=execute t=tries T=timeout w=wait Q=quota A=accept
		R=reject D=domains I=include-directories X=exclude-directories l=level i=input-file B=base`,
	sort: "o=output k=key t=field-separator S=buffer-size T=temporary-directory",
	unzip: "d= P= o:",
};

const posixOf = new Map(Object.entries(POSIX).map(([name, all]) => [name, all.split(/\s+/).map((one) => {
	const at = one.search(/[=:]/);
	return { letter: one.slice(0, at), long: one.slice(at + 1), takes: one[at] === "=" };
})]));

/** Of cmdlets, the parameters with a value. PowerShell takes the start of a name for it, so the order counts: the likelier first. */
const COMMON = `erroraction warningaction informationaction progressaction errorvariable warningvariable informationvariable outvariable
	outbuffer pipelinevariable`;
const FILE = "filepath path literalpath encoding width inputobject variable";
const ARCHIVE = "path literalpath destinationpath compressionlevel";
const TABLE = "path literalpath inputobject encoding delimiter quotefields usequotes depth";
const WEB = `outfile uri method headers body infile contenttype useragent credential websession sessionvariable timeoutsec maximumredirection
	form token authentication proxy`;
const CMDLETS: Record<string, string> = {
	"out-file tee-object tee": FILE, "expand-archive compress-archive": ARCHIVE, "export-csv epcsv export-clixml": TABLE,
	"iwr irm invoke-webrequest invoke-restmethod curl wget": WEB, "new-item ni": "path name itemtype type value target credential",
	"ren rni rename-item": "path literalpath newname credential",
	"get-childitem gci ls dir": "path literalpath filter include exclude depth attributes", "join-path": "path childpath additionalchildpath",
	"set-content sc add-content ac": "path literalpath value filter include exclude credential encoding stream",
};
const OTHERS = "path literalpath destination filter include exclude credential fromsession tosession stream";
const SWITCHES = "append force noclobber nooverwrite whatif recurse container passthru confirm";
const SHORT: Record<string, string> = {
	lp: "literalpath", pspath: "literalpath", ea: "erroraction", wa: "warningaction", infa: "informationaction", proga: "progressaction",
	ev: "errorvariable", wv: "warningvariable", iv: "informationvariable", ov: "outvariable", ob: "outbuffer", pv: "pipelinevariable", wi: "whatif",
	qf: "quotefields", uq: "usequotes", sv: "sessionvariable",
};
const wordsOf = (text: string) => text.split(/\s+/);
const valuesOf = new Map(Object.entries(CMDLETS).flatMap(([names, own]) => names.split(" ").map((name) => [name, wordsOf(`${own} ${COMMON}`)])));
/** Outside of Windows PowerShell leaves these names to the programs. */
const PROGRAMS = /^(?:cp|mv|rm|rmdir|tee)$/;

function styleOf({ name, shell, first, args }: Step): Options["style"] {
	if (/^(?:xcopy|robocopy)$/.test(name) || (shell === "cmd" && !posixOf.has(name))) return "slash";
	if (shell !== "powershell" || /\.exe$/i.test(first?.text ?? "")) return "posix";
	if (PROGRAMS.test(name)) return onWindows ? "cmdlet" : "posix";
	// Windows PowerShell 5.1 takes `curl` and `wget` for its own.
	return !posixOf.has(name) || (/^(?:curl|wget)$/.test(name) && args.some((arg) => /^-outf/i.test(arg))) ? "cmdlet" : "posix";
}

export function optionsOf(step: Step): Options {
	const { name, shell, pieces } = step;
	const style = styleOf(step);
	const cmdlet = style === "cmdlet";
	const found = new Map<string, Piece[]>();
	const lists: Piece[][] = [];
	/** Said again it counts from there. */
	const add = (key: string, value?: Piece) => {
		const before = found.get(key) ?? [];
		found.delete(key);
		found.set(key, value ? [...before, value] : before);
	};
	const rest = (piece: Piece, from: number): Piece => ({ ...piece, text: piece.text.slice(from) });
	const posix = posixOf.get(name) ?? [];
	const values = valuesOf.get(name) ?? wordsOf(`${OTHERS} ${COMMON}`);
	const parameters = [...values, ...SWITCHES.split(" ")];
	let isOver = false;
	for (let at = 0; at < pieces.length; at++) {
		let piece = pieces[at];
		const { text, quoted } = piece;
		/** What is written behind the option, or the next word, with all that hangs on it by commas. */
		const take = (key: string, own: Piece | null) => {
			add(key, own ?? pieces[++at]);
			while (cmdlet && pieces[at + 1]?.listed) add(key, pieces[++at]);
		};
		if (style === "slash") {
			// Git Bash makes a path of `/e`, so there it is `//e`. Only `robocopy` wants them apart, and it knows `-e`, too.
			const isApart = name === "robocopy";
			const sign = shell === "bash" ? /^\/\/[a-z]/i : isApart ? /^[/-][a-z0-9+-]+(?::|$)/i : /^\/[a-z0-9+-]+(?::|$|\/[a-z-]+(?:\/|$))/i;
			const isOption = !quoted && (sign.test(text) || (isApart && /^-[a-z]/i.test(text)));
			const [tail = ""] = !quoted && !isOption && !isApart ? /(?:\/-?[a-z])+$/i.exec(text) ?? [] : [];
			for (const one of (isOption ? text : tail).split(/(?=\/[a-z-])/i).filter((one) => one && one !== "/")) {
				const [, key, value] = /^[/-]+([^:]*)(?::(.*))?$/s.exec(one) ?? [];
				if (key) add(key.toLowerCase(), value ? { ...piece, text: value } : undefined);
			}
			if (isOption) continue;
			piece = { ...piece, text: text.slice(0, text.length - tail.length) };
		} else if (!isOver && text === "--") {
			isOver = true;
			continue;
		} else if (cmdlet && !isOver && !quoted && /^-[a-z]/i.test(text)) {
			const [, given, , value] = /^-([^:]*)(:?)(.*)$/s.exec(text.toLowerCase()) as RegExpExecArray;
			const key = SHORT[given] ?? parameters.find((one) => one === given) ?? parameters.find((one) => one.startsWith(given)) ?? given;
			if (values.includes(key)) take(key, value ? rest(piece, text.indexOf(":") + 1) : null);
			else if (/^(?:|\$true|1)$/.test(value) || (key !== "whatif" && !/^(?:\$false|\$null|0)$/.test(value))) add(key);
			continue;
		} else if (!cmdlet && !isOver && /^--./.test(text)) {
			const end = text.indexOf("=");
			const given = text.slice(2, end < 0 ? undefined : end);
			const known = posix.find(({ long }) => long === given) ?? posix.find(({ long }) => long.startsWith(given));
			const key = known ? known.letter || known.long : given;
			if (end >= 0) add(key, rest(piece, end + 1));
			else if (known?.takes) take(key, null);
			else add(key);
			continue;
		} else if (!cmdlet && !isOver && /^-./.test(text)) {
			for (let n = 1; n < text.length; n++) {
				if (!posix.some(({ letter, takes }) => takes && letter === text[n])) {
					add(text[n]);
					continue;
				}
				take(text[n], n + 1 < text.length ? rest(piece, n + 1) : null);
				break;
			}
			continue;
		}
		if (piece.listed && lists.length) lists.at(-1)?.push(piece);
		else lists.push([piece]);
	}
	const keys = [...found.keys()];
	return {
		plain: lists.flat(), lists, all: [...lists.flat(), ...[...found.values()].flat()], style,
		has: (name) => found.has(name),
		of: (...names) => names.map((name) => found.get(name) ?? []).find((all) => all.length) ?? [],
		isAfter: (name, other) => found.has(name) && keys.indexOf(name) > keys.indexOf(other),
	};
}
