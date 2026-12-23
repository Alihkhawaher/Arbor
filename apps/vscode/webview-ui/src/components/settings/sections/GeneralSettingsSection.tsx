import { VSCodeCheckbox } from "@vscode/webview-ui-toolkit/react"
import { useExtensionState } from "@/context/ExtensionStateContext"
import PreferredLanguageSetting from "../PreferredLanguageSetting"
import Section from "../Section"
import { updateSetting } from "../utils/settingsHandlers"

interface GeneralSettingsSectionProps {
	renderSectionHeader: (tabId: string) => JSX.Element | null
}

const GeneralSettingsSection = ({ renderSectionHeader }: GeneralSettingsSectionProps) => {
	const { telemetrySetting } = useExtensionState()

	return (
		<div>
			{renderSectionHeader("general")}
			<Section>
				<PreferredLanguageSetting />

				<div className="mb-[5px]">
					<div className="flex items-center gap-2 mb-[5px]">
						<VSCodeCheckbox
							checked={telemetrySetting !== "disabled"}
							onChange={(e: any) => {
								const checked = e.target.checked === true
								updateSetting("telemetrySetting", checked ? "enabled" : "disabled")
							}}>
							Allow error and usage reporting
						</VSCodeCheckbox>
					</div>

					<p className="text-sm mt-[5px] text-description">
						{/* Fork: Arbor's builds carry no telemetry key (fork/build.sh). */}
						Arbor itself sends no usage data or error reports. This switch only matters if you or your organization
						set up an OpenTelemetry collector. Cline has its own switch.
					</p>
				</div>
			</Section>
		</div>
	)
}

export default GeneralSettingsSection
