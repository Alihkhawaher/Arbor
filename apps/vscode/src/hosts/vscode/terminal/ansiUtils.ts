function ansiRegex({ onlyFirst = false } = {}) {
	// Valid string terminator sequences are BEL, ESC\, and 0x9c
	const ST = "(?:\\u0007|\\u001B\\u005C|\\u009C)"
	const pattern = [
		// Arbor: a window title or link may hold anything, as `C:\Program Files\...` does; the rest was left as output.
		`\\u001B\\][^\\u0007\\u001B\\u009C\\r\\n]*${ST}`,
		`[\\u001B\\u009B][[\\]()#;?]*(?:(?:(?:(?:;[-a-zA-Z\\d\\/#&.:=?%@~_]+)*|[a-zA-Z\\d]+(?:;[-a-zA-Z\\d\\/#&.:=?%@~_]*)*)?${ST})`,
		"(?:(?:\\d{1,4}(?:;\\d{0,4})*)?[\\dA-PR-TZcf-nq-uy=><~]))",
	].join("|")

	return new RegExp(pattern, onlyFirst ? undefined : "g")
}

export function stripAnsi(string: string): string {
	return string.replace(ansiRegex(), "")
}
