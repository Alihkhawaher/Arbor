// Fork: the provider and model of this session. The model button in a chat opens it in the chat's tab; what is
// chosen here is this session's only. Settings (their own tab) set the one new sessions start with, the keys and the rest.
import { useExtensionState } from "@/context/ExtensionStateContext"
import { isRetiredProvider } from "@/utils/retiredProvider"
import { Tab, TabContent } from "../common/Tab"
import ViewHeader from "../common/ViewHeader"
import ApiConfigurationSection from "./sections/ApiConfigurationSection"
import LocalModelsSection from "./sections/LocalModelsSection"

export const SessionModelView = ({ onDone }: { onDone: () => void }) => {
	const { settingsInitialModelTab, sessionModelLocal, sessionModel, apiConfiguration, mode } = useExtensionState()
	const retired = isRetiredProvider(
		mode === "plan" ? apiConfiguration?.planModeApiProvider : apiConfiguration?.actModeApiProvider,
	)
	return (
		<Tab>
			<ViewHeader onDone={onDone} title="Model for this session" />
			<TabContent className="flex-1 overflow-auto">
				<p className="mx-5 mt-0 mb-3 text-xs text-description" data-testid="session-model-note">
					{retired
						? "Choose a provider. "
						: sessionModel
							? `Now: ${sessionModel.label}${sessionModel.modelId ? `, ${sessionModel.modelId}` : ""}. `
							: ""}
					Other sessions keep their own provider and model. New sessions start with the one set in Settings.
				</p>
				{sessionModelLocal ? (
					<LocalModelsSection renderSectionHeader={() => null} />
				) : (
					<ApiConfigurationSection initialModelTab={settingsInitialModelTab} />
				)}
			</TabContent>
		</Tab>
	)
}
