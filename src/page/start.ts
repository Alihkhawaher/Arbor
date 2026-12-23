/** Where the page begins: it finds the program behind it, in VS Code by its messages, in a browser by a WebSocket. */

import { connect, type Port, type ToPage, type ToProgram } from "../api";
import { show } from "./index";

declare const acquireVsCodeApi: undefined | (() => { postMessage(message: unknown): void });

function port(): Port<ToProgram, ToPage> {
	if (typeof acquireVsCodeApi === "function") {
		const code = acquireVsCodeApi();
		const made: Port<ToProgram, ToPage> = { send: (message) => code.postMessage(message), receive() {} };
		window.addEventListener("message", (event) => made.receive(event.data));
		return made;
	}
	// The address the program gave to the browser has a word in it that lets this page in: it goes along.
	const socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/channel${location.search}`);
	const early: string[] = [];
	const made: Port<ToProgram, ToPage> = {
		send(message) {
			const text = JSON.stringify(message);
			if (socket.readyState === WebSocket.CONNECTING) early.push(text);
			else socket.send(text);
		},
		receive() {},
	};
	socket.onopen = () => early.splice(0).forEach((text) => void socket.send(text));
	socket.onmessage = (event) => made.receive(JSON.parse(event.data));
	return made;
}

show(connect(port()).program, document.body);
