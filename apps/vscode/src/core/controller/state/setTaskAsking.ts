import { Empty, type StringRequest } from "@shared/proto/cline/common"
import type { Controller } from "../index"

/** The user's choice of Auto or Bypass for this tab's task. Only the page's button calls this. */
export async function setTaskAsking(controller: Controller, request: StringRequest): Promise<Empty> {
	if (request.value !== "auto" && request.value !== "bypass") {
		throw new Error(`Neither Auto nor Bypass: ${request.value}`)
	}
	await controller.chooseAsking(request.value)
	return Empty.create({})
}
