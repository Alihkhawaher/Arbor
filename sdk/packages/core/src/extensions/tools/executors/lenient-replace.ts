/**
 * Fork: a forgiving replace for the editor tool, tried only where the exact match finds nothing.
 *
 * Cline replaces old_text only where it matches the file exactly, and its error says nothing more, so a local model
 * reads the file again and again. In order, and always in one place only:
 * 1. line numbers ("12 | ", as read_files showed them before the fork turned them off) are taken out of old_text and
 *    new_text when every line has one;
 * 2. spaces at line ends are ignored;
 * 3. indentation is ignored, and the new text is moved to the file's indentation.
 * Still nothing: the error names the closest lines and shows them as the file has them, so the model can copy old_text
 * from them without reading the file again.
 */

export type LenientReplaceResult =
	| { text: string; how: string; error?: undefined }
	| { error: string; text?: undefined; how?: undefined };

const LINE_NUMBER = /^ *\d+ \|(?: |$)/;

function splitLines(text: string): string[] {
	return String(text).split(/\r\n|\n/);
}

/** [lines without their read_files line numbers, whether they had them] */
function cutLineNumbers(lines: string[]): [string[], boolean] {
	const filled = lines.filter((line) => line.trim());
	return filled.length > 0 && filled.every((line) => LINE_NUMBER.test(line))
		? [lines.map((line) => line.replace(LINE_NUMBER, "")), true]
		: [lines, false];
}

function dropFinalEmpty(lines: string[]): string[] {
	return lines.length > 1 && lines[lines.length - 1] === ""
		? lines.slice(0, -1)
		: lines;
}

function indentation(line: string | undefined): string {
	return (line ?? "").match(/^\s*/)?.[0] ?? "";
}

export function lenientReplace(
	fileText: string,
	oldText: string,
	newText: string,
	eol: string,
	filePath: string,
): LenientReplaceResult {
	const file = splitLines(fileText);
	const [oldCut, oldNumbered] = cutLineNumbers(splitLines(oldText));
	const [newCut, newNumbered] = cutLineNumbers(splitLines(newText));
	const old = dropFinalEmpty(oldCut);
	const neu = dropFinalEmpty(newCut);
	const numbers = oldNumbered || newNumbered ? ", line numbers taken out" : "";
	if (!old.some((line) => line.trim())) {
		return {
			error: `No replacement performed: text not found in ${filePath}.`,
		};
	}

	const ways: [string, (line: string) => string][] = [
		["spaces at line ends ignored", (line) => line.trimEnd()],
		["indentation ignored", (line) => line.trim()],
	];
	for (const [how, norm] of ways) {
		const wanted = old.map(norm);
		const hits: number[] = [];
		for (let i = 0; i + wanted.length <= file.length && hits.length < 2; i++) {
			let j = 0;
			while (j < wanted.length && norm(file[i + j] ?? "") === wanted[j]) j++;
			if (j === wanted.length) hits.push(i);
		}
		if (hits.length > 1) {
			return {
				error: `No replacement performed: with ${how}, old_text matches more than one place in ${filePath}. Add surrounding lines to old_text so it matches once.`,
			};
		}
		if (hits.length === 1) {
			const at = hits[0] as number;
			let lines = neu;
			if (how === "indentation ignored") {
				const fileIndent = indentation(
					file.slice(at, at + old.length).find((line) => line.trim()),
				);
				const oldIndent = indentation(old.find((line) => line.trim()));
				lines = neu.map((line) =>
					line.startsWith(oldIndent)
						? fileIndent + line.slice(oldIndent.length)
						: line,
				);
			}
			return {
				text: [
					...file.slice(0, at),
					...lines,
					...file.slice(at + old.length),
				].join(eol),
				how: `matched with ${how}${numbers}`,
			};
		}
	}

	// Nothing: the closest lines, by how many of old_text's lines they hold.
	const wanted = old.map((line) => line.trim());
	const want = wanted.filter(Boolean).length;
	let best = -1;
	let bestScore = 0;
	if (file.length * wanted.length <= 4_000_000) {
		for (let i = 0; i < file.length; i++) {
			let score = 0;
			for (let j = 0; j < wanted.length && i + j < file.length; j++) {
				if (wanted[j] && (file[i + j] ?? "").trim() === wanted[j]) score++;
			}
			if (score > bestScore) {
				bestScore = score;
				best = i;
			}
		}
	}
	if (best < 0 || bestScore * 2 < want) {
		return {
			error: `No replacement performed: text not found in ${filePath}, not even with spaces ignored. Read the lines you want to change again (read_files with start_line/end_line) and copy old_text from them exactly.`,
		};
	}
	const from = Math.max(0, best - 2);
	const to = Math.min(
		file.length - (file[file.length - 1] === "" ? 1 : 0),
		best + wanted.length + 2,
		from + 40,
	);
	// Shown as the file has them, like a read: the model copies old_text from here.
	const shown = file.slice(from, to).join("\n");
	return {
		error: `No replacement performed: text not found in ${filePath}. The closest lines (${from + 1}-${to}) are below; copy old_text from them exactly:\n${shown}`,
	};
}
