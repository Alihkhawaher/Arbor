/**
 * An error as plain data, with what JSON leaves out of one: its name, message, stack, code, cause and inner errors.
 * Anything else that is no error passes through the same way; what points back to itself becomes "[Circular]".
 */
export function plainError(value: any, parents: object[] = []): any {
	if (typeof value === "function") {
		return `[Function: ${value.name || "anonymous"}]`
	}
	if (typeof value === "bigint") {
		return `${value}n`
	}
	if (typeof value !== "object" || value === null) {
		return value
	}
	if (parents.includes(value)) {
		return "[Circular]"
	}
	if (ArrayBuffer.isView(value)) {
		return "[object Buffer]"
	}
	if (typeof value.pipe === "function") {
		return "[object Stream]"
	}
	const inside = [...parents, value]
	if (typeof value.toJSON === "function") {
		const json = value.toJSON()
		return json === value ? String(value) : plainError(json, inside)
	}
	if (Array.isArray(value)) {
		return value.map((item) => plainError(item, inside))
	}
	const plain: Record<string, any> = {}
	const hidden = value instanceof Error ? ["name", "message", "stack", "code", "cause", "errors"] : []
	for (const key of [...Object.keys(value), ...hidden.filter((name) => value[name] !== undefined)]) {
		if (!(key in plain) && typeof value[key] !== "function") {
			plain[key] = plainError(value[key], inside)
		}
	}
	return plain
}
