// The folder a new session will work in, above the message box; a click chooses another.

import { ChevronDownIcon, FolderIcon } from "@arbor/view/icons"
import { EmptyRequest } from "@shared/proto/cline/common"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { TaskServiceClient } from "@/services/grpc-client"

const nameOf = (folder: string) =>
	folder
		.replace(/[\\/]+$/, "")
		.split(/[\\/]/)
		.at(-1) || folder

export const WorkingFolderButton = () => {
	const { workingFolder, subtaskOf, projectName } = useExtensionState()
	const choose = () => {
		TaskServiceClient.chooseWorkingFolder(EmptyRequest.create()).catch((error) =>
			console.error("Failed to choose the working folder:", error),
		)
	}
	return (
		<div className="mx-[15px] mt-2 flex min-w-0">
			<button
				aria-label={`Working folder: ${workingFolder ?? "none"}. Choose another.`}
				className="inline-flex min-w-0 cursor-pointer items-center gap-1 rounded-sm border-0 bg-transparent px-1 py-0.5 text-xs text-description hover:bg-toolbar-hover hover:text-foreground"
				data-testid="working-folder"
				onClick={choose}
				title={workingFolder ? `This session will work in ${workingFolder}` : "Choose the folder this session works in"}
				type="button">
				<FolderIcon className="size-3 shrink-0" />
				<span className="overflow-hidden text-ellipsis whitespace-nowrap">
					{workingFolder ? nameOf(workingFolder) : "Choose a folder"}
				</span>
				<ChevronDownIcon className="size-3 shrink-0" />
			</button>
			{projectName && !subtaskOf && (
				<span className="ml-2 min-w-0 self-center overflow-hidden text-ellipsis whitespace-nowrap text-xs text-description">
					Project “{projectName}”
				</span>
			)}
			{subtaskOf && (
				<span className="ml-2 min-w-0 self-center overflow-hidden text-ellipsis whitespace-nowrap text-xs text-description">
					Sub task of “{subtaskOf}”
				</span>
			)}
		</div>
	)
}
