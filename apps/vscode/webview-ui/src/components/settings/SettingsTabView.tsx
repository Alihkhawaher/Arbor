// Fork: the Settings tab. Settings are all it shows; Done closes it.
import { EmptyRequest } from "@shared/proto/cline/common"
import { useEffect, useRef } from "react"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { UiServiceClient } from "@/services/grpc-client"
import SettingsView from "./SettingsView"
import { SETTINGS_NAVIGATION_TARGETS, type SettingsNavigationTarget } from "./settingsTargets"

const isTarget = (target: string | undefined): target is SettingsNavigationTarget =>
	!!target && Object.hasOwn(SETTINGS_NAVIGATION_TARGETS, target)

export const SettingsTabView = () => {
	const { settingsNavigation, settingsNavigationRequest, navigateToSettings, navigateToSettingsModelPicker } =
		useExtensionState()
	const shown = useRef<number>()

	// Each time a chat asks for a section, it is shown.
	useEffect(() => {
		if (!settingsNavigation || shown.current === settingsNavigation.seq) {
			return
		}
		shown.current = settingsNavigation.seq
		const target = isTarget(settingsNavigation.target) ? settingsNavigation.target : undefined
		const modelTab = settingsNavigation.modelTab
		if (modelTab === "recommended" || modelTab === "free") {
			navigateToSettingsModelPicker({ targetSection: target, initialModelTab: modelTab })
		} else {
			navigateToSettings(target)
		}
	}, [settingsNavigation, navigateToSettings, navigateToSettingsModelPicker])

	const close = () => {
		UiServiceClient.closeSettingsTab(EmptyRequest.create()).catch((error) =>
			console.error("Failed to close the Settings tab:", error),
		)
	}
	return (
		<div className="flex h-screen w-full flex-col">
			<SettingsView navigationRequest={settingsNavigationRequest} onDone={close} />
		</div>
	)
}
