import assert from "node:assert/strict"
import * as http from "node:http"
import test from "node:test"
import { actions } from "../actions.mjs"

const action = (name) => actions.find((a) => a.name === name)
const ctx = { fetch: (url, init) => fetch(url, init), log() {}, settings: { get() {}, set() {} }, secrets: {} }

test("time_now gives the time in the zone asked for", async () => {
	const result = await action("time_now").run({ timezone: "Asia/Tokyo" }, ctx)
	assert.equal(result.timezone, "Asia/Tokyo")
	assert.match(result.local, /\d{4}/)
	assert.ok(Math.abs(Date.parse(result.iso) - Date.now()) < 60_000)
})

test("http_status reads the status of a local server", async () => {
	const server = http.createServer((_req, res) => {
		res.writeHead(418, { "Content-Type": "text/plain" })
		res.end("teapot")
	})
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
	try {
		const result = await action("http_status").run({ url: `http://127.0.0.1:${server.address().port}/` }, ctx)
		assert.equal(result.status, 418)
		assert.equal(result.ok, false)
		assert.equal(result.content_type, "text/plain")
	} finally {
		server.close()
	}
})

test("http_status refuses an address that is not http", async () => {
	await assert.rejects(action("http_status").run({ url: "file:///etc/hosts" }, ctx), /http/)
})
