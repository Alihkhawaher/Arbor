/**
 * Fork: the session memory's tab: the remembered sessions by date and project, the search the model's own tools use,
 * and any entry in full. It only looks; what it may ask for is in sdk/fork-memory-page.ts.
 */
import { randomBytes } from "node:crypto"
import * as vscode from "vscode"
import { ExtensionRegistryInfo } from "@/registry"
import { answerMemoryPage, type MemoryPageDeps, type MemoryPageRequest } from "@/sdk/fork-memory-page"

let panel: vscode.WebviewPanel | undefined

export function showMemoryPanel(deps: MemoryPageDeps): void {
	if (panel) {
		panel.reveal()
		void panel.webview.postMessage({ type: "focus" })
		return
	}
	const opened = vscode.window.createWebviewPanel(
		`${ExtensionRegistryInfo.name}.memory`,
		"Session Memory",
		vscode.ViewColumn.Active,
		// Kept while hidden, so a search and the place in it aren't lost by a look at another tab.
		{ enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] },
	)
	panel = opened
	opened.webview.onDidReceiveMessage(async (request: MemoryPageRequest) => {
		const reply = await answerMemoryPage(request, deps)
		if (reply && panel === opened) {
			void opened.webview.postMessage(reply)
		}
	})
	opened.onDidChangeViewState(() => {
		if (opened.visible) {
			void opened.webview.postMessage({ type: "stale" })
		}
	})
	opened.onDidDispose(() => {
		panel = undefined
	})
	opened.webview.html = memoryPanelHtml()
}

