/**
 * Fork: the vault's tab: browse, search, add, rename, change and remove secrets, and see who used each one. What it
 * may ask for is in sdk/fork-vault-page.ts; a value reaches the page only when the user presses Show.
 */
import { randomBytes } from "node:crypto"
import * as vscode from "vscode"
import { ExtensionRegistryInfo } from "@/registry"
import { SECRET_KINDS, type Vault } from "@/sdk/fork-vault"
import { answerVaultPage, type VaultPageRequest } from "@/sdk/fork-vault-page"

let panel: vscode.WebviewPanel | undefined
let refreshTimer: ReturnType<typeof setTimeout> | undefined

/** Shows the list again soon, after a connector, the model's request or another tab used or changed the vault. */
export function refreshVaultPanel(): void {
	if (!panel) {
		return
	}
	clearTimeout(refreshTimer)
	refreshTimer = setTimeout(() => void panel?.webview.postMessage({ type: "stale" }), 200)
}

export function showVaultPanel(vault: () => Vault): void {
	if (panel) {
		panel.reveal()
		return
	}
	const opened = vscode.window.createWebviewPanel(
		`${ExtensionRegistryInfo.name}.vault`,
		"Arbor Vault",
		vscode.ViewColumn.Active,
		// Kept while hidden, so an edit isn't lost by a look at another tab; a shown value is hidden then.
		{ enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] },
	)
	panel = opened
	opened.webview.onDidReceiveMessage(async (request: VaultPageRequest) => {
		const replies = await answerVaultPage(request, {
			vault,
			copy: async (text) => vscode.env.clipboard.writeText(text),
			confirmRemove: async (name) =>
				(await vscode.window.showWarningMessage(
					`Remove "${name}" from the vault? Connectors that use it will ask for it again. It can't be undone.`,
					{ modal: true },
					"Remove",
				)) === "Remove",
		})
		for (const reply of replies) {
			void opened.webview.postMessage(reply)
		}
	})
	opened.onDidChangeViewState(() => void opened.webview.postMessage({ type: opened.visible ? "stale" : "hidden" }))
	opened.onDidDispose(() => {
		panel = undefined
	})
	opened.webview.html = html()
}

