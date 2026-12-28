/**
 * What runs inside of a page, in a world of its own: the page's code neither sees it nor can change what it finds. These are texts,
 * not functions, so that no tool that packs the program changes them.
 */

/** What the script in a page tells by itself: its new title, and each password that is typed, so that this is shown nowhere. */
export const BINDING = "arborTells";
export const WORLD = "arbor";

/** Words on buttons. What they do can't be known; these are the ones that mostly send something, or cost money. */
const SENDS = String.raw`\b(send|submit|post|publish|reply|comment|share|upload|apply|register|sign up|subscribe|invite|confirm|transfer|book|delete|remove)\b|إرسال|ارسال|أرسل|ارسل|نشر|انشر|تأكيد|تاكيد|حذف|احذف|تسجيل|اشترك|مشاركة|حجز|احجز`;
const BUYS = String.raw`\b(buy|pay|purchase|check ?out|donate|(place|complete|confirm)( my| your| the)? order|order now)\b|شراء|اشتر|ادفع|الدفع|دفع|تبرع|(إتمام|اتمام|تأكيد|تاكيد) الطلب|اطلب الآن`;
/** What stands on the button of a sign-in: these words alone send nothing else. */
const SIGNS = String.raw`\b(log|sign)[ -]?(in|on)\b|\b(continue|next|submit|enter|go)\b|(تسجيل )?(ال)?دخول|متابعة|التالي`;
export const buys = (script: string) => new RegExp(BUYS, "i").test(script);

