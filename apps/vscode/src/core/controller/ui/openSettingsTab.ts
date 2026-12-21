import type { SettingsNavigation } from "@shared/ExtensionMessage"
import { Empty, StringRequest } from "@shared/proto/cline/common"
import { Controller } from ".."

/** Fork: Settings open in their own tab, at the section the page asked for. */
export async function openSettingsTab(controller: Controller, request: StringRequest): Promise<Empty> {
	let navigation: Omit<SettingsNavigation, "seq"> = {}
	try {
		const asked = JSON.parse(request.value || "{}")
		navigation = {
			target: typeof asked?.target === "string" ? asked.target : undefined,
			modelTab: typeof asked?.modelTab === "string" ? asked.modelTab : undefined,
		}
	} catch {
		// Settings open at their first section.
	}
	await controller.openSettingsTab(navigation)
	return Empty.create()
}
