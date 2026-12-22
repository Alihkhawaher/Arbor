/**
 * Fork: the browser pane. Arbor's one browser (sdk/fork-browser.ts), shown live beside the chat. The model drives it
 * through the browser tools; the user sees each step and can click, type, scroll and go to an address in the same
 * page at any time. "Arbor: Open Browser" opens it by hand.
 */
import * as path from "node:path"
import * as vscode from "vscode"
import { HostProvider } from "@/hosts/host-provider"
import { ExtensionRegistryInfo } from "@/registry"
import { type BrowserInput, ForkBrowser, findInstalledBrowser } from "@/sdk/fork-browser"
import { ensureChromiumExists } from "@/services/browser/utils"
import { Logger } from "@/shared/services/Logger"

let shared: ForkBrowser | undefined
let panel: vscode.WebviewPanel | undefined

/** The browser every session shares: its profile (cookies, storage) is kept in Arbor's storage. */
export function arborBrowser(): ForkBrowser {
	shared ??= new ForkBrowser({
		profileDir: path.join(HostProvider.get().globalStorageFsPath, "arbor-browser"),
		// Chrome or Edge as installed; without either, the Chromium Cline already knew how to fetch.
		executablePath: async () => findInstalledBrowser() ?? (await ensureChromiumExists()).executablePath,
	})
	return shared
}

