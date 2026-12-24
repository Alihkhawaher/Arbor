/** Where the page begins: it finds the program behind it, in VS Code by its messages, in a browser by a WebSocket. */

import { connect, type Port, type ToPage, type ToProgram } from "../api";
import { show } from "./index";
import { keepHere } from "./kept";
import { notice } from "./program";

declare const acquireVsCodeApi: undefined | (() => { postMessage(message: unknown): void });

function port(lost: () => void): Port<ToProgram, ToPage> {
	if (typeof acquireVsCodeApi === "function") {
		const code = acquireVsCodeApi();
		const made: Port<ToProgram, ToPage> = { send: (message) => code.postMessage(message), receive() {} };
		window.addEventListener("message", (event) => made.receive(event.data));
		return made;
	}
	// The address the program gave to the browser has a word in it that lets this page in: it goes along.
	const join = () => new WebSocket(`${location.origin.replace(/^http/, "ws")}/channel${location.search}`);
	const socket = join();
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
	// The computer slept, or Arbor has ended. When it is there again, the page begins anew where it was.
	const anew = () => (keepHere(), location.reload());
	const back = () => {
		const next = join();
		next.onopen = anew;
		next.onclose = () => setTimeout(back, 2000);
	};
	socket.onclose = () => {
		notice.set({
			text: "Arbor can't be reached. If you have ended it, start it again and open the address it shows.", bad: true, stays: true,
			act: { label: "Load it again", run: anew },
		});
		// What still waits for an answer fails now, or its buttons would never come back.
		lost();
		back();
	};
	return made;
}

const link: ReturnType<typeof connect> = connect(port(() => link.lost()));
show(link.program, document.body);
