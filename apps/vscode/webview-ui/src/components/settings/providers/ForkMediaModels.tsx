// Fork: the models of the media tools (generate_image, edit_image, generate_speech, transcribe_audio, generate_video),
// kept in VS Code's settings (arbor.media.*Model). A tool is offered when its model is set, or the server's list has models that do it.
import { EmptyRequest, KeyValuePair } from "@shared/proto/cline/common"
import { useEffect, useState } from "react"
import { UiServiceClient } from "@/services/grpc-client"

const FIELDS: { key: string; label: string; hint: string; isModel: boolean }[] = [
	{ key: "imageModel", label: "Pictures", hint: "/images/generations (generate_image)", isModel: true },
	{
		key: "imageEditModel",
		label: "Picture changes",
		hint: "/images/edits (edit_image); empty: the picture model",
		isModel: true,
	},
	{ key: "speechModel", label: "Speech", hint: "/audio/speech (generate_speech)", isModel: true },
	{ key: "speechVoice", label: "Voice", hint: "the voice speech is made in; empty: the model's own", isModel: false },
	{
		key: "transcriptionModel",
		label: "Transcripts",
		hint: "/audio/transcriptions and /translations (transcribe_audio)",
		isModel: true,
	},
	{ key: "videoModel", label: "Videos", hint: "/videos (generate_video)", isModel: true },
]

/** reload: another number reads them again (the server's address or its list changed). */
export function ForkMediaModels({ availableModels, reload = 0 }: { availableModels: string[]; reload?: number }) {
	const [values, setValues] = useState<Record<string, string>>()
	const [server, setServer] = useState<Record<string, string>>({})
	const [auto, setAuto] = useState(true)
	const [listed, setListed] = useState<string[]>([])
	const [saved, setSaved] = useState<string>()

	// biome-ignore lint/correctness/useExhaustiveDependencies: reload asks again
	useEffect(() => {
		let current = true
		UiServiceClient.getMediaModels(EmptyRequest.create({}))
			.then((answer) => {
				if (!current) return
				const { server: found, listed: ids, auto: picks, ...chosen } = JSON.parse(answer.value || "{}")
				setListed(ids ?? [])
				setAuto(picks !== false)
				setServer(found ?? {})
				setValues(chosen)
			})
			.catch((error) => console.error("Failed to read the media models:", error))
		return () => {
			current = false
		}
	}, [reload])

	const save = (key: string, value: string) => {
		UiServiceClient.setMediaModel(KeyValuePair.create({ key, value: value.trim() }))
			.then(() => setSaved(key))
			.catch((error) => console.error("Failed to save the media model:", error))
	}

	if (!values) {
		return null
	}
	return (
		<div className="mt-4" data-testid="fork-media-models">
			<div className="font-medium mb-1">Media models</div>
			<p className="text-xs mt-0 mb-2" style={{ color: "var(--vscode-descriptionForeground)" }}>
				The models that make pictures, speech and videos, and transcribe. Leave one empty and the agent chooses for each
				job from the server's list, if it says what its models do. A model you set does the job unless the agent names
				another: pick from the server's list (load it with the refresh button above) or type a name. Open sessions follow
				once they are idle.
			</p>
			<datalist id="fork-media-model-list">
				{[...new Set([...listed, ...availableModels])].map((model) => (
					<option key={model} value={model} />
				))}
			</datalist>
			{FIELDS.map((field) => (
				<label className="flex flex-col mb-2" key={field.key}>
					<span className="text-sm">
						{field.label}{" "}
						<span className="text-xs" style={{ color: "var(--vscode-descriptionForeground)" }}>
							{field.hint}
							{saved === field.key ? " · saved" : ""}
							{/* The settings are shared by all providers: a model set for another server. */}
							{field.isModel && values[field.key] && listed.length > 0 && !listed.includes(values[field.key])
								? " · not in this server's list"
								: ""}
						</span>
					</span>
					<input
						aria-label={field.label}
						className="w-full px-2 py-1 rounded-xs"
						defaultValue={values[field.key] ?? ""}
						list={field.isModel ? "fork-media-model-list" : undefined}
						onBlur={(event) => {
							if (event.target.value.trim() !== (values[field.key] ?? "")) {
								setValues({ ...values, [field.key]: event.target.value.trim() })
								save(field.key, event.target.value)
							}
						}}
						placeholder={
							server[field.key]
								? "the agent chooses from the server's list"
								: field.key === "imageEditModel"
									? "the picture model"
									: field.isModel
										? auto
											? "not offered: the server's list has none"
											: "not offered: automatic models are off"
										: "the model's own"
						}
						style={{
							background: "var(--vscode-input-background)",
							color: "var(--vscode-input-foreground)",
							border: "1px solid var(--vscode-input-border, transparent)",
						}}
					/>
				</label>
			))}
		</div>
	)
}
