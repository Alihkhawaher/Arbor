/**
 * The user. A `Hand` does everything over the contract, a `PageHand` by clicks and keys on the page, and looks at both: what the page
 * shows and what the program says. The same scenarios run with either.
 */

import { until, wait } from "./page.mjs"

/** What stands on the page. Only here, so that a screen that is worded differently is one line. */
export const WORDS = {
	message: "Message", stop: "Stop", settings: "Settings", newSession: /^New (session|chat)/i,
	allow: /^Allow$/, again: /Don.t ask again|for this (chat|session)/i, plan: "Plan", act: "Act", bypass: "Bypass",
	start: /Ideas to start with|Tasks to try/, // The page of a new session with a model; the second up to 5.0.19.
	schedules: /^Schedules/, saveChat: /^Save as a file/,
}
/** The list with the chat, for `page.click`. */
export const CHAT = "[role=list][aria-label=Session]"

export class Hand {
	items = []
	session = null
	gaps = 0
	#early = null

	constructor(world) {
		this.world = world
	}
	get backend() {
		return this.world.program.backend
	}

	hear(event) {
		if (event.type !== "chat" || event.session !== this.session) return
		if (this.#early) return void this.#early.push(event)
		if (this.world.built.api.applyChange(this.chat, event.rev, event.change)) return
		this.gaps++
		void this.open(this.session)
	}

	/** A later opening takes the place of one that still waits, which then answers with it. */
	async open(session) {
		this.session = session
		const early = (this.#early = [])
		const opening = (this.#opening = this.backend.open(session))
		const chat = await opening.catch((error) => { if (opening === this.#opening) throw error })
		if (opening !== this.#opening) return until("the later opening", () => !this.#early)
		this.chat = chat
		this.#early = null
		for (const event of early) this.hear(event)
		this.items = this.chat.items
	}
	#opening = null

	/** After a new start of the program. */
	async again() {
		if (this.session) await this.open(this.session)
	}

	async begin(session = {}) {
		const info = await this.backend.create({ folder: this.world.project, ...session })
		await this.open(info.id)
		return info.id
	}

	async info() {
		return (await this.backend.sessions()).find(({ id }) => id === this.session)
	}

	async say(text, files = []) {
		if (!this.session) await this.begin()
		await this.backend.send(this.session, { text, files })
	}

	/** What the chat's rows of this type say, the newest last. */
	all(type) {
		return this.items.filter((item) => item.type === type)
	}
	/** The newest call whose title or tool has this in it. */
	call(words) {
		return this.items.findLast((item) => item.type === "tool" && (item.title.includes(words) || item.tool === words))
	}

	sees(text, most) {
		const all = () => this.items.map((item) => [item.text, item.title, item.output, item.detail, item.summary].filter(Boolean).join("\n")).join("\n")
		return until(`"${text}" in the chat`, () => (text instanceof RegExp ? text.test(all()) : all().includes(text)), most)
	}

	/** Until something waits for the user. */
	asked(type = "approval", most) {
		return until(`a question to the user (${type})`, () => this.items.find((item) => item.ask?.type === type), most)
			.catch((error) => { throw new Error(`${error.message}\nThe chat ends with: ${this.end()}`) })
	}
	answer(item, answer) {
		return this.backend.answer(this.session, item.id, answer)
	}
	async allow({ again = false } = {}) {
		const item = await this.asked()
		await this.answer(item, { type: "approval", yes: true, again, words: "" })
		return this.gone(item)
	}
	async reject(words = "") {
		const item = await this.asked()
		await this.answer(item, { type: "approval", yes: false, again: false, words })
		return this.gone(item)
	}
	async reply(text) {
		const item = await this.asked("question")
		await this.answer(item, { type: "question", text })
		return this.gone(item)
	}
	async secret(value) {
		const item = await this.asked("secret")
		await this.answer(item, { type: "secret", value })
		return this.gone(item)
	}
	/** The question as it was; by then it is answered. */
	async gone(item) {
		await until("the answered question is gone", () => !this.items.find(({ id }) => id === item.id)?.ask)
		return item
	}

	stop() {
		return this.backend.stop(this.session)
	}
	change(change) {
		return this.backend.change(this.session, change)
	}
	mode(mode) {
		return this.change({ mode })
	}
	bypass() {
		return this.change({ asking: "bypass" })
	}
	carryOut(text = "") {
		return this.backend.carryOut(this.session, { text, files: [] })
	}

	/** Takes the session back to before this message, as its menu has it: "Restore the files", "Restore the session", "Restore both", "Change and send again". */
	back(item, how) {
		return this.backend.restore(this.session, item.id, { files: how !== "Restore the session", chat: how !== "Restore the files" })
	}
	undo() {
		return this.backend.undoRestore(this.session)
	}

	/** Until nothing works any more; answers with the session as it is then. */
	async rests(most = 15_000) {
		await wait(30)
		return until("the session rests", async () => {
			const info = await this.info()
			return info && (info.state === "idle" || info.state === "failed" || info.state === "waitsForOthers") && info
		}, most).catch(async (error) => { throw new Error(`${error.message}; it is "${(await this.info())?.state}" and ends with: ${this.end()}`) })
	}

	end() {
		return JSON.stringify(this.items.slice(-3).map(({ type, state, title, text, output }) => [type, state, title, (text ?? output ?? "").slice(-200)]))
	}
	async close() {}
	async picture() {}
}

export class PageHand extends Hand {
	async ready() {
		this.page = await this.world.edge.page(this.world.address)
	}
	async again() {
		const { page } = this
		// The program has another port and word now: the user opens the new address, and then the session.
		await page.go(this.world.address)
		page.complaints.length = 0
		await super.again()
		if (this.session) await this.show(this.session)
	}

	/** Goes to a session on the page. */
	async show(session) {
		const { title } = (await this.backend.sessions()).find(({ id }) => id === session)
		if (!(await this.page.has("row", title))) await this.page.click("button", /^Sessions|^Chats/)
		await this.page.click("row", title)
	}

	async begin(session = {}) {
		const before = new Set((await this.backend.sessions()).map(({ id }) => id))
		if (this.session) await this.page.click("button", WORDS.newSession)
		this.session = null
		this.#next = { before, session }
		if (session.mode) await this.page.click("radio", session.mode === "plan" ? WORDS.plan : WORDS.act)
	}
	#next = null

	async say(text, files = []) {
		if (files.length) return super.say(text, files)
		if (!this.session && !this.#next) await this.begin()
		await this.type(text)
		if (this.session) return
		const { before } = this.#next
		const info = await until("a new session", async () => (await this.backend.sessions()).find(({ id, parent }) => !before.has(id) && !parent))
		this.#next = null
		await this.open(info.id)
	}

	async sees(text, most) {
		await super.sees(text, most)
		await this.page.sees(text)
	}

	async allow({ again = false } = {}) {
		const item = await this.asked()
		await this.deaf()
		const press = () => this.page.click("button", again ? WORDS.again : WORDS.allow)
		await press()
		// What was folded is only opened by the first press.
		const open = () => this.items.find(({ id }) => id === item.id)?.ask
		await until("an answer", () => !open(), 1500).catch(() => open() && press())
		return this.gone(item)
	}
	async reject(words = "") {
		const item = await this.asked()
		await this.deaf()
		// Words typed while it waits are the reason of the no.
		if (words) await this.type(words)
		else {
			// The mouse still points at what was pressed last: a tip there takes the first Esc.
			if (await this.page.run("Boolean(document.querySelector('.tip'))")) await this.page.key("Escape")
			await this.page.key("Escape")
		}
		return this.gone(item)
	}
	async reply(text) {
		const item = await this.asked("question")
		await this.deaf()
		if (await this.page.has("button", text)) await this.page.click("button", text)
		else await this.type(text)
		return this.gone(item)
	}
	async secret(value) {
		const item = await this.asked("secret")
		await this.deaf()
		await this.page.fill(item.ask.name, value)
		await this.page.key("Enter")
		return this.gone(item)
	}
	async type(text) {
		await this.page.fill(WORDS.message, text)
		await this.page.key("Enter")
	}
	/** A question hears no key in its first half second. */
	deaf() {
		return wait(600)
	}

	stop() {
		return this.page.click("button", WORDS.stop)
	}
	mode(mode) {
		return this.page.click("radio", WORDS[mode])
	}
	bypass() {
		return this.page.click("radio", WORDS.bypass)
	}
	async carryOut(text = "") {
		if (text) await this.page.fill(WORDS.message, text)
		return this.mode("act")
	}
	async back(item, how) {
		await this.menu(item, how === "Change and send again")
		await this.page.click("item", how)
		await until("the restore's note", () => this.all("note").some(({ undo }) => undo))
		await this.page.sees(/before the message "/)
	}
	/** The menu of a message, by its button or by the right mouse button. */
	async menu(item, right = false) {
		const row = `${CHAT} [role=listitem]`
		if (right) return this.page.click(row, item.text, { button: "right" })
		await this.page.look(row, item.text, `([{ element }]) => { element.querySelector('[aria-label="This message"]').dataset.wanted = "" }`)
		await this.page.click("[data-wanted]")
		await this.page.run("document.querySelectorAll('[data-wanted]').forEach((one) => delete one.dataset.wanted)")
	}
	async undo() {
		await this.page.click("button", "Undo")
		await until("the restore undone", () => !this.all("note").some(({ undo }) => undo))
		// The page opens the chat once more. Nobody presses anything in that moment.
		await until("the page without it", async () => !(await this.page.has("button", "Undo")))
		await wait(300)
	}

	async picture(file) {
		await this.page.picture(file)
	}
	async close() {
		await this.page.close().catch(() => {})
	}
}
