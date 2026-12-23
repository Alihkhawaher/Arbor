import type { ClineMessage } from "@shared/ExtensionMessage"
import { CLINE_API_KEY_NEEDED_MESSAGE, CLINE_PASS_GONE_MESSAGE } from "@shared/utils/cline"
import { memo } from "react"
import ClineFreeModelLimitError from "@/components/chat/ClineFreeModelLimitError"
import ClineFreePromotionEndedError from "@/components/chat/ClineFreePromotionEndedError"
import { Button } from "@/components/ui/button"
import { useRowState } from "@/context/fork-row-state"
import { isRetiredProvider } from "@/utils/retiredProvider"
import { ClineError, ClineErrorType, MODEL_NOT_FOUND_GUIDANCE } from "../../../../src/services/error/ClineError"

const _errorColor = "var(--vscode-errorForeground)"

interface ErrorRowProps {
	message: ClineMessage
	errorType: "error" | "mistake_limit_reached" | "diff_error" | "clineignore_error"
	apiRequestFailedMessage?: string
	apiReqStreamingFailedMessage?: string
}

const ErrorRow = memo((props: ErrorRowProps) => {
	const { message, errorType, apiRequestFailedMessage, apiReqStreamingFailedMessage } = props
	const { navigateToSettings } = useRowState()
	const rawApiError = apiRequestFailedMessage || apiReqStreamingFailedMessage

	// An error that only Settings can solve: its text, and the way there.
	const renderSettingsError = (text: string) => (
		<div className="flex flex-col items-start gap-2">
			<p className="m-0 text-error wrap-anywhere">{text}</p>
			<Button onClick={() => navigateToSettings("api-config")} size="sm" variant="secondary">
				Open settings
			</Button>
		</div>
	)

	const renderErrorContent = () => {
		switch (errorType) {
			case "error":
			case "mistake_limit_reached":
				// A task or setting of an earlier version that still names ClinePass
				if (message.text === CLINE_PASS_GONE_MESSAGE || rawApiError?.includes(CLINE_PASS_GONE_MESSAGE)) {
					return renderSettingsError(CLINE_PASS_GONE_MESSAGE)
				}

				// Handle API request errors with special error parsing
				if (rawApiError) {
					// FIXME: ClineError parsing should not be applied to non-Cline providers, but it seems we're using clineErrorMessage below in the default error display
					const clineError = ClineError.parse(rawApiError)
					const errorMessage = clineError?._error?.message || clineError?.message || rawApiError
					const requestId = clineError?._error?.request_id
					const providerId = clineError?.providerId || clineError?._error?.providerId
					const errorCode = clineError?._error?.code
					const details = clineError?._error?.details

					if (clineError?.isErrorType(ClineErrorType.ClineFreeModelLimit)) {
						return <ClineFreeModelLimitError message={details?.message || errorMessage} />
					}

					// A retired free model answers model-not-found once its promotion
					// ends — dedicated copy plus a route into the model picker,
					// since retrying the deleted model can never succeed.
					if (clineError?.isErrorType(ClineErrorType.ClineFreePromotionEnded)) {
						return <ClineFreePromotionEndedError />
					}

					// Credit, spend limit and ClinePass errors of Cline's service, also in
					// saved chats: the service's own words say what happened.
					if (
						isRetiredProvider(providerId) ||
						details?.buy_credits_url ||
						(providerId === "cline" && details?.current_balance !== undefined) ||
						errorCode === "SPEND_LIMIT_EXCEEDED" ||
						details?.code === "SPEND_LIMIT_EXCEEDED"
					) {
						return (
							<p className="m-0 whitespace-pre-wrap text-error wrap-anywhere">
								{details?.message || errorMessage}
								{requestId && <div>Request ID: {requestId}</div>}
							</p>
						)
					}

					if (clineError?.isErrorType(ClineErrorType.RateLimit)) {
						return (
							<p className="m-0 whitespace-pre-wrap text-error wrap-anywhere">
								{errorMessage}
								{requestId && <div>Request ID: {requestId}</div>}
							</p>
						)
					}

					if (clineError?.isErrorType(ClineErrorType.QuotaExceeded)) {
						const detailMessage = clineError?._error?.details?.message || errorMessage
						return <p className="m-0 whitespace-pre-wrap text-error wrap-anywhere">{detailMessage}</p>
					}

					// A 404/405/410 is the server saying the model id or endpoint
					// path does not exist. The host already appends this guidance
					// when it can recognise the message text; add it here only
					// when the status alone carried the verdict.
					const notFoundGuidance =
						clineError?.isErrorType(ClineErrorType.NotFound) && !errorMessage.includes(MODEL_NOT_FOUND_GUIDANCE)
							? `The model or endpoint was not found. ${MODEL_NOT_FOUND_GUIDANCE}`
							: undefined

					if (clineError?.isErrorType(ClineErrorType.Auth) && providerId === "cline") {
						return renderSettingsError(
							errorMessage === CLINE_API_KEY_NEEDED_MESSAGE
								? errorMessage
								: "Cline did not accept the API key. Check it in Settings, or choose another provider.",
						)
					}

					return (
						<p className="m-0 whitespace-pre-wrap text-error wrap-anywhere flex flex-col gap-3">
							{/* Display the well-formatted error extracted from the ClineError instance */}

							<header>
								{providerId && <span className="uppercase">[{providerId}] </span>}
								{errorCode && <span>{errorCode}</span>}
								{errorMessage}
								{requestId && <div>Request ID: {requestId}</div>}
							</header>

							{notFoundGuidance && <div>{notFoundGuidance}</div>}

							{/* Windows Powershell Issue */}
							{errorMessage?.toLowerCase()?.includes("powershell") && (
								<div>
									This looks like a Windows PowerShell problem. Check that PowerShell is installed and that its
									folder is in your PATH, then restart VS Code.
								</div>
							)}

							{/* Display raw API error if different from parsed error message */}
							{errorMessage !== rawApiError && <div>{rawApiError}</div>}
						</p>
					)
				}

				// Regular error message
				return <p className="m-0 mt-0 whitespace-pre-wrap text-error wrap-anywhere">{message.text}</p>

			case "diff_error":
				return (
					<div className="flex flex-col p-2 rounded text-xs opacity-80 bg-quote text-foreground">
						<div>The model used search patterns that don't match anything in the file. Retrying...</div>
					</div>
				)

			case "clineignore_error":
				return (
					<div className="flex flex-col p-2 rounded text-xs opacity-80 bg-quote text-foreground">
						<div>
							Cline tried to access <code>{message.text}</code> which is blocked by the <code>.clineignore</code>
							file.
						</div>
					</div>
				)

			default:
				return null
		}
	}

	// For diff_error and clineignore_error, we don't show the header separately
	if (errorType === "diff_error" || errorType === "clineignore_error") {
		return renderErrorContent()
	}

	// For other error types, show header + content
	return renderErrorContent()
})

export default ErrorRow
