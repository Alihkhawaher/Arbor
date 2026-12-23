import { expect, test } from "bun:test";
import { address } from "./index";
import { press } from "./keys";
import { Hidden, isSecret } from "../secrets";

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
});
