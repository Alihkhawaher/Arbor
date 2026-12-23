/** Arbor's example: a made-up hat shop with two bugs, its project, and two recorded sessions to look at before there is a model. */

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ModelMessage, ModelRef, PastSession, Project } from "../api";
import type { Template } from "./templates";

const PROMPT = `This is Arbor's example, a made-up hat shop in shop/. Show me what you can do:

1. Open shop/index.html in the browser, put a hat into the cart and see what goes wrong. Mend shop/app.js, load the page again, and add two hats until the cart shows the right number and sum without an error.
2. Start a second session that looks at your change with fresh eyes, on another model if there is one. Tell it which file you changed and why, and end your turn: its report comes to you.
3. Then tell me in a few lines what was broken, what you changed, and what the other session said on which model.`;

const HATS = [["Sun hat", "12.50"], ["Wool cap", "9.00"], ["Top hat", "30.00"]];
const FILES: Record<string, string> = {
	"README.md": `# Arbor's example

A made-up hat shop. Its cart (\`shop/app.js\`) has two bugs, for Arbor to find in the browser and to mend.

A session with this task uses the shop in the browser beside the chat, mends it, and starts a second session that looks at the
change. The two sessions named "recorded" show such a run; no model ran for them.

This folder is a copy. Each run begins with a fresh one, and the one before is put aside in \`tasks-earlier\`.
`,
	"shop/index.html": `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<title>Made-up hat shop</title>
	<style>
		body { font: 18px system-ui, sans-serif; margin: 32px; }
		.hats { display: flex; flex-wrap: wrap; gap: 16px; }
		.hat { width: 180px; padding: 16px; border: 1px solid #b9c7bd; border-radius: 8px; }
		button { font: inherit; margin-top: 10px; }
	</style>
</head>
<body>
	<h1>Made-up hat shop</h1>
	<p id="cart">Cart: 0 hats, 0.00</p>
	<div class="hats">
${HATS.map(([name, price]) => `\t\t<div class="hat"><b>${name}</b><br>${price}<br><button data-price="${price}">Add to cart</button></div>`).join("\n")}
	</div>
	<script src="app.js"></script>
</body>
</html>
`,
	"shop/app.js": `// The cart of the made-up hat shop. It has two bugs.
const cart = { count: 0, total: 0 }

function show() {
	document.getElementById("cart").textContent = \`Cart: \${cart.count} hats, \${cart.total.toFixed(2)}\`
}

for (const button of document.querySelectorAll("button[data-price]")) {
	button.addEventListener("click", () => {
		cart.count++
		cart.total = cart.total + button.dataset.price
		show()
		save()
	})
}

function save() {
	localStorage.setItem("cart", JSON.stringify(cart))
	tellTheShop(cart)
}
`,
};

const FIX = "example-fix";
const REVIEW = "example-review";
type Step = { user: string; from?: string } | { say?: string; call?: [name: string, args: object, result: string] };

