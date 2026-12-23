// Fork: the page of an Omni Server: a server that does chat, pictures, speech and video behind one OpenAI-style
// address. The address (and a key, if it has one) is all it needs: the chat models come from the server's list, and the
// media models below them are picked from it too. It has its own address and key, apart from OpenAI Compatible's.
import { openAiModelInfoSafeDefaults } from "@shared/api"
import { fromProtobufModelInfo } from "@shared/proto-conversions/models/typeConversion"
import type { Mode } from "@shared/storage/types"
import { VSCodeButton, VSCodeCheckbox, VSCodeDropdown, VSCodeOption } from "@vscode/webview-ui-toolkit/react"
import { useCallback, useEffect, useRef, useState } from "react"
import { fromProtobufProviderModelOverrides, type ProviderModelOverrides, useProviderConfig } from "@/hooks/useProviderConfig"
import { useProviderModels } from "@/hooks/useProviderModels"
import { ApiKeyField } from "../common/ApiKeyField"
import { DebouncedTextField } from "../common/DebouncedTextField"
import { ModelInfoView } from "../common/ModelInfoView"
import { DropdownContainer } from "../common/ModelSelector"
import ReasoningEffortSelector from "../ReasoningEffortSelector"
import { reasoningEffortPatch } from "../utils/reasoningEffort"
import { useProviderApiKeyField } from "../utils/useProviderApiKeyField"
import { ForkMediaModels } from "./ForkMediaModels"

const OMNI = "omni"
const NAME = "Omni Server"
const DEFAULT_ADDRESS = "http://localhost:8080/v1"
/** The list is asked for this long after the address or the key was last typed in. */
const AFTER_TYPING_MS = 500
const OTHER = "__other__"

interface ForkOmniProviderProps {
	showModelOptions: boolean
	isPopup?: boolean
	currentMode: Mode
}

type NumberSetting = "contextWindow" | "maxTokens" | "temperature"

const NUMBERS: { key: NumberSetting; label: string }[] = [
	{ key: "contextWindow", label: "Context Window Size" },
	{ key: "maxTokens", label: "Max Output Tokens" },
	{ key: "temperature", label: "Temperature" },
]

/** -1 is Cline's "not set". */
function shownNumber(value: number | undefined): string {
	return typeof value === "number" && Number.isFinite(value) && value !== -1 ? String(value) : ""
}