function html(): string {
	const nonce = randomBytes(18).toString("hex")
	const kinds = SECRET_KINDS.map((kind) => `<option value="${kind}">${kind.replace("_", " ")}</option>`).join("")
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">
	* { box-sizing: border-box; }
	[hidden] { display: none !important; }
	body { margin: 0; padding: 0; height: 100vh; display: flex; flex-direction: column; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
	.bar { display: flex; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--vscode-panel-border); }
	.bar input { flex: 1; min-width: 0; }
	input, select, textarea { width: 100%; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); padding: 5px 7px; border-radius: 3px; font: inherit; }
	input:focus, select:focus, textarea:focus, button:focus-visible, .row:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
	textarea { font-family: var(--vscode-editor-font-family); resize: vertical; min-height: 54px; }
	textarea.masked { -webkit-text-security: disc; }
	button { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: 1px solid var(--vscode-button-border, transparent); padding: 5px 11px; border-radius: 3px; cursor: pointer; font: inherit; white-space: nowrap; }
	button:hover { background: var(--vscode-button-secondaryHoverBackground); }
	button.main { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
	button.main:hover { background: var(--vscode-button-hoverBackground); }
	button:disabled { opacity: 0.5; cursor: default; }
	main { flex: 1; min-height: 0; display: flex; }
	#list { width: 300px; flex-shrink: 0; overflow: auto; border-right: 1px solid var(--vscode-panel-border); }
	.row { display: block; width: 100%; text-align: left; background: none; color: inherit; border: none; border-radius: 0; padding: 8px 12px; white-space: normal; overflow-wrap: anywhere; }
	.row:hover { background: var(--vscode-list-hoverBackground); }
	.row.on { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
	.row small, .note { opacity: 0.75; font-size: 0.92em; }
	.row small { display: block; margin-top: 2px; }
	.empty { padding: 20px 14px; opacity: 0.75; line-height: 1.5; }
	#detail { flex: 1; min-width: 0; overflow: auto; padding: 14px 18px; }
	form { max-width: 620px; }
	h2 { font-size: 1.15em; margin: 0 0 12px; overflow-wrap: anywhere; }
	h3 { font-size: 1em; margin: 24px 0 8px; }
	label { display: block; margin: 12px 0 4px; }
	.actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
	.note { margin: 4px 0 0; line-height: 1.45; }
	.push { margin-left: auto; }
	#message { min-height: 1.4em; margin-top: 10px; }
	#message.bad { color: var(--vscode-errorForeground); }
	table { border-collapse: collapse; width: 100%; max-width: 820px; }
	th, td { text-align: left; padding: 4px 12px 4px 0; border-bottom: 1px solid var(--vscode-panel-border); vertical-align: top; overflow-wrap: anywhere; }
	@media (max-width: 620px) { main { flex-direction: column; } #list { width: 100%; max-height: 40%; border-right: none; border-bottom: 1px solid var(--vscode-panel-border); } }
</style>
</head>
<body>
<div class="bar">
	<input id="search" type="search" placeholder="Search names and labels" aria-label="Search the vault" spellcheck="false">
	<button id="new" class="main">New Secret</button>
</div>
<main>
	<div id="list" data-testid="vault-list"></div>
	<div id="detail">
		<div id="none" class="empty">Pick a secret to see or change it. The model never sees a value, only the names.</div>
		<form id="form" hidden autocomplete="off">
			<h2 id="title"></h2>
			<label for="name">Name</label>
			<input id="name" maxlength="120" spellcheck="false" placeholder="weather/api_key">
			<p id="nameNote" class="note"></p>
			<label for="kind">Kind</label>
			<select id="kind">${kinds}</select>
			<label for="label">What it is for</label>
			<input id="label" maxlength="300">
			<label for="value">Value</label>
			<textarea id="value" class="masked" spellcheck="false" autocomplete="off"></textarea>
			<div class="actions">
				<button type="button" id="show">Show</button>
				<button type="button" id="copy">Copy</button>
			</div>
			<div class="actions">
				<button type="submit" id="save" class="main">Save</button>
				<button type="button" id="cancel">Cancel</button>
				<button type="button" id="remove" class="push">Remove</button>
			</div>
			<div id="message" role="status"></div>
			<div id="logPart"><h3>Who used it</h3><div id="log"></div></div>
		</form>
	</div>
</main>
<script nonce="${nonce}">
	const vscode = acquireVsCodeApi();
	const $ = (id) => document.getElementById(id);
	const post = (message) => vscode.postMessage(message);
	const fields = ["name", "kind", "label"];
	const HIDE_AFTER_MS = 30000;
	let entries = [];
	let current; // the name of the secret being edited; null for a new one; undefined for none
	let kept = {}; // the fields as saved
	let shown = ""; // the kept value, while it is on the page
	let hideTimer;

	const entry = () => entries.find((e) => e.name === current);
	const when = (ms) => ms ? new Date(ms).toLocaleString() : "never";
	const say = (text, bad) => { $("message").textContent = text || ""; $("message").classList.toggle("bad", !!bad); };
	const typedValue = () => $("value").value !== shown;
	const dirty = () => current !== undefined && (fields.some((f) => $(f).value !== kept[f]) || typedValue());

	function hideValue() {
		clearTimeout(hideTimer);
		if (!typedValue()) $("value").value = "";
		shown = "";
		$("value").classList.add("masked");
		$("show").textContent = "Show";
	}
	function buttons() {
		const isNew = current === null;
		$("save").disabled = !dirty() || !$("name").value.trim() || (isNew && !$("value").value);
		$("cancel").disabled = !dirty() && !isNew;
	}
	function fill() {
		const e = entry();
		const isNew = current === null;
		if (current !== undefined && !isNew && !e) current = undefined;
		$("form").hidden = current === undefined;
		$("none").hidden = current !== undefined;
		kept = { name: e ? e.name : "", kind: e ? e.kind : "api_key", label: e ? e.label : "" };
		// A field may hold a value differently (one line, a known kind): compare with what it holds.
		for (const f of fields) { $(f).value = kept[f]; kept[f] = $(f).value; }
		$("value").value = "";
		shown = "";
		hideValue();
		$("title").textContent = isNew ? "New secret" : e ? e.name : "";
		$("nameNote").textContent = isNew ? "Letters, digits and . _ - / ; connectors ask for it by this name." : "Connectors ask for it by this name: after a rename, change it there too.";
		$("value").placeholder = isNew ? "" : "Kept encrypted. Type here to replace it.";
		for (const id of ["copy", "remove", "logPart"]) $(id).hidden = isNew;
		$("log").textContent = "";
		say("");
		if (e) post({ type: "log", name: e.name });
		buttons();
	}
	function select(name) {
		if (name === current) return;
		if (dirty()) { say("Save or cancel your changes first.", true); return; }
		current = name;
		fill();
		list();
		if (name === null) $("name").focus();
	}
	function list() {
		const words = $("search").value.toLowerCase().split(/\\s+/).filter(Boolean);
		const found = entries.filter((e) => words.every((w) => (e.name + " " + e.label + " " + e.kind).toLowerCase().includes(w)));
		$("list").replaceChildren(...found.map((e) => {
			const row = document.createElement("button");
			row.className = "row" + (e.name === current ? " on" : "");
			row.append(e.name);
			const small = document.createElement("small");
			small.textContent = (e.label ? e.label + " · " : "") + e.kind.replace("_", " ") + " · last used " + when(e.lastUsedMs);
			row.append(small);
			row.addEventListener("click", () => select(e.name));
			return row;
		}));
		if (!found.length) {
			const empty = document.createElement("div");
			empty.className = "empty";
			empty.textContent = entries.length ? "Nothing matches." : "The vault is empty.";
			$("list").append(empty);
		}
	}
	function log(rows) {
		if (!rows.length) { $("log").textContent = "Nothing yet."; return; }
		const table = document.createElement("table");
		const line = (cells, tag) => {
			const tr = document.createElement("tr");
			for (const text of cells) { const c = document.createElement(tag); c.textContent = text; tr.append(c); }
			table.append(tr);
		};
		line(["When", "What", "Who", "Why"], "th");
		for (const r of rows) line([when(r.at), r.action, r.who + (r.sessionId ? " (session " + r.sessionId + ")" : ""), r.reason || ""], "td");
		$("log").replaceChildren(table);
	}

	$("search").addEventListener("input", list);
	$("new").addEventListener("click", () => select(null));
	for (const id of [...fields, "value"]) $(id).addEventListener("input", buttons);
	$("cancel").addEventListener("click", () => { if (current === null) current = undefined; fill(); list(); });
	$("copy").addEventListener("click", () => post({ type: "copy", name: current }));
	$("remove").addEventListener("click", () => post({ type: "remove", name: current }));
	$("show").addEventListener("click", () => {
		if (!$("value").classList.contains("masked")) { hideValue(); buttons(); return; }
		if (current === null || typedValue()) { $("value").classList.remove("masked"); $("show").textContent = "Hide"; return; }
		post({ type: "show", name: current });
	});
	$("form").addEventListener("submit", (event) => {
		event.preventDefault();
		if ($("save").disabled) return;
		const value = typedValue() ? $("value").value : "";
		if (current !== null && typedValue() && !value) { say("A secret can't be empty. Use Remove to take it out.", true); return; }
		$("save").disabled = true;
		post({ type: "save", original: current === null ? undefined : current, name: $("name").value, kind: $("kind").value, label: $("label").value, value: value || undefined });
	});
	window.addEventListener("message", ({ data: m }) => {
		if (m.type === "stale") post({ type: "ready" });
		else if (m.type === "hidden") { hideValue(); buttons(); }
		else if (m.type === "entries") {
			entries = m.entries;
			// An edit in progress stays as it is.
			if (current && !entry() && !dirty()) fill();
			list();
			if (current && entry()) post({ type: "log", name: current });
		} else if (m.type === "saved") { current = m.name; fill(); list(); say("Saved."); }
		else if (m.type === "removed") { if (current === m.name) { current = undefined; fill(); } list(); }
		else if (m.type === "copied") say("Copied.");
		else if (m.type === "log") { if (m.name === current) log(m.rows); }
		else if (m.type === "value") {
			if (m.name !== current || typedValue()) return;
			shown = $("value").value = m.value;
			// A text box turns \\r\\n into \\n: compare with what it holds.
			shown = $("value").value;
			$("value").classList.remove("masked");
			$("show").textContent = "Hide";
			clearTimeout(hideTimer);
			hideTimer = setTimeout(() => { hideValue(); buttons(); }, HIDE_AFTER_MS);
			buttons();
		} else if (m.type === "error") { say(m.text, true); if (current === undefined) $("none").textContent = m.text; buttons(); }
	});
	list();
	post({ type: "ready" });
</script>
</body>
</html>`
}
