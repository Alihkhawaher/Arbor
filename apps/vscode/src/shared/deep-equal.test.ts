import { describe, expect, it } from "bun:test"
import { deepEqual } from "./deep-equal"

describe("deepEqual", () => {
	it("compares what values hold", () => {
		expect(deepEqual({ a: [1, { b: null }], c: Number.NaN }, { c: Number.NaN, a: [1, { b: null }] })).toBe(true)
		expect(deepEqual(new Map([["a", { b: 1 }]]), new Map([["a", { b: 1 }]]))).toBe(true)
		expect(deepEqual(new Date(5), new Date(5))).toBe(true)
	})

	it("sees every difference", () => {
		expect(deepEqual({ a: undefined }, { b: undefined })).toBe(false)
		expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false)
		expect(deepEqual([1, 2], [1, 2, 3])).toBe(false)
		expect(deepEqual([], {})).toBe(false)
		expect(deepEqual(new Set([1]), new Set([2]))).toBe(false)
		expect(deepEqual(new Date(5), new Date(6))).toBe(false)
		expect(deepEqual(null, {})).toBe(false)
	})
})
