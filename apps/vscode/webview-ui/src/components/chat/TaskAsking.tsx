// Auto or Bypass: whether this tab's task asks before it acts. Beside Plan and Act; only the user sets it, here.
import { StringRequest } from "@shared/proto/cline/common"
import { type Asking, BYPASS_WARNING } from "@shared/task-asking"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { cn } from "@/lib/utils"
import { StateServiceClient } from "@/services/grpc-client"

const CHOICES: { asking: Asking; label: string; title: string }[] = [
	{
		asking: "auto",
		label: "Auto",
		title: "Arbor asks before it acts, except for what the auto-approve settings allow.",
	},
	{ asking: "bypass", label: "Bypass", title: BYPASS_WARNING },
]

export const AskingSwitch = () => {
	const chosen = useExtensionState().asking ?? "auto"
	const choose = (asking: Asking) => {
		if (asking !== chosen) {
			StateServiceClient.setTaskAsking(StringRequest.create({ value: asking })).catch((error) =>
				console.error("Failed to choose Auto or Bypass:", error),
			)
		}
	}
	return (
		<div
			aria-label="Whether this task asks before it acts"
			className="flex shrink-0 overflow-hidden rounded-xl border border-solid border-(--vscode-input-border)"
			role="radiogroup">
			{CHOICES.map(({ asking, label, title }) => (
				<button
					aria-checked={asking === chosen}
					className={cn(
						"cursor-pointer border-0 bg-transparent px-2 pt-0.5 pb-px text-xs text-input-foreground",
						asking === chosen &&
							(asking === "bypass" ? "bg-amber-500 text-black" : "bg-(--vscode-focusBorder) text-white"),
					)}
					key={asking}
					onClick={() => choose(asking)}
					role="radio"
					title={title}
					type="button">
					{label}
				</button>
			))}
		</div>
	)
}

/** In place of the auto-approve bar, whose switches don't count in Bypass. */
export const BypassNotice = () => (
	<div
		className="mx-3.5 my-2 flex gap-2 border-0 border-l-2 border-solid border-amber-500 pl-2 text-xs text-amber-500"
		role="note">
		<span aria-hidden="true" className="codicon codicon-warning" />
		<span>{BYPASS_WARNING}</span>
	</div>
)
