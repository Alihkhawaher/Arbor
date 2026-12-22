// Fork: the row of a connector tool (connectors_find, _guide, _describe, _read, _act, _status, _test): what it does,
// on which connector and action, with the arguments, so an approval says what it is for (sdk/fork-connectors-display.ts).
import type { ClineSayTool } from "@shared/ExtensionMessage"

const TITLES: Record<string, { ask: string; done: string }> = {
	connectors_find: { ask: "Cline wants to search the connectors:", done: "Cline searched the connectors:" },
	connectors_guide: { ask: "Cline wants to read a connector's guide:", done: "Cline read a connector's guide:" },
	connectors_describe: { ask: "Cline wants to read a connector action:", done: "Cline read a connector action:" },
	connectors_status: { ask: "Cline wants to see the connectors' state", done: "Cline looked at the connectors' state" },
	connectors_read: { ask: "Cline wants to run a connector action that only looks:", done: "Cline ran a connector action:" },
	connectors_act: {
		ask: "Cline wants to run a connector action that changes something:",
		done: "Cline ran a connector action that changes something:",
	},
	connectors_test: { ask: "Cline wants to run a connector's tests:", done: "Cline ran a connector's tests:" },
}

export function ForkConnectorRow({
	tool,
	isAsk,
	headerClassName,
}: {
	tool: ClineSayTool
	isAsk: boolean
	headerClassName: string
}) {
	const title = TITLES[tool.path ?? ""] ?? { ask: "Cline wants to use a connector:", done: "Cline used a connector:" }
	return (
		<div data-testid="fork-connector-row">
			<div className={headerClassName}>
				<span className="codicon codicon-plug" style={{ marginBottom: "-1.5px" }} />
				<span className="font-bold">{isAsk ? title.ask : title.done}</span>
			</div>
			{tool.content && (
				<div className="bg-code border border-editor-group-border rounded-xs py-[9px] px-2.5 select-text whitespace-pre-wrap break-words font-mono text-sm">
					{tool.content}
				</div>
			)}
		</div>
	)
}