function recorded(project: Project): PastSession[] {
	const page = pathToFileURL(join(project.folder, "shop", "index.html")).href;
	const app = join(project.folder, "shop", "app.js");
	const review =
		"Look at a change in shop/app.js, the cart of a made-up hat shop. The price is made a number now before it is added, and the call of tellTheShop, which nothing defines, is gone. Is that right, and does anything else in the file break the cart?";
	const verdict =
		"The change is right. `Number(…)` makes the sum a number, so `toFixed` works, and nothing else uses `tellTheShop`. The cart is still kept in `localStorage`.";
	const fix: Step[] = [
		{ user: `Recorded: no model ran for this.\n\n${PROMPT}` },
		{
			say: "I'll open the shop and try the cart.",
			call: [
				"browser_open",
				{ url: page },
				"Made-up hat shop\nCart: 0 hats, 0.00\n[1] Add to cart (Sun hat)\n[2] Add to cart (Wool cap)\n[3] Add to cart (Top hat)",
			],
		},
		{ call: ["browser_click", { target: "1" }, "Cart: 0 hats, 0.00\nError: cart.total.toFixed is not a function, app.js:5"] },
		{ say: "The click failed in `show()`. Now the script.", call: ["read", { path: app }, FILES["shop/app.js"]] },
		{
			say: 'The price of a button is a text, so 0 and "12.50" become "012.50". It has to be a number. And `save()` calls `tellTheShop`, which is nowhere.',
			call: [
				"edit",
				{ path: app, old: "cart.total + button.dataset.price", new: "cart.total + Number(button.dataset.price)" },
				"1 line changed.",
			],
		},
		{ call: ["edit", { path: app, old: "\ttellTheShop(cart)\n", new: "" }, "1 line taken out."] },
		{ call: ["browser_open", { url: page }, "Made-up hat shop\nCart: 0 hats, 0.00"] },
		{ call: ["browser_click", { target: "1" }, "Cart: 1 hats, 12.50"] },
		{ call: ["browser_click", { target: "2" }, "Cart: 2 hats, 21.50"] },
		{
			say: "12.50 and 9.00 are 21.50, and there is no error any more. Another model looks at it now.",
			call: ["start_session", { message: review }, `Started ${REVIEW}. Its report comes to you as a message.`],
		},
		{ say: "The other session looks at the change. I go on when its report is here." },
		{ user: verdict, from: REVIEW },
		{
			say: "The cart works: two hats show **2 hats, 21.50**, without an error.\n\n- **Broken:** the price was added as a text, so showing the sum failed; and `save()` called a function that doesn't exist.\n- **Changed:** `shop/app.js` makes the price a number, and the call is gone.\n- **The other session** found the change right.",
		},
	];
	const look: Step[] = [
		{ user: review, from: FIX },
		{
			call: [
				"read",
				{ path: app },
				FILES["shop/app.js"]
					.replace("button.dataset.price\n", "Number(button.dataset.price)\n")
					.replace("\ttellTheShop(cart)\n", ""),
			],
		},
		{ say: verdict },
	];
	const end = Date.now() - 60_000;
	const model: ModelRef = { provider: "recorded", model: "recorded" };
	const past = (id: string, title: string, parent: string | null, steps: Step[]): PastSession => ({
		info: {
			id,
			title,
			folder: project.folder,
			project: project.id,
			parent,
			model,
			created: end - steps.length * 20_000,
			updated: parent ? end - 1 : end,
			recorded: true,
		},
		messages: steps.flatMap((step, n): PastSession["messages"] => {
			const at = end - (steps.length - n) * 20_000;
			if ("user" in step) {
				return [
					{
						at,
						from: step.from ? { by: "session", session: step.from } : { by: "user" },
						message: { role: "user", text: step.user, files: [] },
					},
				];
			}
			const call = step.call && { id: `${id}-${n}`, name: step.call[0], args: JSON.stringify(step.call[1]) };
			const usage = {
				model,
				at,
				prompt: 0,
				cached: 0,
				written: 0,
				readSpeed: 0,
				writeSpeed: 0,
				measured: false,
				firstPiece: 0,
				time: 0,
				drafted: 0,
				draftsKept: 0,
				cost: null,
			};
			const answer: ModelMessage = {
				role: "model",
				answer: {
					text: step.say ?? "",
					thinking: "",
					calls: call ? [call] : [],
					sealed: null,
					end: call ? "calls" : "done",
					usage,
				},
			};
			if (!call || !step.call) return [{ at, message: answer }];
			return [
				{ at, message: answer },
				{
					at: at + 5_000,
					message: {
						role: "results",
						results: [{ id: call.id, name: call.name, ok: true, text: step.call[2], files: [] }],
					},
				},
			];
		}),
	});
	return [past(FIX, "Recorded: mend the hat shop", null, fix), past(REVIEW, "Recorded: look at the change", FIX, look)];
}

export const EXAMPLE: Template = {
	id: "example",
	title: "Arbor's example",
	about: "Mends a made-up hat shop: uses it in the browser, finds two bugs, and has a second session look at the change.",
	project: { folder: "example", name: "Arbor's example" },
	prompt: PROMPT,
	files: FILES,
	recorded,
};
