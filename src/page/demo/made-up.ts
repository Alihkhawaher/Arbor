/** Everything the demo shows: a library that lends seeds, and nobody real. */

import { compare, count } from "../text/compare";
import type { Entry } from "./chat";

export const FILES = new Set(["src/due.ts", "src/loan.ts", "test/due.test.ts", "src/reminders/templates/reminder.en.html"]);

const picture = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 300"><rect width="480" height="300" fill="#dfe9df"/><rect y="210" width="480" height="90" fill="#b98f62"/><rect y="204" width="480" height="10" fill="#8d6a45"/>${[60, 150, 240, 330, 420]
	.map((x, i) => {
		const color = ["#5b8f6a", "#c9793b", "#7a5aa6", "#d2b04a", "#4f86a6"][i];
		return `<rect x="${x - 32}" y="112" width="64" height="94" rx="5" fill="#f7f3e8"/><rect x="${x - 32}" y="112" width="64" height="16" rx="5" fill="${color}"/><circle cx="${x}" cy="164" r="15" fill="${color}"/><path d="M${x} 190v-26m0 14q-12-2-13-12m13 8q12-2 13-12" stroke="#3c5a44" stroke-width="2.5" fill="none"/>`;
	})
	.join("")}</svg>`;
export const PICTURE = `data:image/svg+xml,${encodeURIComponent(picture)}`;

const BEFORE = `/** The day a packet has to be back. */
export function dueDate(from: Date, months: number): Date {
	const due = new Date(from);
	due.setMonth(due.getMonth() + months);
	return due;
}
`;
const AFTER = `/** The day a packet has to be back. */
export function dueDate(from: Date, months: number): Date {
	const due = new Date(from);
	due.setMonth(due.getMonth() + months, 1);
	due.setDate(Math.min(from.getDate(), daysIn(due))); // 31 January ends in February
	return due;
}
`;
const TEST = `test("a loan of a month ends in the next month", () => {
	expect(day(dueDate(new Date(2026, 0, 31), 1))).toBe("28 February")
	expect(day(dueDate(new Date(2028, 0, 31), 1))).toBe("29 February")
})
`;

export const counted = (edit: { before: string; after: string }) => count(compare(edit.before, edit.after));

const BEGIN: Entry[] = [
	{ key: "m1", type: "mine", text: "Packets borrowed on 31 January are due on 3 March. They should be due on 28 February. Find out why, fix it, and cover it with a test." },
	{
		key: "s1",
		type: "thought",
		first: true,
		time: "6 s",
		text: "31 January plus one month: setMonth keeps the 31, February has no 31, so the date runs over into March. The question is where the month is added, and whether anything relies on it.",
	},
	{ key: "s2", type: "read", files: ["src/due.ts", "src/loan.ts", "test/due.test.ts"], time: "0.1 s" },
	{ key: "s3", type: "search", what: "setMonth\\(", found: ["src/due.ts:4: due.setMonth(due.getMonth() + months);", "src/report.ts:31: start.setMonth(0, 1);"] },
	{ key: "s4", type: "said", text: "`setMonth` keeps the day, and February has no 31, so the date runs over into March. Only `src/due.ts` adds months, so the fix belongs there." },
	{ key: "s5", type: "edit", path: "src/due.ts", before: BEFORE, after: AFTER, from: 12 },
];

export const APPROVAL: Entry[] = [
	...BEGIN,
	{ key: "s6", type: "edit", path: "test/due.test.ts", before: "", after: TEST, from: 41, closed: true },
	{ key: "s7", type: "allow", command: "npm test -- test/due.test.ts" },
];

const OUTPUT = ` ✓ test/loan.test.ts   (11)
 ✓ test/due.test.ts    (7)
   ✓ a loan of a month ends in the next month
   ✓ a leap year has its 29 February

 18 passed in 0.9 s`;

export const ANSWER = `Packets borrowed at the end of a month are now due **on the last day of the next one**. The cause was in \`src/due.ts:4\`: \`setMonth\` kept the 31 and ran over into March.

| Borrowed | Due before | Due now |
|---|---|---:|
| 31 January 2026 | 3 March | 28 February |
| 31 January 2028 | 2 March | 29 February |
| 15 May 2026 | 15 June | 15 June |

What I did:

1. The month is added with the day set to the first, then the day comes back, but never beyond the month's last.
2. Two tests in [the test file](test/due.test.ts) cover a normal year and a leap year.

\`\`\`ts
const daysIn = (date: Date) =>
	new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate() // day 0: the last of the month before
\`\`\`

- [x] All 18 tests pass
- [ ] Loans that are already running keep their old date

> The reminder says "in one month" and not the day. It would be clearer with the date.

`;

export const FINISHED: Entry[] = [
	...BEGIN.slice(0, 5),
	{ ...(BEGIN[5] as Entry & { type: "edit" }), closed: true },
	{ key: "s6", type: "edit", path: "test/due.test.ts", before: "", after: TEST, from: 41, closed: true },
	{ key: "s7", type: "run", command: "npm test", output: OUTPUT, time: "2.1 s", state: "done" },
	{ key: "s8", type: "said", text: ANSWER, last: true },
];