/** Shows the pane beside the chat without taking the focus from it. */
export function showBrowserPane(): void {
	if (panel) {
		panel.reveal(undefined, true)
		return
	}
	const browser = arborBrowser()
	panel = vscode.window.createWebviewPanel(
		`${ExtensionRegistryInfo.name}.browser`,
		"Arbor Browser",
		{ viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
		{ enableScripts: true, retainContextWhenHidden: true },
	)
	panel.webview.html = paneHtml()
	const subscriptions = [
		browser.onFrame((frame) => void panel?.webview.postMessage({ type: "frame", ...frame })),
		browser.onState((state) => void panel?.webview.postMessage({ type: "state", ...state })),
	]
	panel.webview.onDidReceiveMessage(
		async (message: { type: string; event?: BrowserInput; to?: string; width?: number; height?: number }) => {
			try {
				if (message.type === "input" && message.event) await browser.input(message.event)
				else if (message.type === "size" && message.width && message.height)
					await browser.resize(message.width, message.height)
				else if (message.type === "navigate" && message.to) {
					const to = message.to
					await browser.navigate(to === "back" || to === "forward" || to === "reload" ? to : { url: to })
				}
			} catch (error) {
				Logger.warn(`[Arbor browser] ${(error as Error).message}`)
				void panel?.webview.postMessage({ type: "error", text: (error as Error).message })
			}
		},
	)
	panel.onDidDispose(() => {
		for (const unsubscribe of subscriptions) unsubscribe()
		panel = undefined
	})
}

export function registerBrowserPanel(context: vscode.ExtensionContext): void {
	context.subscriptions.push(
		vscode.commands.registerCommand(ExtensionRegistryInfo.commands.OpenBrowser, async () => {
			showBrowserPane()
			try {
				await arborBrowser().ensurePage()
			} catch (error) {
				void vscode.window.showErrorMessage((error as Error).message)
			}
		}),
		{ dispose: () => void shared?.close() },
	)
}

function paneHtml(): string {
	const nonce = Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join("")
	return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">
	body { margin: 0; padding: 0; display: flex; flex-direction: column; height: 100vh; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
	.bar { display: flex; gap: 4px; align-items: center; padding: 4px 6px; border-bottom: 1px solid var(--vscode-panel-border); }
	.bar button { background: none; border: none; color: var(--vscode-foreground); cursor: pointer; padding: 2px 6px; border-radius: 3px; font-size: 14px; }
	.bar button:hover { background: var(--vscode-toolbar-hoverBackground); }
	.bar input { flex: 1; min-width: 0; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, transparent); padding: 3px 6px; border-radius: 3px; font: inherit; }
	.driving { display: none; padding: 1px 8px; border-radius: 9px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); font-size: 11px; white-space: nowrap; }
	.driving.on { display: inline-block; }
	.view { flex: 1; overflow: auto; outline: none; position: relative; }
	.view:focus { box-shadow: inset 0 0 0 1px var(--vscode-focusBorder); }
	.view img { width: 100%; height: auto; display: block; user-select: none; -webkit-user-drag: none; }
	.empty { padding: 24px; opacity: 0.7; line-height: 1.5; }
	.error { display: none; padding: 4px 8px; color: var(--vscode-errorForeground); font-size: 12px; }
</style>
</head>
<body>
<div class="bar">
	<button id="back" title="Back">&#8592;</button>
	<button id="forward" title="Forward">&#8594;</button>
	<button id="reload" title="Reload">&#8635;</button>
	<input id="address" placeholder="Type an address, for example localhost:3000" spellcheck="false">
	<span id="driving" class="driving">Arbor is using the page</span>
</div>
<div id="error" class="error"></div>
<div id="view" class="view" tabindex="0">
	<div id="empty" class="empty">Arbor's browser. Type an address above, or ask the model to open the page it is building. Click the page to use it yourself; the model sees what you did.</div>
	<img id="frame" alt="" hidden>
</div>
<script nonce="${nonce}">
	const vscode = acquireVsCodeApi();
	const frame = document.getElementById("frame");
	const view = document.getElementById("view");
	const address = document.getElementById("address");
	const driving = document.getElementById("driving");
	const errorLine = document.getElementById("error");
	let size = { width: 1280, height: 800 };
	const post = (message) => vscode.postMessage(message);
	const at = (e) => {
		const r = frame.getBoundingClientRect();
		return { x: Math.round((e.clientX - r.left) / r.width * size.width), y: Math.round((e.clientY - r.top) / r.height * size.height) };
	};
	const buttons = ["left", "middle", "right"];
	let lastMove = 0;
	frame.addEventListener("mousedown", (e) => { view.focus(); e.preventDefault(); post({ type: "input", event: { type: "mouse", action: "down", ...at(e), button: buttons[e.button] || "left", clickCount: e.detail || 1 } }); });
	frame.addEventListener("mouseup", (e) => { e.preventDefault(); post({ type: "input", event: { type: "mouse", action: "up", ...at(e), button: buttons[e.button] || "left", clickCount: e.detail || 1 } }); });
	frame.addEventListener("mousemove", (e) => { const now = Date.now(); if (now - lastMove < 50) return; lastMove = now; post({ type: "input", event: { type: "mouse", action: "move", ...at(e) } }); });
	frame.addEventListener("contextmenu", (e) => e.preventDefault());
	view.addEventListener("wheel", (e) => { if (frame.hidden) return; e.preventDefault(); post({ type: "input", event: { type: "wheel", ...at(e), dx: e.deltaX, dy: e.deltaY } }); }, { passive: false });
	view.addEventListener("keydown", (e) => { if (frame.hidden) return; e.preventDefault(); post({ type: "input", event: { type: "key", action: "down", key: e.key } }); });
	view.addEventListener("keyup", (e) => { if (frame.hidden) return; e.preventDefault(); post({ type: "input", event: { type: "key", action: "up", key: e.key } }); });
	// The page is laid out at the pane's size, as in a browser window.
	let sizeTimer;
	new ResizeObserver(() => {
		clearTimeout(sizeTimer);
		sizeTimer = setTimeout(() => post({ type: "size", width: view.clientWidth, height: view.clientHeight }), 200);
	}).observe(view);
	address.addEventListener("keydown", (e) => { if (e.key === "Enter" && address.value.trim()) post({ type: "navigate", to: address.value.trim() }); });
	for (const id of ["back", "forward", "reload"]) document.getElementById(id).addEventListener("click", () => post({ type: "navigate", to: id }));
	window.addEventListener("message", (event) => {
		const m = event.data;
		if (m.type === "frame") {
			size = { width: m.width, height: m.height };
			frame.src = "data:image/jpeg;base64," + m.data;
			frame.hidden = false;
			document.getElementById("empty").hidden = true;
		} else if (m.type === "state") {
			if (document.activeElement !== address) address.value = m.url && m.url !== "about:blank" ? m.url : "";
			driving.classList.toggle("on", !!m.driving);
			errorLine.style.display = "none";
		} else if (m.type === "error") {
			errorLine.textContent = m.text;
			errorLine.style.display = "block";
		}
	});
</script>
</body>
</html>`
}
