import { Mode } from "@shared/storage/types"
import { useProviderConfig } from "@/hooks/useProviderConfig"
import ClineModelPicker from "../ClineModelPicker"
import { ApiKeyField } from "../common/ApiKeyField"
import { useProviderApiKeyField } from "../utils/useProviderApiKeyField"

/**
 * Props for the ClineProvider component
 */
interface ClineProviderProps {
	showModelOptions: boolean
	isPopup?: boolean
	currentMode: Mode
	initialModelTab?: "recommended" | "free"
}

/**
 * The Cline provider configuration component
 */
export const ClineProvider = ({ showModelOptions, isPopup, currentMode, initialModelTab }: ClineProviderProps) => {
	const { config, write } = useProviderConfig("cline")
	const { savedApiKeyMask, handleApiKeyChange } = useProviderApiKeyField({
		apiKeyLength: config?.apiKeyLength,
		providerName: "Cline",
		write,
	})

	return (
		<div>
			<ApiKeyField initialValue={savedApiKeyMask} onChange={handleApiKeyChange} providerName="Cline" />

			{showModelOptions && (
				<ClineModelPicker
					currentMode={currentMode}
					initialTab={initialModelTab}
					isPopup={isPopup}
					showProviderRouting={true}
				/>
			)}
		</div>
	)
}
