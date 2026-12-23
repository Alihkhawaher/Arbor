/** The width and height of a PNG, JPEG or WebP picture, from its first bytes. Throws when it is none of them. */
export function imageSize(file: Uint8Array): { width: number; height: number } {
	const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
	const letters = (at: number, count: number) => String.fromCharCode(...file.subarray(at, at + count))

	if (letters(1, 3) === "PNG") {
		return { width: view.getUint32(16), height: view.getUint32(20) }
	}
	if (view.getUint16(0) === 0xffd8) {
		// A JPEG is a row of parts, each with its length; the "start of frame" one has the size.
		let at = 2
		while (at + 9 < file.length) {
			if (file[at] !== 0xff) {
				break
			}
			const kind = file[at + 1]
			if (kind === 0xff) {
				at++
				continue
			}
			if (kind >= 0xc0 && kind <= 0xcf && kind !== 0xc4 && kind !== 0xc8 && kind !== 0xcc) {
				return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) }
			}
			at += 2 + view.getUint16(at + 2)
		}
	}
	if (letters(0, 4) === "RIFF" && letters(8, 4) === "WEBP") {
		const kind = letters(12, 4)
		if (kind === "VP8 ") {
			return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
		}
		if (kind === "VP8L") {
			const bits = view.getUint32(21, true)
			return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
		}
		if (kind === "VP8X") {
			const three = (at: number) => view.getUint16(at, true) + (file[at + 2] << 16) + 1
			return { width: three(24), height: three(27) }
		}
	}
	throw new Error("not a PNG, JPEG or WebP picture")
}
