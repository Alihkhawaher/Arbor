import type { Boolean, EmptyRequest } from "@shared/proto/cline/common"
import { useCallback, useEffect } from "react"
import ChatView from "./components/chat/ChatView"
import HistoryView from "./components/history/HistoryView"
import McpView from "./components/mcp/configuration/McpConfigurationView"
import ProviderSetupView from "./components/onboarding/ProviderSetupView"
import { SessionModelView } from "./components/settings/SessionModelView"
import { SettingsTabView } from "./components/settings/SettingsTabView"
import SettingsView from "./components/settings/SettingsView"
import WorkspaceTrustView from "./components/welcome/WorkspaceTrustView"
import WorktreesView from "./components/worktrees/WorktreesView"
import { useExtensionState } from "./context/ExtensionStateContext"
import { useKeepTaskId } from "./hooks/useKeepTaskId"
import { Providers } from "./Providers"
import { UiServiceClient } from "./services/grpc-client"

const AppContent = () => {
	const {
		didHydrateState,
		showWelcome,
		untrustedWorkspacePath,
		shouldShowAnnouncement,
		showMcp,
		mcpTab,
		showSettings,
		sessionModelOnly,
		settingsNavigationRequest,
		showHistory,
		showWorktrees,
		showAnnouncement,
		setShowAnnouncement,
		setShouldShowAnnouncement,
		closeMcpView,
		navigateToHistory,
		hideSettings,
		hideHistory,
		hideWorktrees,
		hideAnnouncement,
		currentTaskItem,
		settingsTab,
	} = useExtensionState()
	useKeepTaskId(currentTaskItem?.id)
	const showUpdateAnnouncementModal = useCallback(() => {
		setShowAnnouncement(true)
		UiServiceClient.onDidShowAnnouncement({} as EmptyRequest)
			.then((response: Boolean) => {
				setShouldShowAnnouncement(response.value)
			})
			.catch((error) => {
				console.error("Failed to acknowledge announcement:", error)
			})
	}, [setShouldShowAnnouncement, setShowAnnouncement])

	useEffect(() => {
		if (!didHydrateState || showWelcome || !shouldShowAnnouncement || showAnnouncement) {
			return
		}
		showUpdateAnnouncementModal()
	}, [didHydrateState, showWelcome, shouldShowAnnouncement, showAnnouncement, showUpdateAnnouncementModal])

	if (!didHydrateState) {
		return null
	}

	// Arbor: an open task can be read before a model is set up, such as the example's recorded ones.
	if (showWelcome && !currentTaskItem) {
		return <ProviderSetupView />
	}

	// Arbor: the Settings tab shows only Settings.
	if (settingsTab) {
		return <SettingsTabView />
	}

	if (untrustedWorkspacePath) {
		return <WorkspaceTrustView path={untrustedWorkspacePath} />
	}

	return (
		<div className="flex h-screen w-full flex-col">
			{showSettings &&
				(sessionModelOnly ? (
					<SessionModelView onDone={hideSettings} />
				) : (
					<SettingsView navigationRequest={settingsNavigationRequest} onDone={hideSettings} />
				))}
			{showHistory && <HistoryView onDone={hideHistory} />}
			{showMcp && <McpView initialTab={mcpTab} onDone={closeMcpView} />}
			{showWorktrees && <WorktreesView onDone={hideWorktrees} />}
			{/* Do not conditionally load ChatView, it's expensive and there's state we don't want to lose (user input, disableInput, askResponse promise, etc.) */}
			<ChatView
				hideAnnouncement={hideAnnouncement}
				isHidden={showSettings || showHistory || showMcp || showWorktrees}
				showAnnouncement={showAnnouncement}
				showHistoryView={navigateToHistory}
			/>
		</div>
	)
}

const App = () => {
	return (
		<Providers>
			<AppContent />
		</Providers>
	)
}

export default App
