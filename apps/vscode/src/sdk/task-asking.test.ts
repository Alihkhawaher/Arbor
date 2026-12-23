import { describe, expect, it } from "vitest"
import { TaskAsking } from "./task-asking"

describe("TaskAsking", () => {
	it("is Auto until the user chooses Bypass, for that task only", () => {
		const asking = new TaskAsking()
		expect(asking.of("a")).toBe("auto")
		asking.choose("a", "bypass", "test")
		expect([asking.of("a"), asking.of("b"), asking.of(undefined)]).toEqual(["bypass", "auto", "auto"])
		asking.choose("a", "auto", "test")
		expect(asking.of("a")).toBe("auto")
	})

	it("remembers nothing in a new window", () => {
		new TaskAsking().choose("a", "bypass", "test")
		expect(new TaskAsking().of("a")).toBe("auto")
	})
})
