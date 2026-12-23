export function formatLargeNumber(num: number): string {
	if (num >= 1e9) {
		return (num / 1e9).toFixed(1) + "b"
	}
	if (num >= 1e6) {
		return (num / 1e6).toFixed(1) + "m"
	}
	if (num >= 1e3) {
		return (num / 1e3).toFixed(1) + "k"
	}
	return num.toString()
}

export function formatSize(bytes?: number) {
	if (bytes === undefined) {
		return "--kb"
	}

	if (bytes < 1000) {
		return `${bytes} B`
	}
	const units = ["kB", "MB", "GB", "TB"]
	const power = Math.min(Math.floor(Math.log10(bytes) / 3), units.length)
	return `${Number((bytes / 1000 ** power).toPrecision(3))} ${units[power - 1]}`
}