/** `arbor` in that world: `read` gives the text with marks, `find` an element, `about` what using it would do. */
export const SCRIPT = String.raw`(() => {
	if (globalThis.arbor) return;
	const USABLE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch],[role=textbox],[role=combobox],[onclick],[contenteditable=""],[contenteditable=true]';
	const MOST_MARKS = 2000, MOST_TEXT = 200000;
	const SENDS = new RegExp(${JSON.stringify(SENDS)}, "i"), BUYS = new RegExp(${JSON.stringify(BUYS)}, "i"), SIGNS = new RegExp(${JSON.stringify(SIGNS)}, "gi");
	const SEARCH = /search|filter|find|query|^q$|بحث/i;
	let marks = new Map();
	const squeeze = (text) => (text || "").replace(/\s+/g, " ").trim();
	const cut = (text, most) => (text.length > most ? text.slice(0, most) + "…" : text);
	/** What a field of a payment form is for: by the web's own name for it, else by its words. */
	const CARD = {
		code: /cvc|cvv|\bcsc\b|cvd|security.?code|رمز الأمان/i, number: /(card|\bcc).?(num|no\b)|kartennummer|رقم البطاقة/i,
		holder: /card.?holder|name.?on.?(the.)?card|\bcc.?name|الاسم على البطاقة|اسم حامل البطاقة/i,
		month: /exp\w*.{0,8}(month|\bmm\b(?!.*yy))/i, year: /exp\w*.{0,8}(year|\byy)/i, until: /expir|\bcc.?exp|\bexp\b|valid.?(until|thru)|mm ?\/ ?yy|تاريخ الانتهاء/i,
	};
	const NAMED = { number: "number", name: "holder", exp: "until", "exp-month": "month", "exp-year": "year", csc: "code" };
	function cardField(el) {
		if (el.tagName !== "SELECT" && !(el.tagName === "INPUT" && isField(el))) return "";
		const named = /\bcc-(number|name|exp-month|exp-year|exp|csc)\b/.exec(el.autocomplete || ""), called = [el.name, el.id, ...names(el)].join(" ");
		return named ? NAMED[named[1]] : /gift|loyalty|هدية/i.test(called) ? "" : Object.keys(CARD).find((what) => CARD[what].test(called)) || "";
	}
	const secret = (el) => /^(number|code)$/.test(cardField(el)) || el.type === "password" || /cc-|password|one-time-code/.test(el.autocomplete || "")
		|| /passw|passcode|secret|token|cvc|cvv|card.?num/i.test((el.name || "") + " " + (el.id || ""));
	/** Fields that the vault filled in: what they hold is shown nowhere. */
	const filled = new WeakSet();
	const isButton = (el) => el.tagName === "BUTTON" || (el.tagName === "INPUT" && /^(submit|button|reset|image)$/.test(el.type));

	function names(el) {
		const by = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean).map((id) => el.getRootNode().getElementById?.(id)?.innerText);
		const shown = el.tagName === "SELECT" || el.isContentEditable ? "" : el.innerText;
		const picture = el.querySelector?.("img[alt],svg title");
		return [el.getAttribute("aria-label"), by.join(" "), ...[...(el.labels || [])].map((label) => label.innerText), shown, isButton(el) ? el.value : "",
			el.getAttribute("placeholder"), el.getAttribute("title"), el.getAttribute("alt"), picture?.getAttribute("alt") || picture?.textContent, el.getAttribute("name")]
			.map(squeeze).filter(Boolean);
	}

	function describe(el, name) {
		const tag = el.tagName, type = el.type;
		const role = el.getAttribute("role") || (tag === "A" ? "link" : isButton(el) ? "button" : tag === "SELECT" ? "list" : tag === "TEXTAREA" || el.isContentEditable ? "textbox"
			: tag === "INPUT" ? (/^(checkbox|radio|file)$/.test(type) ? type : "textbox") : tag === "SUMMARY" ? "summary" : "item");
		let line = role + ' "' + name + '"';
		if (tag === "A") line += " -> " + cut(el.getAttribute("href"), 200);
		if (type === "checkbox" || type === "radio") line += el.checked ? " checked" : " unchecked";
		else if (tag === "SELECT") {
			line += ' value="' + squeeze(el.selectedOptions[0]?.text) + '" of: ' + cut([...el.options].slice(0, 30).map((option) => squeeze(option.text)).join(", "), 400);
		} else if ((tag === "INPUT" && !isButton(el)) || tag === "TEXTAREA") {
			if (tag === "INPUT" && type !== "text") line += " type=" + type;
			line += secret(el) || filled.has(el) ? (el.value ? " filled in" : " empty") : ' value="' + cut(squeeze(el.value), 100) + '"';
		} else if (el.isContentEditable) line += ' value="' + cut(squeeze(el.innerText), 100) + '"';
		for (const state of ["checked", "selected", "expanded", "pressed"]) {
			const value = el.getAttribute("aria-" + state);
			if (value) line += " " + state + "=" + value;
		}
		return el.disabled || el.getAttribute("aria-disabled") === "true" ? line + " disabled" : line;
	}

	/** The text as a person reads it, line by line, and in it what can be used, as [7] button "Save". */
	function read(first) {
		marks = new Map();
		const lines = [];
		let line = "", size = 0, left = 0;
		const flush = () => {
			const text = squeeze(line).replace(/( \|)+$/, "");
			line = "";
			if (text && text !== "-" && size < MOST_TEXT) size += lines.push(text) && text.length;
		};
		const walk = (node, pre) => {
			if (node.nodeType === 3) {
				if (!pre) return void (line += node.data);
				node.data.split("\n").forEach((part, n) => { if (n) flush(); line += part; });
				return;
			}
			if (node.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD)$/i.test(node.tagName)) return;
			const style = getComputedStyle(node), bare = style.display === "contents";
			if (!bare && !node.checkVisibility({ visibilityProperty: true })) return;
			const block = !bare && !/^inline|^table-cell|^ruby/.test(style.display), tag = node.tagName;
			if (block || tag === "BR") flush();
			if (/^H[1-6]$/.test(tag)) line += "#".repeat(Number(tag[1])) + " ";
			if (tag === "LI") line += "- ";
			if (tag === "IMG" && node.alt) line += " (picture: " + cut(squeeze(node.alt), 200) + ") ";
			let inside = tag !== "SVG" && tag !== "svg";
			if (node.matches(USABLE)) {
				if (marks.size >= MOST_MARKS) left++;
				else {
					const number = first + marks.size + 1, own = names(node), whole = squeeze(node.innerText);
					marks.set(number, node);
					const field = /^(INPUT|TEXTAREA|SELECT)$/.test(tag);
					inside = !field && !node.isContentEditable && (whole.length > 120 || node.querySelector(USABLE) !== null);
					line += " [" + number + "] " + describe(node, inside && own[0] === whole ? "" : cut(own[0] || "", 120)) + " ";
				}
			}
			if (inside) {
				const slotted = tag === "SLOT" ? node.assignedNodes() : [];
				for (const child of slotted.length ? slotted : (node.shadowRoot || node).childNodes) walk(child, /^(pre|break-spaces)/.test(style.whiteSpace));
			}
			if (tag === "TD" || tag === "TH") line += " | ";
			if (block) flush();
		};
		if (!document.documentElement) return { title: "", url: location.href, text: "", marks: 0, top: 0, height: 0, view: 0 };
		if (document.body) walk(document.body, false);
		flush();
		if (left) lines.push("(" + left + " more things that can be used have no number: name them by their text or a CSS selector)");
		if (size >= MOST_TEXT) lines.push("(the page goes on)");
		const root = document.scrollingElement || document.documentElement;
		return { title: document.title, url: location.href, text: lines.join("\n"), marks: marks.size, top: Math.round(root.scrollTop), height: root.scrollHeight, view: innerHeight };
	}

	function* every(root) {
		for (const el of root.querySelectorAll("*")) {
			yield el;
			if (el.shadowRoot) yield* every(el.shadowRoot);
		}
	}

	/** By the number of the last reading, a CSS selector, or the text a person sees on it or beside it. */
	function find(target) {
		const number = /^\[?(\d+)\]?$/.exec(target);
		if (number) {
			const el = marks.get(Number(number[1]));
			return el?.isConnected ? el : null;
		}
		const all = [...every(document)];
		try { const el = all.find((el) => el.matches(target)); if (el) return el; } catch {}
		const wanted = squeeze(target).toLowerCase();
		const seen = all.filter((el) => el.matches(USABLE + ",label,option,[role],[tabindex]") && el.checkVisibility());
		const has = (test) => seen.find((el) => names(el).some((name) => test(name.toLowerCase())));
		const plain = () => {
			const texts = document.createTreeWalker(document.body ?? document, NodeFilter.SHOW_TEXT);
			while (texts.nextNode()) {
				const { data, parentElement } = texts.currentNode;
				if (squeeze(data).toLowerCase().includes(wanted) && parentElement.checkVisibility()) return parentElement;
			}
			return null;
		};
		return has((name) => name === wanted) || has((name) => name.includes(wanted)) || plain();
	}

	const isFrame = (el) => /^(I?FRAME|OBJECT|EMBED)$/.test(el?.tagName);
	const focus = () => {
		let el = document.activeElement || document.body || document.documentElement;
		while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
		return document.hasFocus() && !isFrame(el) ? el : null; // Null: it is in another frame.
	};

	/** What a click on it, or Enter in it, would do. Without an element: the one that has the focus. */
	function about(el, enter) {
		if (!el) {
			el = asked = focus();
			if (el && el === document.body && top !== self) return { name: "the frame", does: "", secret: false };
			if (!el || el === document.body) return null;
		}
		el = el.closest("a[href],button,input,select,textarea,summary,label,[role]") || el;
		if (el.tagName === "LABEL" && el.control) el = el.control;
		const name = names(el)[0] || el.tagName.toLowerCase(), form = el.form || el.closest("form"), link = el.matches("a[href]");
		const field = !isButton(el) && el.matches("input,textarea,select,[contenteditable],[role=textbox],[role=combobox]");
		const searching = SEARCH.test([el.type, el.getAttribute("role"), el.name, el.id, el.placeholder, name].join(" ")) || form?.matches("[role=search],[method=get i]")
			|| (form && [...form.elements].some((other) => other.type === "search" || other.name === "q"));
		let does = "";
		// A link's words are judged like a button's. One of a kind of its own that lets nobody look inside may be a field.
		if (enter && !field && el.tagName.includes("-") && !el.shadowRoot) does = "sends";
		else if (enter && field) does = searching || el.type === "checkbox" ? "" : "sends";
		else if (!field) {
			const submits = el.matches("[data-method]:not([data-method=get i]),[data-turbo-method]:not([data-turbo-method=get i])") || form && isButton(el) && /^(submit|image)$/.test(el.type) && !searching;
			does = BUYS.test(name) ? "buys" : submits || SENDS.test(name) ? "sends" : "";
		}
		if (does && form && !link && BUYS.test([...form.querySelectorAll("button,input[type=submit]")].map((button) => names(button)[0]).join("\n"))) does = "buys";
		// Whatever sends a form that a card of the vault stands in pays, however its button is called.
		if (does && filled.has(paying?.number) && paying.number.isConnected && (paying.number.form ?? null) === (form ?? null)) does = "buys";
		return { name: cut(name, 80), does, secret: secret(el) };
	}

	/** What lies over this point of an element, so that a click wouldn't reach it. */
	function over(el, across, down) {
		const { left, top: above, width, height } = el.getClientRects()[0] ?? el.getBoundingClientRect();
		const x = left + width * across, y = above + height * down;
		let top = document.elementFromPoint(x, y);
		while (top?.shadowRoot?.elementFromPoint(x, y) && top.shadowRoot.elementFromPoint(x, y) !== top) top = top.shadowRoot.elementFromPoint(x, y);
		if (!top || near(top, el)) return "";
		return cut(isFrame(top) ? "a frame, " + (top.src || "of the page's own") : names(top)[0] || top.tagName.toLowerCase(), 80);
	}

	const around = (el) => (el ? [el, ...around(el.assignedSlot || el.parentNode || el.host)] : []);
	/** Something in an element that does what it wants by itself, as a "Delete" in a row. One of the same name, as the link of an entry in a menu, is the same thing. */
	function isOther(one, el) {
		if (!one.matches?.(USABLE) || one.isContentEditable) return false;
		const [name] = names(one);
		return name ? name !== names(el)[0] : el.querySelectorAll(USABLE).length > 1;
	}
	/** Whether a press on one is a press on the other: it is in it, in its label, in the same button, or around one that takes no press itself. */
	function near(pressed, el) {
		const way = around(pressed), at = way.findIndex((one) => one === el || one === el.control || [...(el.labels || [])].includes(one));
		if (at >= 0) return !way.slice(0, at).some((one) => isOther(one, el));
		return around(el).includes(pressed) && (way.includes(el.closest(USABLE)) || getComputedStyle(el).pointerEvents === "none");
	}
	/** Someone is in a field that has text in it. */
	const writes = () => ((el) => !!el && isField(el) && squeeze(el.isContentEditable ? el.innerText : el.value) !== "")(focus());
	/** A field that is written into. */
	const isField = (el) => el.isContentEditable || el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !/^(checkbox|radio|file|submit|button|reset|image)$/.test(el.type));

	/**
	 * While the model presses something the gate is shut in every frame: what comes from the mouse or the keys is stopped before the
	 * page hears of it, but for what was meant. Whatever the page puts in its way between the look and the press gets nothing.
	 * It is open while there is none, and once it is opened again for all that is sent from then on, as by the user's own hand: a press of
	 * the model's that comes late, as the page was busy, is stopped even so.
	 */
	const MOVED = "The focus has moved away from what this was meant for, so nothing was typed. Look at the page again with browser_read.";
	let asked = null;
	function guard(event) {
		const { gate } = globalThis, { type, isTrusted } = event;
		if (!gate || !isTrusted) return;
		const late = event.timeStamp < gate.from;
		if (gate.isOpen && !late) return;
		const at = event.composedPath()[0];
		if (type === "pointerdown" || type === "keydown") {
			// After a letter the page itself may go on to its next field, as with a code. It is of the same document, so of the site that was judged.
			if (gate.keys && gate.landed && !late && isField(at)) gate.el = asked = at;
			gate.down = !late && !!gate.el && gate.keys === (type === "keydown") && (gate.keys ? at === gate.el : near(at, gate.el));
			if (gate.down) gate.landed++;
		}
		if (type === "pointerup" && !late) gate.ended = gate.landed;
		if (type === "pointerup" && isFrame(at) && !late) gate.stopped = true;
		// What follows a press that landed is the page's own affair.
		if (gate.down && !late) return;
		if (gate.keys && type === "beforeinput" && near(at, gate.el)) return void gate.landed++;
		event.preventDefault();
		event.stopImmediatePropagation();
		if (!/up$/.test(type) && !late) gate.stopped = true;
	}
	const listen = () => {
		for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "auxclick", "dblclick", "contextmenu", "keydown", "keypress", "keyup", "beforeinput"]) addEventListener(type, guard, true);
	};
	listen();
	// A page that writes itself anew takes all listeners away.
	new MutationObserver(listen).observe(document, { childList: true });

	/** Only this element may be pressed; with keys, only what had the focus when it was judged. */
	function shut(el, keys) {
		if (keys && (!asked || focus() !== asked)) throw new Error(MOVED);
		globalThis.gate = { el: keys ? asked : el, keys, from: performance.now(), down: false, landed: 0, ended: 0, stopped: false };
	}
	/** Whether it stopped anything. */
	function open() {
		const { gate } = globalThis;
		globalThis.gate = { isOpen: true, from: performance.now() };
		return !!gate?.stopped;
	}
	/** How many presses came, or with "whole" how many of them were let go of here too. */
	const landed = (whole) => globalThis.gate[whole ? "ended" : "landed"];
	/** A long text at once, into a plain field that was meant. False: it is none, but an editor. */
	function put(text) {
		const { el } = globalThis.gate;
		if (focus() !== el) throw new Error(MOVED);
		return /^(INPUT|TEXTAREA)$/.test(el.tagName) && document.execCommand("insertText", false, text);
	}

	const tellOf = (el) => el.dispatchEvent(new Event("input", { bubbles: true, composed: true })) && el.dispatchEvent(new Event("change", { bubbles: true }));

	/** Makes a field ready for typing: its content is selected. Fields that aren't typed into, such as a date, get their value here: true. */
	function fill(el, text) {
		if (el.tagName === "LABEL" && el.control) el = el.control;
		if (!isField(el)) throw new Error("Nothing can be typed there: it is no field.");
		if (el.disabled || el.readOnly) throw new Error("The field can't be changed now: it is disabled or only for reading.");
		el.focus();
		asked = focus();
		if (/^(date|time|datetime-local|month|week|color|range)$/.test(el.type)) {
			el.value = text;
			if (el.value !== text && el.type !== "range") throw new Error('A field of the type "' + el.type + '" doesn\'t take "' + text + '". Write a date as 2026-12-31, a time as 18:05.');
			tellOf(el);
			return true;
		}
		if (el.select) el.select();
		else getSelection().selectAllChildren(el);
		return false;
	}

	function choose(el, wanted) {
		if (el.tagName === "LABEL" && el.control) el = el.control;
		if (el.tagName !== "SELECT") throw new Error("This is no list with options: click it, then click the option.");
		const option = [...el.options].find((option) => option.value === wanted || squeeze(option.text) === squeeze(wanted));
		if (!option) throw new Error("It has no such option. It has: " + cut([...el.options].map((option) => squeeze(option.text)).join(", "), 500));
		el.value = option.value;
		tellOf(el);
	}

	const word = (el) => squeeze(names(el)[0]), isSign = (el) => word(el).search(SIGNS) >= 0 && !/ with |باستخدام|عبر|بواسطة/i.test(word(el));
	const isOff = (el) => el.disabled || el.readOnly;
	/** The sign-in form that is seen on the page, or the one that this is in: its fields and its button. Asked by the browser's own ways, as a field named "action" would hide the form's. */
	let signing = null;
	function signs(el) {
		const own = (el) => el.form ?? null, all = [...every(document)].filter((el) => el.matches("input,button") && el.checkVisibility({ visibilityProperty: true }));
		if (el && !el.matches("input,button")) el = el.control ?? el.querySelector("input");
		const secrets = all.filter((el) => el.type === "password" && !cardField(el)), alone = secrets.filter((el) => secrets.filter((other) => own(other) === own(el)).length === 1);
		const called = (el) => (el.autocomplete || "") + " " + el.type + " " + (el.name || "") + " " + (el.id || "");
		const isUser = (el) => el.tagName === "INPUT" && /^(text|email|tel)$/.test(el.type) && !isOff(el) && !SEARCH.test(called(el)) && !cardField(el);
		const isNamed = (el) => isUser(el) && /user|e-?mail|log-?in|account|identifier/i.test(called(el));
		const from = el ?? alone.find((el) => /current/.test(el.autocomplete)) ?? alone[0] ?? secrets[0] ?? all.find(isNamed);
		const mates = from ? all.filter((other) => own(other) === own(from)) : [], passwords = mates.filter((el) => secrets.includes(el));
		if (passwords.length > 1) return { several: true };
		const [password = null] = passwords;
		const before = mates.filter((el) => isUser(el) && (!password || el.compareDocumentPosition(password) & 4));
		const user = before.find((el) => /username/.test(el.autocomplete)) ?? before.findLast(isNamed) ?? (password ? before.at(-1) : from && isUser(from) ? from : null) ?? null;
		if (!user && !password) return null;
		const buttons = own(from) ? mates.filter(isButton) : [], sends = buttons.filter((el) => /^(submit|image)$/.test(el.type));
		const button = sends.find(isSign) ?? sends[0] ?? buttons.find((el) => el.type === "button" && isSign(el)) ?? null;
		const name = button ? word(button) : "", known = button && isSign(button);
		const action = own(from) ? Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, "action").get.call(own(from)) : location.href;
		const { protocol, origin, href } = new URL(sends.includes(button) && button.hasAttribute("formaction") ? button.formAction : action, document.baseURI);
		const does = button && about(button, false).does === "buys" ? "buys" : SENDS.test(name.replace(SIGNS, "")) || (!(user && password) && !known) ? "sends" : "";
		signing = { user, password, button };
		return { user: !!user, password: !!password, button: name, does, to: protocol === "javascript:" ? null : origin === "null" ? href : origin };
	}
	/** Someone sends a sign-in: the user's own is offered for the vault. The page's code may stop the event later, so it is looked at first. */
	function tellSent(event) {
		const { type, key, target } = event, at = event.composedPath()[0], button = type === "click" && at.closest?.("button,input");
		if (type === "keydown" ? key !== "Enter" || at.type !== "password" : type === "click" && !(button && isButton(button) && isSign(button))) return;
		const kept = signing;
		signing = null;
		if (signs(type === "submit" ? target : button || at) && signing) {
			const user = signing.user ?? [...every(document)].find((el) => el.matches("input[readonly]") && (el.form ?? null) === (signing.password?.form ?? null));
			globalThis.${BINDING}?.("sent " + JSON.stringify({ user: user?.value ?? "", password: signing.password?.value ?? "" }));
		}
		signing = kept;
	}
	for (const type of ["submit", "click", "keydown"]) addEventListener(type, tellSent, true);
	/** Fills it in, at once and without the keyboard: no letter goes elsewhere. */
	function sign(values) {
		for (const what of ["user", "password"].filter((what) => values[what] && signing[what])) {
			const el = signing[what];
			if (!el.isConnected || isOff(el)) throw new Error("The sign-in form has changed since this was planned, so it wasn't sent. Look at the page again with browser_read.");
			el.focus();
			filled.add(el);
			el.value = values[what];
			tellOf(el);
		}
		asked = focus();
	}
	/** The payment form that is seen on the page, or the one that this is in: which fields it has, and where it is sent. */
	let paying = null;
	function pays(el) {
		if (el && !el.matches("input,select,button")) el = el.control ?? el.querySelector("input,select") ?? el;
		const own = (el) => el.form ?? el.closest("form"), found = {};
		const all = [...every(document)].filter((el) => cardField(el) && !isOff(el) && el.checkVisibility({ visibilityProperty: true }));
		const number = all.find((one) => cardField(one) === "number" && (!el || own(one) === own(el)));
		for (const one of all) if (number && own(one) === own(number)) found[cardField(one)] ??= one;
		if (!number || !(found.until || found.month || found.year || found.code)) return null;
		paying = found;
		const form = own(number), action = form && Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, "action").get.call(form);
		const { protocol, origin, href } = new URL(action || location.href, document.baseURI);
		return { fields: Object.keys(found), to: protocol === "javascript:" ? null : origin === "null" ? href : origin };
	}
	/** Fills the card in, and sends nothing. */
	function pay({ number, holder, until, code }) {
		const digits = (number || "").replace(/\D/g, ""), [, month = "", year = ""] = /^\D*(\d{1,2})\D+(?:20)?(\d\d)\D*$/.exec(until || "") ?? [];
		const mm = month.padStart(2, "0"), all = { ...paying }, values = { number: digits, holder, code };
		if (year) {
			const { until } = all, long = /y{4}|j{4}/i.test(until ? until.placeholder : "");
			Object.assign(values, { month: mm, year: "20" + year, until: until?.type === "month" ? "20" + year + "-" + mm : until?.maxLength === 4 ? mm + year : mm + "/" + (long ? "20" : "") + year });
			if (all.year && all.year.tagName !== "SELECT" && all.year.maxLength === 2) values.year = year;
		}
		const wanted = Object.keys(all).filter((what) => values[what]);
		// All is looked at first: half a card helps nobody.
		const picks = Object.fromEntries(wanted.filter((what) => all[what].tagName === "SELECT").map((what) =>
			[what, [...all[what].options].find(({ value, text }) => [value, squeeze(text)].some((one) => /^\d+$/.test(one) && Number(one) % 100 === Number(values[what]) % 100))]));
		for (const what of wanted) {
			const el = all[what];
			if (!el.isConnected || isOff(el)) throw new Error("The payment form has changed since this was planned, so nothing was filled in. Look at the page again with browser_read.");
			if (what in picks ? !picks[what] : el.maxLength > 0 && el.maxLength < values[what].length) throw new Error("The field for the card's " + what + " doesn't take what the vault has, so nothing was filled in. The user can fill in this form by hand on the page Browser.");
		}
		for (const what of wanted) {
			const el = all[what];
			filled.add(el);
			el.focus();
			el.value = what in picks ? picks[what].value : values[what];
			tellOf(el);
		}
		return wanted;
	}
	// What the vault filled in can't be copied to where it would be seen.
	for (const type of ["copy", "cut", "dragstart"]) addEventListener(type, (event) => {
		if (filled.has(event.composedPath()[0]) || filled.has(focus())) event.preventDefault(), event.stopImmediatePropagation();
	}, true);
	/** A password that still stands on the page after it was sent goes away again. One that the page has hidden belongs to a next step. */
	function unsign() {
		const el = signing?.password;
		if (el?.value && el.isConnected && el.checkVisibility()) el.value = "", tellOf(el);
	}

	const checked = (el) => (el.control ?? el).checked ?? el.getAttribute("aria-checked") === "true";
	const has = (text) => squeeze(document.body?.innerText).toLowerCase().includes(squeeze(text).toLowerCase());

	globalThis.arbor = { read, find, about, over, fill, choose, checked, has, shut, open, landed, put, writes, signs, pays, pay, pressed: () => signing.button, sign, unsign };
	addEventListener("input", (event) => {
		const el = event.composedPath()[0];
		if (el?.type === "password" && el.value && !cardField(el)) globalThis.${BINDING}?.("secret " + el.value);
	}, true);
	if (top !== self) return;
	let title;
	const look = () => title !== document.title && globalThis.${BINDING}?.("title " + (title = document.title));
	new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true });
	look();
})()`;