export function memoryPanelHtml(): string {
	const nonce = randomBytes(18).toString("hex")
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">
	* { box-sizing: border-box; }
	[hidden] { display: none !important; }
	body { margin: 0; padding: 0; height: 100vh; display: flex; flex-direction: column; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
	.bar { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 12px 6px; }
	.bar input { flex: 1 1 220px; min-width: 0; }
	.bar select { flex: 0 1 auto; min-width: 0; max-width: 220px; }
	input, select { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); padding: 5px 7px; border-radius: 3px; font: inherit; }
	select { background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border-color: var(--vscode-dropdown-border, var(--vscode-panel-border)); }
	input:focus, select:focus, button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
	button { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: 1px solid var(--vscode-button-border, transparent); padding: 5px 11px; border-radius: 3px; cursor: pointer; font: inherit; white-space: nowrap; }
	button:hover { background: var(--vscode-button-secondaryHoverBackground); }
	button.main { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
	button.main:hover { background: var(--vscode-button-hoverBackground); }
	button:disabled { opacity: 0.5; cursor: default; }
	#status { padding: 0 12px 8px; border-bottom: 1px solid var(--vscode-panel-border); }
	.note { opacity: 0.75; font-size: 0.92em; line-height: 1.45; overflow-wrap: anywhere; }
	main { flex: 1; min-height: 0; display: flex; }
	#list { width: 340px; flex-shrink: 0; overflow: auto; border-right: 1px solid var(--vscode-panel-border); }
	h3 { font-size: 0.92em; font-weight: 600; opacity: 0.75; margin: 0; padding: 12px 12px 4px; }
	.row { display: block; width: 100%; text-align: left; background: none; color: inherit; border: none; border-radius: 0; padding: 7px 12px; white-space: normal; overflow-wrap: anywhere; }
	.row:hover { background: var(--vscode-list-hoverBackground); }
	.row.on { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
	.row span { display: block; }
	.row small { display: block; margin-top: 2px; opacity: 0.75; font-size: 0.92em; }
	.more { margin: 8px 12px 14px; }
	.empty { padding: 20px 14px; opacity: 0.75; line-height: 1.5; }
	#detail { flex: 1; min-width: 0; overflow: auto; padding: 0 18px 14px; }
	#head { position: sticky; top: 0; z-index: 1; padding: 14px 0 8px; background: var(--vscode-editor-background); }
	h2 { font-size: 1.15em; margin: 0 0 4px; overflow-wrap: anywhere; }
	.actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
	article { max-width: 860px; padding: 12px 0; border-top: 1px solid var(--vscode-panel-border); }
	article header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; margin-bottom: 4px; }
	article header b { font-weight: 600; }
	article.found { border-left: 2px solid var(--vscode-focusBorder); padding-left: 12px; }
	.text { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.5; user-select: text; }
	.steps .text, .network .text { font-family: var(--vscode-editor-font-family); font-size: 0.94em; }
	article button { margin-top: 8px; }
	mark { background: var(--vscode-editor-findMatchHighlightBackground); color: inherit; }
	#message { color: var(--vscode-errorForeground); margin: 8px 0; }
	@media (max-width: 620px) { main { flex-direction: column; } #list { width: 100%; max-height: 42%; border-right: none; border-bottom: 1px solid var(--vscode-panel-border); } .bar select { flex: 1 1 110px; } }
</style>
</head>
<body>
<div class="bar">
	<input id="search" type="search" maxlength="500" placeholder="Search everything said and done" aria-label="Search the memory" spellcheck="false">
	<select id="place" aria-label="Project"><option value="">All projects</option></select>
	<select id="kind" aria-label="Kind of entry">
		<option value="">All entries</option>
		<option value="user">What you said</option>
		<option value="assistant">Answers</option>
		<option value="steps">Tool steps</option>
		<option value="network">Browser requests</option>
	</select>
	<button id="refresh">Refresh</button>
</div>
<div id="status" class="note" role="status"></div>
<main>
	<div id="list" data-testid="memory-list"></div>
	<div id="detail">
		<div id="none" class="empty">Pick a session to read what is remembered of it, or search. This page only looks: nothing here changes the memory.</div>
		<div id="message" role="alert"></div>
		<div id="shown" hidden>
			<div id="head">
				<h2 id="title" dir="auto"></h2>
				<div id="about" class="note"></div>
				<div class="actions">
					<button id="open" class="main">Open Session</button>
					<button id="whole">Whole Session</button>
				</div>
			</div>
			<div id="entries"></div>
			<button id="moreEntries" class="more">Show More</button>
		</div>
	</div>
</main>
<script nonce="${nonce}">
	const vscode = acquireVsCodeApi();
	const $ = (id) => document.getElementById(id);
	const KINDS = { user: "You", assistant: "Answer", steps: "Tool steps", network: "Browser request" };
	let seq = 0;
	let listSeq = 0; // the newest question the list asked, and the detail: earlier answers are dropped
	let detailSeq = 0;
	let status;
	let lastGroup; // the date heading the list is under
	let next; // where the list goes on from
	let selected; // "s:<session id>" or "e:<entry id>"
	let session; // the session shown on the right
	let lastEntry; // the last of its entries shown
	let typing;

	const post = (message) => { vscode.postMessage({ ...message, seq: ++seq }); return seq; };
	const el = (tag, className, text) => { const e = document.createElement(tag); if (className) e.className = className; if (text !== undefined) e.textContent = text; return e; };
	const query = () => $("search").value.trim();
	const words = () => query().toLowerCase().split(/\\s+/).filter(Boolean);
	const when = (ms) => ms ? new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "no date";
	const many = (n, one, more) => n.toLocaleString() + " " + (n === 1 ? one : more);
	const size = (bytes) => bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + " MB" : Math.ceil(bytes / 1024) + " KB";
	const placeOf = (r) => r.project || r.folder.split(/[\\\\/]/).filter(Boolean).pop() || "";
	const joined = (parts) => parts.filter(Boolean).join(" · ");

	function group(ms) {
		if (!ms) return "No date";
		const midnight = new Date();
		midnight.setHours(0, 0, 0, 0);
		const days = Math.ceil((midnight - ms) / 86400000);
		if (days <= 0) return "Today";
		if (days === 1) return "Yesterday";
		if (days < 7) return "The last 7 days";
		return new Date(ms).toLocaleDateString(undefined, { month: "long", year: "numeric" });
	}
	/** The text with the search's words marked. Text only: nothing in it is ever read as HTML. */
	function marked(node, text) {
		const low = text.toLowerCase();
		const find = low.length === text.length ? words() : [];
		let at = 0;
		for (let count = 0; find.length && count < 300; count++) {
			let from = -1, length = 0;
			for (const w of find) {
				const i = low.indexOf(w, at);
				if (i >= 0 && (from < 0 || i < from || (i === from && w.length > length))) { from = i; length = w.length; }
			}
			if (from < 0) break;
			node.append(text.slice(at, from), el("mark", "", text.slice(from, from + length)));
			at = from + length;
		}
		node.append(text.slice(at));
		return node;
	}

	// ---- The list ----

	function loadList(after) {
		const place = $("place").value;
		listSeq = query()
			? post({ type: "search", query: query(), place, kind: $("kind").value, after })
			: post({ type: "sessions", place, after });
	}
	function select(key) {
		selected = key;
		for (const row of $("list").querySelectorAll(".row")) {
			row.classList.toggle("on", row.dataset.key === key);
			if (row.dataset.key === key) row.setAttribute("aria-current", "true"); else row.removeAttribute("aria-current");
		}
	}
	function addRow(ms, key, text, small, title, pick) {
		const heading = group(ms);
		if (heading !== lastGroup) $("list").append(el("h3", "", heading));
		lastGroup = heading;
		const row = el("button", "row");
		row.dataset.key = key;
		const line = marked(el("span"), text);
		line.dir = "auto";
		const about = el("small", "", small);
		about.title = title; // the whole folder
		row.append(line, about);
		row.addEventListener("click", () => { select(key); pick(); });
		$("list").append(row);
	}
	function startList(first) {
		if (first) { $("list").replaceChildren(); $("list").scrollTop = 0; lastGroup = undefined; }
		$("list").querySelector(".more")?.remove();
		$("list").querySelector(".cut")?.remove();
	}
	function endList(label) {
		if (next) {
			const more = el("button", "more", label);
			more.addEventListener("click", () => { more.disabled = true; loadList(next); });
			$("list").append(more);
		}
		select(selected);
	}
	function emptyList(text) { if (!$("list").querySelector(".row")) $("list").append(el("div", "empty", text)); }
	function nothingYet() {
		if (!status || status.state === "ready") return "";
		if (status.state === "unreadable") return "The memory's file could not be read. Try Refresh; if it stays so, the next session may repair it.";
		return status.enabled ? "Nothing is remembered yet. The memory fills as you use sessions." : "Session memory is off, and nothing was kept.";
	}
	function showSessions(m) {
		startList(m.first);
		for (const r of m.rows) {
			addRow(r.lastMs, "s:" + r.sessionId, r.title || r.sessionId, joined([placeOf(r), when(r.lastMs), many(r.entries, "entry", "entries")]), r.folder, () => loadSession(r.sessionId));
		}
		const last = m.rows[m.rows.length - 1];
		next = m.more && last ? { lastMs: last.lastMs, sessionId: last.sessionId } : undefined;
		if (m.first) emptyList(nothingYet() || "No sessions here.");
		endList("Show More");
	}
	function showHits(m) {
		startList(m.first);
		for (const h of m.rows) {
			addRow(h.at, "e:" + h.id, h.snippet, joined([KINDS[h.kind] || h.kind, h.title || h.sessionId, placeOf(h), when(h.at)]), h.folder, () => { say(""); detailSeq = post({ type: "entry", id: h.id }); });
		}
		next = m.next;
		if (!m.next) emptyList(nothingYet() || "No entry has all of these words. Try fewer or shorter ones.");
		if (m.truncated) $("list").append(el("div", "empty cut", "Only the newest part was searched so far."));
		endList(m.truncated ? "Search Older" : "Show More");
	}

	// ---- The session or entry on the right ----

	const say = (text) => { $("message").textContent = text; };
	function loadSession(sessionId, after) {
		say("");
		detailSeq = post({ type: "session", sessionId, kind: $("kind").value, after });
	}
	function showAbout(s, whole) {
		session = s;
		$("none").hidden = true;
		$("shown").hidden = false;
		$("title").textContent = s.title || s.sessionId;
		$("about").textContent = joined([s.project, s.folder, s.startedMs ? "started " + when(s.startedMs) : "", s.entries ? many(s.entries, "entry", "entries") : ""]);
		$("open").textContent = s.rootId === s.sessionId ? "Open Session" : "Open Its Session";
		$("whole").hidden = whole;
	}
	function addEntry(e, found) {
		const article = el("article", e.kind + (found ? " found" : ""));
		const head = el("header");
		head.append(el("b", "", KINDS[e.kind] || e.kind), el("span", "note", when(e.at)));
		const text = marked(el("div", "text"), e.text);
		text.dir = "auto";
		text.dataset.id = e.id;
		article.append(head, text);
		if (e.clipped) {
			const all = el("button", "", "Show All");
			all.addEventListener("click", () => { all.disabled = true; post({ type: "text", id: e.id }); });
			article.append(all);
		}
		$("entries").append(article);
		return article;
	}
	function showSession(m) {
		showAbout(m.session, true);
		if (m.first) { $("entries").replaceChildren(); $("detail").scrollTop = 0; }
		for (const e of m.entries) addEntry(e, false);
		lastEntry = m.entries.length ? m.entries[m.entries.length - 1].id : lastEntry;
		if (m.first && !m.entries.length) $("entries").append(el("div", "empty", $("kind").value ? "This session has no entries of this kind." : "Nothing is kept of this session."));
		$("moreEntries").hidden = !m.more;
		$("moreEntries").disabled = false;
	}
	function showEntry(m) {
		showAbout(m.session, false);
		$("entries").replaceChildren();
		$("moreEntries").hidden = true;
		let found;
		for (const e of m.entries) { const article = addEntry(e, e.id === m.id); if (e.id === m.id) found = article; }
		if (!found) return;
		found.style.scrollMarginTop = $("head").offsetHeight + "px"; // the title stays above it
		found.scrollIntoView({ block: "start" });
		const mark = found.querySelector("mark");
		if (mark && mark.getBoundingClientRect().bottom > window.innerHeight) mark.scrollIntoView({ block: "center" });
	}
	function showText(m) {
		const text = $("entries").querySelector('.text[data-id="' + Number(m.id) + '"]');
		if (!text) return;
		text.replaceChildren();
		marked(text, m.text);
		text.parentElement.querySelector("button")?.remove();
	}

	// ---- The status line and the projects ----

	function showStatus(m) {
		const changed = status && (status.state !== m.status.state || status.entries !== m.status.entries || status.sessions !== m.status.sessions);
		const first = !status;
		status = m.status;
		const parts = [];
		if (!status.enabled) parts.push("Session memory is off: nothing new is kept");
		if (status.state === "ready") parts.push(many(status.sessions, "session", "sessions"), many(status.entries, "entry", "entries"), size(status.bytes));
		if (status.indexing) parts.push("reading past sessions, " + status.indexing.done.toLocaleString() + " of " + status.indexing.total.toLocaleString());
		$("status").textContent = joined(parts);
		$("status").hidden = !parts.length;
		const kept = $("place").value;
		const all = el("option", "", "All projects");
		all.value = "";
		$("place").replaceChildren(all, ...m.places.map((p) => { const o = el("option", "", p.place + " (" + p.sessions + ")"); o.value = p.place; return o; }));
		$("place").value = kept;
		if ($("place").selectedIndex < 0) $("place").value = "";
		if (first || changed) loadList();
	}

	$("search").addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(loadList, 250); });
	$("place").addEventListener("change", () => loadList());
	$("kind").addEventListener("change", () => {
		if (query()) loadList();
		if (session && $("whole").hidden) loadSession(session.sessionId);
	});
	$("refresh").addEventListener("click", () => {
		status = undefined;
		post({ type: "status" });
		if (session && $("whole").hidden) loadSession(session.sessionId);
	});
	$("open").addEventListener("click", () => { say(""); post({ type: "open", sessionId: session.sessionId }); });
	$("whole").addEventListener("click", () => loadSession(session.sessionId));
	$("moreEntries").addEventListener("click", () => { $("moreEntries").disabled = true; loadSession(session.sessionId, lastEntry); });
	window.addEventListener("message", ({ data: m }) => {
		if (m.type === "stale") post({ type: "status" });
		else if (m.type === "focus") $("search").select();
		else if (m.type === "status") showStatus(m);
		else if (m.type === "sessions") { if (m.seq === listSeq) showSessions(m); }
		else if (m.type === "hits") { if (m.seq === listSeq) showHits(m); }
		else if (m.type === "session") { if (m.seq === detailSeq) showSession(m); }
		else if (m.type === "entry") { if (m.seq === detailSeq) showEntry(m); }
		else if (m.type === "text") showText(m);
		else if (m.type === "error") {
			if (m.seq === listSeq) { next = undefined; startList(true); emptyList(m.text); }
			else { say(m.text); $("moreEntries").disabled = false; }
		}
	});
	$("search").focus();
	post({ type: "status" });
</script>
</body>
</html>`
}
