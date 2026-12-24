import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { actions } from "../actions.mjs";

const action = (name) => actions.find((one) => one.name === name);
const run = (name, args) => action(name).run(args, { fetch });

test("time_now is the time in that zone", async () => {
	const { timezone, local, utc } = await run("time_now", { timezone: "Asia/Tokyo" });
	assert.equal(timezone, "Asia/Tokyo");
	assert.match(local, /\d{4}/);
	assert.ok(Math.abs(Date.parse(utc) - Date.now()) < 60_000);
});

test("http_status tells a refusal, a silence and nobody there apart", async () => {
	const server = http.createServer((ask, answer) => {
		if (ask.url === "/old") answer.writeHead(302, { location: "/new" }).end();
		else if (ask.url !== "/slow") answer.writeHead(418, { "content-type": "text/plain" }).end("teapot");
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	const url = `http://127.0.0.1:${server.address().port}`;
	const { ok, status, type } = await run("http_status", { url });
	assert.deepEqual({ ok, status, type }, { ok: false, status: 418, type: "text/plain" });
	const old = await run("http_status", { url: `${url}/old` });
	assert.deepEqual([old.ok, old.status, old.leadsTo], [true, 302, `${url}/new`]);
	assert.equal((await run("http_status", { url: `${url}/slow`, seconds: 0.2 })).error, "no answer in time");
	server.closeAllConnections();
	await new Promise((done) => server.close(done));
	const nobody = await run("http_status", { url });
	assert.deepEqual([nobody.ok, typeof nobody.error], [false, "string"]);
	await assert.rejects(run("http_status", { url: "file:///etc/hosts" }), /http/);
});

test("webhook_try sends the body and gives back the answer", async () => {
	const server = http.createServer(async (ask, answer) => {
		let body = "";
		for await (const part of ask) body += part;
		answer.end(`${ask.method} ${ask.headers["content-type"]} ${body}`);
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	const url = `http://127.0.0.1:${server.address().port}`;
	const sent = await run("webhook_try", { url, body: { event: "test" } });
	assert.deepEqual(sent, { ok: true, status: 200, answer: 'POST application/json {"event":"test"}', cut: false });
	server.closeAllConnections();
	await new Promise((done) => server.close(done));
	await assert.rejects(run("webhook_try", { url, body: {} }), /Nothing came back/);
});

test("webhook_try is held back until the address was looked at", () => {
	const { after, check } = action("webhook_try").guard;
	assert.deepEqual(after, [{ action: "http_status", same: ["url"], minutes: 30 }]);
	assert.equal(check({ url: "https://example.com" }), true);
	assert.match(check({ url: "file:///etc/hosts" }), /http/);
});
