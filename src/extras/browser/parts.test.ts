import { expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { madeUpContext, tempFolder } from "../../testing";
import { address } from "./index";
import { press } from "./keys";
import { Hidden, isSecret } from "../secrets";
import { placeOf, realOf, UNKNOWN } from "../place";
import { Tabs } from "./index";
import { BrowserTools } from "./tools";

test("addresses are read as a person means them", () => {
	expect(address("localhost:3000")).toBe("http://localhost:3000/");
	expect(address("192.168.1.1/x")).toBe("http://192.168.1.1/x");
	expect(address("example.com")).toBe("https://example.com/");
	for (const wrong of ["", "two words", "javascript:alert(1)", "edge://settings", "data:text/html,x"]) expect(() => address(wrong)).toThrow();
});

test("keys have names, and with Control a letter is no text", () => {
	expect(press("Enter")[0]).toMatchObject({ type: "keyDown", text: "\r", windowsVirtualKeyCode: 13 });
	expect(press("Control+A").map((event) => (event as { type: string }).type)).toEqual(["rawKeyDown", "rawKeyDown", "keyUp", "keyUp"]);
	expect(press("ctrl+shift+k")[2]).toMatchObject({ modifiers: 10, code: "KeyK" });
	expect(press("+")[0]).toMatchObject({ key: "+", text: "+" });
	expect(() => press("Entr")).toThrow('no key "Entr"');
});

test("secrets are known by their names and by what was typed", () => {
	for (const name of ["password", "accessToken", "X-Api-Key", "client_secret", "sessionId", "Set-Cookie", "password_confirmation", "user[password]"]) expect([name, isSecret(name)]).toEqual([name, true]);
	for (const name of ["author", "max_tokens", "session_title", "keyboard", "monkey", "spin"]) expect([name, isSecret(name)]).toEqual([name, false]);
	const hidden = new Hidden();
	for (const typed of ["correc", "correct horse"]) hidden.learn(typed);
	expect(hidden.clean(`{"x":"correct horse","token":"abc","n":1} a=1&api_key=9 correct%20horse Bearer abcdefghijk`)).toBe(
		`{"x":"(hidden)","token":"(hidden)","n":1} a=1&api_key=(hidden) (hidden) Bearer (hidden)`,
	);
	const same = (text: string) => expect(hidden.clean(text)).toBe(text);
	expect(hidden.clean(`{"pin":1234,"cvc": 99}`)).toBe(`{"pin":"(hidden)","cvc": "(hidden)"}`);
	expect(hidden.clean(`{"code":"123456","smsCode":"77"} code=4/0AbCdEf12345`)).toBe(`{"code":"(hidden)","smsCode":"(hidden)"} code=(hidden)`);
	same(`{"code":404,"n":12345} {"code":"NOT_FOUND"} statusCode=200000`);
	// Cut off at its end, and JSON inside of a text.
	expect(hidden.clean(`{"token":"abcde`)).toBe(`{"token":"(hidden)"`);
	expect(hidden.clean(String.raw`"{\"token\":\"ab\\\"c\",\"n\":1}"`)).toBe(String.raw`"{\"token\":\"(hidden)\",\"n\":1}"`);
	const form = (pin: string) => `--x\r\nContent-Disposition: form-data; name="pin"\r\n\r\n${pin}\r\n--x\r\nContent-Disposition: form-data; name="a"\r\n\r\nb\r\n--x--`;
	expect(hidden.clean(form("12"))).toBe(form("(hidden)"));
	expect(hidden.clean(`form-data; filename="b"; name="pin"\n\n12`)).toBe(`form-data; filename="b"; name="pin"\n\n(hidden)`);
	expect(hidden.clean(`x eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abc_-1 y`)).toBe("x (hidden) y");
});

test("no text takes long to be cleaned, whatever a page makes it of", () => {
	const hidden = new Hidden();
	for (const piece of [
		'form-data; name="a"\n', 'form-data; name="a" ', "form-data; ", 'form-data; name="pin"\n\nx\n', `form-data; name="a"${"x".repeat(900)}\n`, "eyJaaaaaaaaaa-", "eyJaaaaaaaaaaaa.", '"a": "',
		'\\"a\\": \\"', "a=", "a", "\\", '"', "Basic ", "Bearer aaaaaaa ", " ", "a%.[", '"a":', '"code":"1',
	]) {
		const text = piece.repeat(100_000 / piece.length);
		const start = performance.now();
		hidden.clean(text);
		// Bun gives up a pattern after a second or so, and Node never.
		expect([piece, performance.now() - start < 600]).toEqual([piece, true]);
	}
});

test("a file on another computer is asked for each time, but in Bypass, and not even looked for before", async () => {
	const folder = tempFolder();
	const tools = new BrowserTools(new Tabs(folder), folder, () => {});
	const [open] = tools.tools;
	const urls = ["file://server.example/share/a.html", "file:////server.example/share/a.html", "file://///server.example/share/a.html", "file:///////server.example/share/a.html", "file:////%3F/UNC/server.example/share/a.html"];
	if (process.platform === "win32") {
		mkdirSync(join(folder, "in"));
		// Only made, never followed: that would be a visit there.
		// Not everybody on Windows may make one.
		let made = true;
		try {
			symlinkSync("\\\\server.example\\share", join(folder, "in", "link"), "dir");
		} catch {
			made = false;
		}
		if (made) expect(realOf(join(folder, "in", "link", "a.html")).toLowerCase()).toBe("\\\\server.example\\share\\a.html");
		urls.push("\\\\server.example\\share\\a.html", "\\\\?\\UNC\\server.example\\share\\a.html", ...(made ? ["in/link/a.html"] : []));
	}
	for (const url of urls) {
		for (const asking of ["auto", "bypass"] as const) {
			const needs = (await open.check({ url }, madeUpContext({ folder, asking }))).needs ?? [];
			expect([url, needs.map(({ why, always, again }) => [why.includes("on another computer"), always, again])]).toEqual([url, asking === "auto" ? [[true, true, undefined]] : []]);
		}
	}
	writeFileSync(join(folder, "a.html"), "x");
	expect((await open.check({ url: "a.html" }, madeUpContext({ folder }))).needs).toEqual([]);
	expect(await placeOf(UNKNOWN)).toMatchObject({ kind: "web" });
});
