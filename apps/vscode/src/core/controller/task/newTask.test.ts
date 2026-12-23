import { NewTaskRequest } from "@shared/proto/cline/task"
import { describe, expect, it, vi } from "vitest"
import type { Controller } from ".."
import { newTask } from "./newTask"

function makeController() {
	const initTask = vi.fn().mockResolvedValue("task-1")
	const controller = {
		initTask,
		stateManager: { getGlobalSettingsKey: () => ({ actions: {} }) },
	} as unknown as Controller
	return { controller, initTask }
}

describe("newTask", () => {
	it("starts a task with the given text", async () => {
		const { controller, initTask } = makeController()

		await newTask(controller, NewTaskRequest.create({ text: "hello" }))

		expect(initTask).toHaveBeenCalledWith("hello", [], [], undefined, expect.any(Object))
	})
})
