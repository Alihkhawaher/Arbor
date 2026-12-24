/** The times of a schedule by this computer's clock: once, or the five fields of cron. Read, said in words, and looked up. */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** So many days a month has at most. */
const LONG = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

interface Field { name: string; from: number; to: number; names: string[] }
const FIELDS: Field[] = [
	{ name: "minute", from: 0, to: 59, names: [] }, { name: "hour", from: 0, to: 23, names: [] }, { name: "day of the month", from: 1, to: 31, names: [] },
	{ name: "month", from: 1, to: 12, names: MONTHS }, { name: "day of the week", from: 0, to: 7, names: WEEK },
];

interface Times {
	minutes: number[]; hours: number[]; days: number[]; months: number[]; week: number[];
	either: boolean; // Days of the month and of the week are both given: as in cron, one of them is enough.
}

/** One field: `*`, numbers, names, ranges and steps, with commas between them. */
function numbers(given: string, { name, from, to, names }: Field): number[] {
	const value = (word: string): number => {
		const named = /^[a-z]{3,}$/i.test(word) ? names.findIndex((each) => each.toLowerCase().startsWith(word.toLowerCase())) : -1;
		const number = named >= 0 ? named + from : /^\d{1,2}$/.test(word) ? Number(word) : -1;
		if (number >= from && number <= to) return number;
		throw new Error(`"${word}" is no ${name}. It is a number from ${from} to ${to}${names.length ? `, or a name such as ${names[1].slice(0, 3)}` : ""}.`);
	};
	const found = new Set<number>();
	for (const part of given.split(",")) {
		const [, all, first, last, step] = /^(?:(\*)|([^-/*]+)(?:-([^-/*]+))?)(?:\/(\d+))?$/.exec(part) ?? [];
		if (!all && !first) throw new Error(`"${given}" can't be read as a ${name}. There are *, 5, 1-5, 1,15 and */10.`);
		const low = all ? from : value(first);
		let high = last ? value(last) : all || step ? to : low;
		if (last && to === 7 && high === 0) high = 7; // Saturday to Sunday.
		if (high < low) throw new Error(`"${part}" ends before it begins.`);
		const by = Number(step ?? 1);
		if (step && (by < 1 || by > high - low)) throw new Error(`"${part}": a step goes from 1 to ${high - low} here.`);
		for (let number = low; number <= high; number += by) found.add(to === 7 ? number % 7 : number);
	}
	return [...found].sort((a, b) => a - b);
}

/** Fails with what is wrong, also when the day never comes. */
function parse(when: string): Times {
	const fields = when.trim().split(/\s+/);
	if (fields.length !== 5) throw new Error('Five fields are needed: minute, hour, day of the month, month, day of the week. "0 8 * * 1-5" is Monday to Friday at 08:00.');
	const [minutes, hours, days, months, week] = fields.map((field, n) => numbers(field, FIELDS[n]));
	const times = { minutes, hours, days, months, week, either: !fields[2].startsWith("*") && !fields[4].startsWith("*") };
	if (!times.either && !months.some((month) => days[0] <= LONG[month - 1])) throw new Error(`This never comes: there is no ${nth(days[0])} of ${join(months.map((month) => MONTHS[month - 1]), "or")}.`);
	return times;
}

/**
 * All times of a day. One in the hour that is left out when the clocks go forward comes an hour later, one in the hour that comes
 * twice only the first time; so each comes once.
 */
function timesOf({ minutes, hours, days, months, week, either }: Times, day: Date): number[] {
	const [year, month, date] = [day.getFullYear(), day.getMonth(), day.getDate()];
	const [inMonth, inWeek] = [days.includes(date), week.includes(day.getDay())];
	if (!months.includes(month + 1) || !(either ? inMonth || inWeek : inMonth && inWeek)) return [];
	const all = hours.flatMap((hour) => minutes.map((minute) => new Date(year, month, date, hour, minute).getTime()));
	return [...new Set(all)].sort((a, b) => a - b);
}

/** The first time after `after`; null: there is none any more. */
export function next(when: string | number, after: number): number | null {
	if (typeof when === "number") return when > after ? when : null;
	const times = parse(when);
	const start = new Date(after);
	// Between two 29 February on the same day of the week can lie 40 years.
	for (let day = noon(start, 0); day.getFullYear() <= start.getFullYear() + 41; day = times.months.includes(day.getMonth() + 1) ? noon(day, 1) : new Date(day.getFullYear(), day.getMonth() + 1, 1, 12)) {
		const found = timesOf(times, day).find((time) => time > after);
		if (found !== undefined) return found;
	}
	return null;
}

/** The last time until `now`, if it is after `since`. */
export function latest(when: string | number, since: number, now: number): number | null {
	if (typeof when === "number") return when > since && when <= now ? when : null;
	const times = parse(when);
	for (let day = noon(new Date(now), 0); day.getTime() > since - 24 * 3_600_000; day = noon(day, -1)) {
		const found = timesOf(times, day).findLast((time) => time <= now);
		if (found !== undefined) return found > since ? found : null;
	}
	return null;
}

const noon = (day: Date, more: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + more, 12);

// ---- In words

const two = (value: number) => String(value).padStart(2, "0");
const clock = (hour: number, minute: number) => `${two(hour)}:${two(minute)}`;
const join = (words: string[], last = "and") => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`);
const nth = (day: number) => `${day}${(day % 100 > 10 && day % 100 < 14 ? "" : ["", "st", "nd", "rd"][day % 10]) || "th"}`;

/** Those that follow each other without a gap, as the first and the last of them. */
function runs(values: number[]): [number, number][] {
	const found: [number, number][] = [];
	for (const value of values) {
		const last = found.at(-1);
		if (last?.[1] === value - 1) last[1] = value;
		else found.push([value, value]);
	}
	return found;
}
/** "Monday to Friday and Sunday". Two neighbours are no range. */
const spans = (values: number[], name: (value: number) => string) =>
	join(runs(values).flatMap(([first, last]) => (last - first > 1 ? [`${name(first)} to ${name(last)}`] : [...new Set([first, last])].map(name))));

/** The step, when they go evenly through all of the hour or the day; else 0. */
function pace(values: number[], size: number): number {
	const step = size / values.length;
	return Number.isInteger(step) && values.every((value, n) => value === n * step) ? step : 0;
}

function hoursOf({ minutes, hours }: Times): string {
	const [first] = minutes;
	const steps = minutes.length > 1 ? pace(minutes, 60) : 0;
	const parts = runs(hours).map(([from, to]) => `from ${clock(from, first)} to ${clock(to, minutes.at(-1) ?? 0)}`);
	if (steps) return `Every ${steps === 1 ? "minute" : `${steps} minutes`}${hours.length === 24 ? "" : ` ${join(parts)}`}`;
	if (minutes.length === 1) {
		if (hours.length === 24) return `Every hour${first ? `, at ${first} past` : ""}`;
		if (!first && hours.length > 2 && pace(hours, 24)) return `Every ${pace(hours, 24)} hours from midnight on`;
		if (hours.length > 3 && parts.length === 1) return `Every hour ${parts[0]}`;
	}
	if (minutes.length === 1 || minutes.length * hours.length < 9) return `at ${join(hours.flatMap((hour) => minutes.map((minute) => clock(hour, minute))))}`;
	return `Every hour${hours.length === 24 ? "" : ` of ${spans(hours, String)}`}, at ${join(minutes.map(String))} past`;
}

function daysOf({ days, months, week, either }: Times): string {
	const year = months.length === 12;
	const names = spans(months, (month) => MONTHS[month - 1]);
	const [allDays, allWeek] = [days.length === 31, week.length === 7];
	if (either ? allDays || allWeek : allDays && allWeek) return `Each day${year ? "" : ` in ${names}`}`;
	const weekdays = spans(week.map((day) => day || 7).sort(), (day) => WEEK[day % 7]);
	if (allDays) return `${weekdays}${year ? "" : ` in ${names}`}`;
	const missing = months.some((month) => LONG[month - 1] < (days.at(-1) ?? 0)) || (months.includes(2) && days.at(-1) === 29);
	const step = days.length > 6 && days[0] === 1 ? days[1] - 1 : 0;
	const every = step > 1 && days.length === Math.ceil(31 / step) && days.every((day, n) => day === 1 + n * step);
	const which = every ? `On the 1st and each ${nth(step)} day after it` : `On the ${spans(days, nth)}`;
	const dates = `${which} of ${year ? "each month" : names}${every || !missing ? "" : year ? " that has one" : ", where there is one,"}`;
	if (allWeek) return dates;
	return either ? `${dates.replace(/,$/, "")}, and also each ${weekdays}${year ? "" : " in these months"},` : `${dates}, if it is a ${weekdays},`;
}

/** As the user reads it: "Monday to Friday at 08:00". */
export function words(when: string | number): string {
	if (typeof when === "number") {
		const time = new Date(when);
		if (Number.isNaN(time.getTime())) throw new Error("This is no time.");
		return `Once, on ${WEEK[time.getDay()]}, ${time.getDate()} ${MONTHS[time.getMonth()]} ${time.getFullYear()} at ${clock(time.getHours(), time.getMinutes())}`;
	}
	const times = parse(when);
	const [hours, days] = [hoursOf(times), daysOf(times)];
	if (hours.startsWith("at")) return `${days} ${hours}`;
	return days === "Each day" ? hours : `${hours}, ${days.replace(/^(On|Each)/, (word) => word.toLowerCase()).replace(/,$/, "")}`;
}

/** For what is being typed. */
export function read(when: string | number, now: number): { words: string; next: number[] } {
	const said = words(when);
	const found: number[] = [];
	for (let time = next(when, now); time !== null && found.length < 3; time = next(when, time)) found.push(time);
	if (!found.length) throw new Error("This time is over already.");
	return { words: said, next: found };
}
