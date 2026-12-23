import { describe, expect, it } from "bun:test"
import { plainError } from "../plain-error"

describe("plainError", () => {
	it("keeps what JSON leaves out of an error, and its own fields", () => {
		const error = Object.assign(new Error("outer", { cause: new TypeError("inner") }), { status: 429, retry: () => {} })
		const plain = plainError(error)
		expect(plain).toMatchObject({
			name: "Error",
			message: "outer",
			status: 429,
			cause: { name: "TypeError", message: "inner" },
		})
		expect(plain).not.toHaveProperty("retry")
		expect(typeof plain.stack).toBe("string")
	})

	it("survives an error that points back to itself, and passes plain values through", () => {
		const error: any = new Error("loop")
		error.response = { request: { error } }
		expect(JSON.parse(JSON.stringify(plainError(error))).response.request.error).toBe("[Circular]")
		expect(plainError("text")).toBe("text")
		expect(plainError(undefined)).toBeUndefined()
	})
})