export const ForkOmniProvider = ({ showModelOptions, isPopup, currentMode }: ForkOmniProviderProps) => {
	const { config, write, commitSelection, reasoningEffort } = useProviderConfig(OMNI)
	const { models, error, isLoading, refresh, fingerprint } = useProviderModels(OMNI)
	const [byButton, setByButton] = useState(false)
	const [otherModel, setOtherModel] = useState(false)
	const [settingsOpen, setSettingsOpen] = useState(false)
	const [notANumber, setNotANumber] = useState<NumberSetting>()
	const [asked, setAsked] = useState(0)

	const reload = useCallback(async () => {
		await refresh()
		setAsked((times) => times + 1)
	}, [refresh])

	const timer = useRef<ReturnType<typeof setTimeout>>()
	useEffect(() => () => clearTimeout(timer.current), [])
	/** Saves the address or the key, then asks that server for its models. */
	const save = useCallback(
		async (patch: { baseUrl?: string; apiKey?: string }) => {
			setByButton(false)
			await write(patch)
			clearTimeout(timer.current)
			timer.current = setTimeout(() => void reload(), AFTER_TYPING_MS)
		},
		[reload, write],
	)
	const { savedApiKeyMask, handleApiKeyChange } = useProviderApiKeyField({
		apiKeyLength: config?.apiKeyLength,
		providerName: NAME,
		write: save,
	})

	const ids = Object.keys(models)
	const selection = currentMode === "plan" ? config?.planSelection : config?.actSelection
	const modelId = selection?.modelId ?? ""
	const isListed = ids.includes(modelId)
	const listed = models[modelId]
	const saved = fromProtobufProviderModelOverrides(selection?.overrides) ?? {}
	// What was changed here and is still being saved; a second change then builds on it.
	const pending = useRef<{ modelId: string; overrides: ProviderModelOverrides }>()
	const current = () => (pending.current?.modelId === modelId ? pending.current.overrides : saved)
	const overrides = current()
	const base = listed ?? (selection?.modelInfo ? fromProtobufModelInfo(selection.modelInfo) : openAiModelInfoSafeDefaults)
	const modelInfo = {
		...base,
		contextWindow: overrides.contextWindow ?? base.contextWindow,
		maxTokens: overrides.maxTokens ?? base.maxTokens,
		temperature: overrides.temperature ?? base.temperature,
		supportsImages: overrides.supportsVision ?? base.supportsImages,
	}

	const choose = (id: string) => {
		if (id.trim()) {
			void commitSelection(currentMode, { providerId: OMNI, modelId: id.trim() }).catch((failure) =>
				console.error("Failed to choose the Omni Server's model:", failure),
			)
		}
	}
	const change = <K extends keyof ProviderModelOverrides>(key: K, value: ProviderModelOverrides[K] | undefined) => {
		if (!modelId) {
			return
		}
		const next = { ...current(), [key]: value }
		if (value === undefined) {
			delete next[key]
		}
		const mine = { modelId, overrides: next }
		pending.current = mine
		void commitSelection(currentMode, { providerId: OMNI, modelId, overrides: next })
			.catch((failure) => console.error("Failed to save the Omni Server's model settings:", failure))
			.finally(() => {
				if (pending.current === mine) {
					pending.current = undefined
				}
			})
	}
	const changeNumber = (key: NumberSetting, text: string) => {
		const value = text.trim() ? Number(text.trim()) : undefined
		if (value !== undefined && !Number.isFinite(value)) {
			setNotANumber(key)
			return
		}
		setNotANumber(undefined)
		if (shownNumber(value) !== shownNumber(modelInfo[key])) {
			change(key, value)
		}
	}

	return (
		<div data-testid="fork-omni-provider">
			<DebouncedTextField
				initialValue={config?.baseUrl || ""}
				onChange={(value) =>
					void save({ baseUrl: value.trim() }).catch((failure) =>
						console.error("Failed to save the Omni Server's address:", failure),
					)
				}
				placeholder={`Default: ${DEFAULT_ADDRESS}`}
				style={{ width: "100%" }}
				type="text">
				<span style={{ fontWeight: 500 }}>Server address</span>
			</DebouncedTextField>
			<p className="text-xs mt-1 mb-2 text-description">
				One server for chat, pictures, speech and video, with an OpenAI-style API: its address, up to and including /v1.
			</p>

			<ApiKeyField
				helpText="Only if the server asks for one. It is stored locally and sent only to this server."
				initialValue={savedApiKeyMask}
				label="API Key (optional)"
				onChange={handleApiKeyChange}
				providerName={NAME}
			/>

			<div className="flex items-center gap-1">
				<label htmlFor="fork-omni-model">
					<span style={{ fontWeight: 500 }}>Chat model</span>
				</label>
				<VSCodeButton
					appearance="icon"
					aria-label="Refresh the model list"
					disabled={isLoading}
					onClick={() => {
						setByButton(true)
						void reload()
					}}
					title="Load the server's model list again">
					<span className="codicon codicon-refresh" />
				</VSCodeButton>
				{isLoading ? (
					<span className="text-xs text-description">Loading models…</span>
				) : (
					byButton &&
					!error && (
						<span className="text-xs text-description" role="status">
							{ids.length} chat model{ids.length === 1 ? "" : "s"}
						</span>
					)
				)}
			</div>
			{error && !isLoading && (
				<div className="text-error text-sm mb-1" role="alert">
					{error}
				</div>
			)}
			{!error && !isLoading && fingerprint && ids.length === 0 && (
				<div className="text-sm mb-1" role="status">
					The server lists no chat models.
				</div>
			)}
			{ids.length > 0 && (
				<DropdownContainer className="dropdown-container">
					<VSCodeDropdown
						aria-label="Chat model"
						className="w-full"
						id="fork-omni-model"
						// Built again when the list or the choice changes: the dropdown ignores a new value for new options.
						key={`${modelId}:${otherModel}:${ids.join("\u0000")}`}
						onChange={(event) => {
							const chosen = (event.target as HTMLSelectElement).value
							setOtherModel(chosen === OTHER)
							if (chosen !== OTHER) {
								choose(chosen)
							}
						}}
						value={isListed && !otherModel ? modelId : otherModel ? OTHER : ""}>
						{!isListed && (
							<VSCodeOption value="">{modelId ? `${modelId} (not in the list)` : "Choose a model"}</VSCodeOption>
						)}
						{ids.map((id) => (
							<VSCodeOption className="break-words whitespace-normal max-w-full" key={id} value={id}>
								{id}
							</VSCodeOption>
						))}
						<VSCodeOption value={OTHER}>Another model ID…</VSCodeOption>
					</VSCodeDropdown>
				</DropdownContainer>
			)}
			{(otherModel || (ids.length === 0 && !isLoading)) && (
				<DebouncedTextField
					initialValue={modelId}
					onChange={choose}
					placeholder="Model ID, as the server knows it"
					style={{ width: "100%", marginTop: 4 }}
				/>
			)}

			{modelId && (
				<>
					<button
						aria-expanded={settingsOpen}
						className="flex items-center my-2 p-0 border-0 bg-transparent text-description cursor-pointer font-bold uppercase"
						onClick={() => setSettingsOpen((open) => !open)}
						type="button">
						<span className={`codicon codicon-chevron-${settingsOpen ? "down" : "right"} mr-1`} />
						Model Configuration
					</button>
					{settingsOpen && (
						<div className="mb-2">
							<p className="text-xs mt-0 mb-2 text-description">
								Taken from the server's list when it says; a value typed here is used instead. Empty one to go
								back.
							</p>
							<VSCodeCheckbox
								checked={!!modelInfo.supportsImages}
								onChange={(event: any) => {
									const checked = event.target.checked === true
									if (checked !== !!modelInfo.supportsImages) {
										change("supportsVision", checked)
									}
								}}>
								Supports Images
							</VSCodeCheckbox>
							<div className="flex gap-2.5">
								{NUMBERS.map(({ key, label }) => (
									<div className="flex-1" key={`${modelId}:${key}`}>
										<DebouncedTextField
											initialValue={shownNumber(modelInfo[key])}
											onChange={(value) => changeNumber(key, value)}
											placeholder="not set"
											style={{ width: "100%" }}>
											<span style={{ fontWeight: 500 }}>{label}</span>
										</DebouncedTextField>
										{notANumber === key && <div role="alert">{label} must be a number.</div>}
									</div>
								))}
							</div>
						</div>
					)}
				</>
			)}

			{showModelOptions && (
				<>
					<ReasoningEffortSelector
						currentMode={currentMode}
						onEffortChange={(effort) => {
							void write(reasoningEffortPatch(effort)).catch((failure) =>
								console.error("Failed to save the Omni Server's reasoning effort:", failure),
							)
						}}
						value={reasoningEffort}
					/>
					{modelId && <ModelInfoView isPopup={isPopup} modelInfo={modelInfo} selectedModelId={modelId} />}
				</>
			)}
			{!isPopup && <ForkMediaModels availableModels={[]} reload={asked} />}
		</div>
	)
}
