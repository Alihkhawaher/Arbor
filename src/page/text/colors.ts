/** Colours for code: words, strings, numbers, names and remarks, a line at a time, from one table of languages. */

export type Kind = "word" | "string" | "number" | "name" | "remark" | "";
export type Piece = [kind: Kind, text: string];

interface Language {
	words?: string;
	/** A remark from here to the end of the line. */
	line?: string;
	/** What goes on over lines until its end: remarks, and strings. */
	remark?: [string, string][];
	long?: [string, string][];
	/** Signs around a string that ends on its line. */
	quotes?: string;
	/** What else has a colour, before all of the above. */
	also?: [Kind, RegExp][];
	/** SELECT and select are the same. */
	anyCase?: boolean;
}

const C: [string, string][] = [["/*", "*/"]];
const js = {
	words: "async await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null private protected public readonly return static super switch this throw true try typeof undefined var void while with yield",
	line: "//",
	remark: C,
	long: [["`", "`"]] as [string, string][],
	quotes: "\"'",
	also: [
		["word", /\bfrom(?=\s*["'])/],
		["word", /(?<=\bfor\s*(?:await\s*)?\(.*\s)of(?=\s)/],
		["word", /(?<=[\w)\]}*"'`>]\s)(?:as|satisfies)(?=\s+[\w{(["'*`])/],
		["word", /(?<=^\s*(?:export\s+|declare\s+)*|import\s+|[{,]\s*)type(?=\s+[\w{*$])/],
		["word", /\b(?:get|set)(?=\s+[\w$#]+\s*\()/],
	] as [Kind, RegExp][],
};
const c = {
	words: "alignas auto bool break case catch char class const constexpr continue default define delete do double else enum explicit extern false final float for friend goto if ifdef ifndef include inline int long namespace new noexcept nullptr operator override private protected public return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while NULL size_t",
	line: "//",
	remark: C,
	quotes: "\"'",
	also: [["word", /^\s*#\s*\w+/]] as [Kind, RegExp][],
};
const java = {
	words: "abstract as async await base bool boolean break byte case catch char checked class const continue decimal default delegate do double else enum event extends false final finally fixed float for foreach fun global if implements import in instanceof int interface internal is lock long namespace native new null object operator out override package params permits private protected public readonly ref return sealed short static string struct super suspend switch synchronized this throw throws transient true try typealias using val var virtual void volatile when while yield",
	line: "//",
	remark: C,
	long: [['"""', '"""']] as [string, string][],
	quotes: "\"'",
	also: [
		["name", /@\w+/],
		["word", /\b(?:data|open|inner|record)(?=\s+(?:class|object|interface|struct|fun|[A-Z]\w*\s*[(<{]))/],
		["word", /\b(?:get|set|init)(?=\s*(?:;|\{|=>|\(\)))|\bby(?=\s+(?:lazy|\w+\())/],
	] as [Kind, RegExp][],
};
const LANGUAGES: Record<string, Language> = {
	js,
	c,
	java,
	json: { words: "true false null", line: "//", remark: C, quotes: '"', also: [["name", /"(?:\\.|[^"\\])*"(?=\s*:)/]] },
	python: {
		words: "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return self True try while with yield",
		line: "#",
		long: [['"""', '"""'], ["'''", "'''"]],
		quotes: "\"'",
		also: [["word", /^\s*(?:match|case)\b(?=.*:\s*(?:#.*)?$)/], ["name", /@[\w.]+/], ["string", /\b[rbfu]{1,2}(?=["'](?!["']{2}))/i]],
	},
	rust: {
		words: "as async await bool break char const continue crate dyn else enum extern f32 f64 false fn for i8 i16 i32 i64 i128 if impl in isize let loop match mod move mut pub ref return self Self static str struct super trait true type u8 u16 u32 u64 u128 union unsafe use usize where while",
		line: "//",
		remark: C,
		quotes: '"',
		also: [["string", /b?'(?:\\[^']+|[^\\'])'/], ["name", /'\w+|#!?\[[^\]]*\]|\b\w+!(?=[([{\s])/]],
	},
	go: {
		words: "any bool break byte case chan const continue default defer else error fallthrough false float32 float64 for func go goto if import int int32 int64 interface iota map nil package range return rune select string struct switch true type uint uint64 var",
		line: "//",
		remark: C,
		long: [["`", "`"]],
		quotes: "\"'",
	},
	swift: {
		words: "actor as associatedtype async await break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate final for func guard if import in init inout internal is lazy let mutating nil open operator override private protocol public repeat required return self Self some static struct subscript super switch throw throws true try typealias unowned var weak where while",
		line: "//",
		remark: C,
		long: [['"""', '"""']],
		quotes: '"',
		also: [["name", /@\w+/]],
	},
	php: {
		words: "abstract and array as break case catch class const continue declare default do echo else elseif extends false final finally fn for foreach function global if implements include instanceof interface isset match namespace new null or private protected public readonly require require_once return static switch this throw trait true try unset use var while yield",
		line: "//",
		remark: C,
		quotes: "\"'",
		also: [["name", /\$\w+/], ["word", /<\?(?:php|=)?|\?>/], ["remark", /#(?!\[).*/]],
	},
	ruby: {
		words: "alias and begin break case class def defined do else elsif end ensure false for if in module next nil not or raise redo require rescue retry return self super then true undef unless until when while yield",
		line: "#",
		remark: [["=begin", "=end"]],
		quotes: "\"'",
		also: [["name", /[:@]{1,2}[a-z_]\w*/i]],
	},
	shell: {
		words: "alias break case cd continue do done echo elif else esac eval exec exit export false fi for function if in local read return set shift source sudo then trap true unset until while",
		quotes: "\"'",
		also: [["remark", /(?:^|(?<=\s))#.*/], ["name", /\$(?:\w+|\{[^}]*\}|[@#?*$!-])|(?<=\s)--?[a-z][\w-]*/i]],
	},
	powershell: {
		words: "begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach function if in param process return switch throw trap try until using while",
		line: "#",
		remark: [["<#", "#>"]],
		long: [['@"', '"@'], ["@'", "'@"]],
		quotes: "\"'",
		also: [["name", /\$(?:[\w:]+|\{[^}]*\})|(?<=\s)-[a-z]+\b/i], ["word", /\b[A-Z][a-z]+-[A-Z]\w+/]],
		anyCase: true,
	},
	sql: {
		words: "add all alter and as asc begin between by case check column commit constraint create cross database default delete desc distinct drop else end exists explain false foreign from full group having if in index inner insert into is join key left like limit not null offset on or order outer primary references returning right rollback select set table then transaction true union unique update using values view virtual when where with",
		line: "--",
		remark: C,
		quotes: "\"'",
		anyCase: true,
	},
	xml: {
		remark: [["<!--", "-->"]],
		also: [["word", /<\/?[\w:.-]+|<!\w+|\/?>/], ["name", /(?<![\w:@.-])[\w:@.-]+(?==["'{])/], ["string", /(?<==)(?:"[^"]*"|'[^']*')/], ["number", /&#?\w+;/]],
	},
	css: {
		remark: C,
		quotes: "\"'",
		also: [["word", /@[\w-]+|!important/], ["name", /--[\w-]+|(?<![\w-])[\w-]+(?=\s*:(?:\s|$))/], ["number", /#[\da-f]{3,8}\b|\b\d*\.?\d+(?:%|[a-z]+)?/i]],
	},
	yaml: {
		words: "true false null yes no on off",
		quotes: "\"'",
		also: [["remark", /(?:^|(?<=\s))#.*/], ["name", /(?<![\w./$-])[\w./$-]+(?=\s*:(?:\s|$))/], ["word", /^(?:---|\.\.\.)$/]],
	},
	toml: {
		words: "true false",
		line: "#",
		long: [['"""', '"""']],
		quotes: "\"'",
		also: [["word", /^\s*\[.*\]\s*$/], ["remark", /^\s*;.*/], ["name", /^\s*[\w."-]+(?=\s*=)/]],
	},
	docker: {
		words: "add arg as cmd copy entrypoint env expose from healthcheck label onbuild run shell stopsignal user volume workdir",
		quotes: "\"'",
		also: [["remark", /^\s*#.*/], ["name", /\$\{?\w+\}?/]],
		anyCase: true,
	},
	diff: { also: [["string", /^\+.*/], ["number", /^-.*/], ["name", /^@@.*/]] },
	markdown: { also: [["word", /^#{1,6}\s.*/], ["string", /`[^`]+`/], ["name", /^\s*(?:[-*+]|\d+\.)(?=\s)/]] },
};
/** Other names for them, and the ends of their files' names. */
const SAME: Record<string, string> = {};
for (const [name, others] of Object.entries({
	js: "javascript jsx mjs cjs ts typescript tsx mts cts vue svelte",
	c: "h cpp c++ cc cxx hpp objc m ino glsl hlsl cu cuda zig",
	java: "kotlin kt kts cs csharp c# scala groovy gradle dart",
	json: "jsonc json5 jsonl",
	python: "py pyw pyi",
	rust: "rs",
	go: "golang",
	ruby: "rb",
	shell: "sh bash zsh fish console shellsession",
	powershell: "ps1 psm1 pwsh ps bat cmd",
	xml: "html htm svg xhtml xaml",
	css: "scss less sass",
	yaml: "yml",
	toml: "ini cfg conf env properties",
	docker: "dockerfile",
	diff: "patch",
	markdown: "md mdx",
})) {
	for (const other of others.split(" ")) {
		SAME[other] = name;
	}
}

interface Reading {
	next: RegExp;
	kinds: Kind[];
	words: Set<string>;
	ends: [open: string, close: string, kind: Kind][];
	anyCase: boolean;
}
const readings = new Map<string, Reading>();
const quote = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

/** All of a language in one expression, a group for each thing it knows. */
function readingOf(name: string): Reading | undefined {
	const key = SAME[name] ?? name;
	const language = Object.hasOwn(LANGUAGES, key) ? LANGUAGES[key] : undefined;
	let reading = readings.get(key);
	if (!reading && language) {
		const ends = [
			...(language.remark ?? []).map(([open, close]): [string, string, Kind] => [open, close, "remark"]),
			...(language.long ?? []).map(([open, close]): [string, string, Kind] => [open, close, "string"]),
		];
		const all: [Kind, string][] = [
			...ends.map(([open, , kind]): [Kind, string] => [kind, quote(open)]),
			...(language.also ?? []).map(([kind, what]): [Kind, string] => [kind, what.ignoreCase ? `(?i:${what.source})` : what.source]),
		];
		if (language.line) {
			all.push(["remark", `${quote(language.line)}.*`]);
		}
		for (const sign of language.quotes ?? "") {
			all.push(["string", `${sign}(?:\\\\.|[^\\\\${sign}])*(?:${sign}|$)`]);
		}
		all.push(["number", "\\b(?:0[xXbBoO][\\da-fA-F_]+|\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\w*"], ["word", "[\\p{L}_][\\p{L}\\p{N}_]*"]);
		reading = {
			next: new RegExp(all.map(([, source]) => `(${source})`).join("|"), "gu"),
			kinds: all.map(([kind]) => kind),
			words: new Set(language.words?.split(" ")),
			ends,
			anyCase: language.anyCase ?? false,
		};
		readings.set(key, reading);
	}
	return reading;
}

/** What goes on from the line before: 0 for nothing, else which of the language's open ends. */
export type Going = number;

export function colorLine(language: string, line: string, going: Going): [Piece[], Going] {
	const reading = readingOf(language);
	if (!reading || line.length > 2000) {
		return [[["", line]], 0];
	}
	const pieces: Piece[] = [];
	const add = (kind: Kind, text: string) => {
		const last = pieces.at(-1);
		if (last?.[0] === kind) {
			last[1] += text;
		} else if (text) {
			pieces.push([kind, text]);
		}
	};
	let at = 0;
	const goOn = (which: number, from: number): boolean => {
		const [open, close, kind] = reading.ends[which - 1];
		const end = line.indexOf(close, from + (from === at && going !== which ? open.length : 0));
		add(kind, line.slice(at, end < 0 ? undefined : end + close.length));
		at = end < 0 ? line.length : end + close.length;
		return end < 0;
	};
	if (going && goOn(going, 0)) {
		return [pieces, going];
	}
	going = 0;
	const { next, kinds, words, ends, anyCase } = reading;
	for (;;) {
		next.lastIndex = at;
		const found = next.exec(line);
		if (!found) {
			add("", line.slice(at));
			return [pieces, 0];
		}
		const which = found.findIndex((group, index) => index > 0 && group !== undefined);
		add("", line.slice(at, found.index));
		at = found.index;
		if (which <= ends.length) {
			if (goOn(which, at)) {
				return [pieces, which];
			}
			continue;
		}
		const [text] = found;
		// After a dot it is a name, whatever it is called: `promise.catch`.
		const own = line[at - 1] === "." && line[at - 2] !== ".";
		const plain = which === kinds.length && (own || !words.has(anyCase ? text.toLowerCase() : text));
		add(plain ? "" : kinds[which - 1], text);
		at += text.length || 1;
	}
}

/** Colours a text and keeps the lines: when it grows, only the new ones are read. */
export class Colored {
	private lines: string[] = [];
	private going: Going[] = [];
	private language = "";
	pieces: Piece[][] = [];

	read(text: string, language: string): Piece[][] {
		const lines = text.split("\n");
		let same = 0;
		if (language === this.language) {
			while (same < lines.length && lines[same] === this.lines[same]) {
				same++;
			}
		}
		this.pieces = this.pieces.slice(0, same);
		this.going.length = same;
		for (let index = same; index < lines.length; index++) {
			const [pieces, going] = colorLine(language, lines[index], this.going[index - 1] ?? 0);
			this.pieces.push(pieces);
			this.going.push(going);
		}
		this.lines = lines;
		this.language = language;
		return this.pieces;
	}
}

/** The language of a file by its name. */
export const languageOf = (path: string): string => {
	const name = path.split(/[\\/]/).at(-1)?.toLowerCase() ?? "";
	return name.startsWith("dockerfile") ? "docker" : name.includes(".") ? (name.split(".").at(-1) ?? "") : "";
};
