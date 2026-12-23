import {
	type DialogDismissKey,
	isAnyKeyDismiss,
} from "../../utils/dialog-keys";

/**
 * Key handling for the OAuth waiting screen: any (unmodified) key cancels the
 * pending auth attempt; modifier-held keys are ignored.
 *
 * This screen must never depend on Esc alone: it is non-interactive, it may be
 * waiting on a browser flow that never completes, and Esc is the least reliably
 * delivered key across terminals (notably on Windows, where console input
 * layers can swallow it). Modifier-held keys are ignored so that holding
 * Cmd/Ctrl to click the auth link never cancels the flow mid-click.
 */
export function resolveOAuthWaitKeyAction(
	key: DialogDismissKey,
): "cancel" | "ignore" {
	return isAnyKeyDismiss(key) ? "cancel" : "ignore";
}
