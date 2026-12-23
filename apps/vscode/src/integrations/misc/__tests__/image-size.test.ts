import { describe, expect, it } from "bun:test"
import { imageSize } from "../image-size"

// The first bytes of real pictures.
const bytes = (hex: string) => new Uint8Array(Buffer.from(hex.replace(/\s/g, ""), "hex"))

describe("imageSize", () => {
	it("reads a PNG", () => {
		const png = bytes("89504e470d0a1a0a 0000000d 49484452 00000280 000001e0 0802000000")
		expect(imageSize(png)).toEqual({ width: 640, height: 480 })
	})

	it("reads a JPEG past its other parts", () => {
		const jpeg = bytes("ffd8 ffe0 0004 0000 ffff c4 0003 00 ffc2 0011 08 01e0 0280 03 012200 021101 031101")
		expect(imageSize(jpeg)).toEqual({ width: 640, height: 480 })
	})

	it("reads the three kinds of WebP", () => {
		const start = "52494646 00000000 57454250"
		const lossy = bytes(`${start} 56503820 00000000 000000 9d012a 8002 e001`)
		const lossless = bytes(`${start} 5650384c 00000000 2f ${"7fc27700"}`)
		const extended = bytes(`${start} 56503858 0a000000 00000000 7f0200 df0100`)
		expect(imageSize(lossy)).toEqual({ width: 640, height: 480 })
		expect(imageSize(lossless)).toEqual({ width: 640, height: 480 })
		expect(imageSize(extended)).toEqual({ width: 640, height: 480 })
	})

	it("refuses anything else", () => {
		expect(() => imageSize(bytes("ffd8ffe00004000000000000000000"))).toThrow()
		expect(() => imageSize(new Uint8Array(Buffer.from("just some text, no picture")))).toThrow("not a PNG")
	})
})