export const BUSY: Entry[] = [
	{ key: "m1", type: "mine", text: "Get the reminder ready for spring: in Arabic too, with a picture of the shelf and a short sound for the app." },
	{ key: "s1", type: "read", first: true, files: ["src/reminders/templates/reminder.en.html"], time: "0.1 s" },
	{ key: "s2", type: "failed", verb: "Open", what: "https://seeds.example.org/spring", why: "The server did not answer within 30 s." },
	{ key: "s3", type: "made", what: "A shelf with five packets of seeds", time: "14 s" },
	{ key: "s4", type: "made", what: "A soft wooden knock, twice", time: "6 s", sound: true },
	{
		key: "s5",
		type: "tasks",
		tasks: [
			{ title: "ترجمة رسالة التذكير", state: "working", detail: "Edit src/reminders/templates/reminder.ar.html", end: "0:52" },
			{ title: "Smaller pictures for the app", state: "done", detail: "Five pictures, 340 KB in all", end: "1:10" },
		],
	},
	{ key: "s6", type: "run", command: "npm run preview", output: "Building 3 of 12\n  reminder.en.html\n  reminder.ar.html", time: "8 s", state: "working" },
	{ key: "s7", type: "said", streaming: true, text: "The picture and the sound are in `assets/`. While the translation is being made I look at the preview: the **date** is" },
];

export const QUESTION: Entry[] = [
	{ key: "m1", type: "mine", text: "Loans that run over the winter should be longer." },
	{ key: "s1", type: "read", first: true, files: ["src/loan.ts"], time: "0.1 s" },
	{ key: "s2", type: "said", text: "A loan is one month, whatever the season. I can make the winter longer in two ways." },
	{ key: "s3", type: "ask", question: "Which loans should be longer?", answers: ["Those that begin from November to January", "Those that end from December to February", "Both"] },
];

export const ARABIC: Entry[] = [
	{ key: "m1", type: "mine", text: "ترجم رسالة التذكير إلى العربية، واترك أسماء الحقول كما هي." },
	{ key: "s1", type: "read", first: true, files: ["src/reminders/templates/reminder.en.html"], time: "0.1 s" },
	{
		key: "s2",
		type: "said",
		text: `الرسالة فيها 9 نصوص. سأنشئ الملف \`reminder.ar.html\` وأضيف \`dir="rtl"\` إلى أول عنصر.

1. التاريخ يبقى بالأرقام نفسها: \`{{due}}\`
2. اسم المكتبة لا يُترجم
   - **Seed library** في كل الرسائل

> The English text stays as it is.

| النص | الترجمة |
|---|---|
| Your packet is due | حان موعد إعادة البذور |
| One more month | شهر آخر |`,
		last: true,
	},
	{ key: "m2", type: "mine", text: "Good. Now send me the preview.\nرقم الهاتف 0155 555 02 يظهر معكوسًا" },
];

export const LAST = [
	{ title: "Why the search is slow with umlauts", end: "2 h" },
	{ title: "رسالة التذكير بالعربية", end: "Mon" },
	{ title: "Move the opening hours to one file", end: "12 Dec" },
];

export const MODELS = [
	{ value: "birch-coder-30b", label: "birch-coder-30b", group: "Workshop", end: "200k, sees pictures", home: true },
	{ value: "wren-8b", label: "wren-8b", group: "Workshop", end: "32k", home: true },
	{ value: "heron-embed", label: "heron-embed", group: "Workshop", end: "8k", home: true },
	...["large", "large-thinking", "medium", "small", "small-fast", "coder", "vision", "mini"].map((name, index) => ({
		value: `lighthouse-${name}`,
		label: `lighthouse-${name}`,
		group: "Harbour gateway",
		end: ["1M, sees pictures", "1M", "400k", "200k", "200k", "128k", "128k, sees pictures", "32k"][index],
		home: false,
	})),
];

/** A chat of any length, its rows of very different heights, the same each time. */
export function long(rows: number): Entry[] {
	const entries: Entry[] = [];
	for (let index = 0; index < rows; index++) {
		const key = `row-${index}`;
		const kind = (index * 7919) % 11;
		if (index % 40 === 0) {
			entries.push({ key, type: "mine", text: `Message ${index}. ${"What it should do next, in some words. ".repeat(kind % 4)}` });
		} else if (kind < 5) {
			entries.push({ key, type: "read", files: [`src/part-${index}/file.ts`], time: "0.1 s" });
		} else if (kind < 8) {
			entries.push({ key, type: "said", text: `Row ${index}. ${"A sentence that takes some room on the line. ".repeat(kind * 2)}` });
		} else if (kind === 8) {
			entries.push({ key, type: "edit", path: `src/part-${index}/due.ts`, before: BEFORE, after: AFTER, from: index });
		} else {
			entries.push({ key, type: "run", command: `npm test ${index}`, output: "passed\n".repeat(kind), time: "2 s", state: "done" });
		}
	}
	return entries;
}
