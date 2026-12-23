/** Whether two values hold the same: plain data, arrays, Dates, Maps and Sets. For the page and the extension alike. */
export function deepEqual(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) {
		return true
	}
	if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
		return false
	}
	if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) {
		return false
	}
	if (Array.isArray(a) && Array.isArray(b)) {
		return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]))
	}
	if (a instanceof Date && b instanceof Date) {
		return Object.is(a.getTime(), b.getTime())
	}
	if (a instanceof Map && b instanceof Map) {
		return a.size === b.size && [...a].every(([key, value]) => b.has(key) && deepEqual(value, b.get(key)))
	}
	if (a instanceof Set && b instanceof Set) {
		return a.size === b.size && [...a].every((item) => b.has(item))
	}
	const keys = Object.keys(a)
	return (
		keys.length === Object.keys(b).length &&
		keys.every((key) => Object.hasOwn(b, key) && deepEqual(a[key as keyof typeof a], b[key as keyof typeof b]))
	)
}
