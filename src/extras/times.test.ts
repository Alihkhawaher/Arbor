import { afterEach, expect, test } from "bun:test";
import { latest, next, read, words } from "./times";

const zone = process.env.TZ;
afterEach(() => {
	if (zone === undefined) delete process.env.TZ;
	else process.env.TZ = zone;
});

const at = (text: string) => new Date(text).getTime();
/** The next times after one, as they stand on a clock. */
function after(when: string, from: number, many: number): string[] {
	const found: string[] = [];
	for (let time = next(when, from); time !== null && found.length < many; time = next(when, time)) {
		const day = new Date(time);
		found.push(`${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()} ${day.getHours()}:${String(day.getMinutes()).padStart(2, "0")}`);
	}
	return found;
}

test("in words", () => {
	const said: Record<string, string> = {
		"* * * * *": "Every minute",
		"*/5 * * * *": "Every 5 minutes",
		"0 * * * *": "Every hour",
		"15 * * * *": "Every hour, at 15 past",
		"0 */6 * * *": "Every 6 hours from midnight on",
		"*/15 8-17 * * mon-fri": "Every 15 minutes from 08:00 to 17:45, Monday to Friday",
		"0 8-17 * * *": "Every hour from 08:00 to 17:00",
		"*/40 * * * *": "Every hour, at 0 and 40 past", // Not every 40 minutes.
		"5,20,40 1,3,5 * * *": "Every hour of 1, 3 and 5, at 5, 20 and 40 past",
		"0 8 * * *": "Each day at 08:00",
		"0 8,12,18 * * *": "Each day at 08:00, 12:00 and 18:00",
		"0 8 * * 1-5": "Monday to Friday at 08:00",
		"30 22 * * 0": "Sunday at 22:30",
		"30 22 * * 7": "Sunday at 22:30",
		"0 8 * DEC sat-sun": "Saturday and Sunday in December at 08:00",
		"0 7 1,15 * *": "On the 1st and 15th of each month at 07:00",
		"0 8 31 * *": "On the 31st of each month that has one at 08:00",
		"0 0 29 2 *": "On the 29th of February, where there is one, at 00:00",
		"0 8 13 * 5": "On the 13th of each month, and also each Friday, at 08:00",
		"0 8 13 1,7 5": "On the 13th of January and July, and also each Friday in these months, at 08:00",
		"0 8 */2 * 1": "On the 1st and each 2nd day after it of each month, if it is a Monday, at 08:00",
		"*/10 * 1 * *": "Every 10 minutes, on the 1st of each month",
	};
	for (const [when, expected] of Object.entries(said)) expect(`${when}: ${words(when)}`).toBe(`${when}: ${expected}`);
	expect(words(at("2026-12-31T18:05"))).toBe("Once, on Thursday, 31 December 2026 at 18:05");
});

test("what is wrong is said, also of a day that never comes", () => {
	const wrong: Record<string, string> = {
		"": "Five fields", "0 8 * *": "Five fields", "@daily": "Five fields", "61 * * * *": '"61" is no minute', "0 24 * * *": '"24" is no hour', "0 8 0 * *": "from 1 to 31",
		"0 8 * foo *": "a name such as Feb", "0 8 * * L": '"L" is no day of the week', "0 8 , * *": "can't be read", "0 8 1- * *": "can't be read", "-5 8 * * *": "can't be read",
		"0 8 * * 5-1": "ends before it begins", "*/0 * * * *": "from 1 to 59", "*/90 * * * *": "from 1 to 59", "1.5 * * * *": '"1.5" is no minute',
		"0 8 30 2 *": "there is no 30th of February", "0 8 31 4,6 *": "there is no 31st of April or June",
	};
	for (const [when, expected] of Object.entries(wrong)) expect(() => read(when, 0), when).toThrow(expected);
	expect(() => read(at("2026-01-01T08:00"), at("2026-01-01T08:00"))).toThrow("over already");
	expect(() => read(Number.NaN, 0)).toThrow("no time");
	// With a day of the week as well there are times.
	expect(read("0 8 30 2 1", at("2026-01-01T00:00")).next.length).toBe(3);
});

test("the next times", () => {
	const from = at("2026-12-24T08:00");
	expect(after("0 8 * * 1-5", from, 3)).toEqual(["2026-12-25 8:00", "2026-12-28 8:00", "2026-12-29 8:00"]);
	expect(after("0 8 31 * *", from, 4)).toEqual(["2026-12-31 8:00", "2027-1-31 8:00", "2027-3-31 8:00", "2027-5-31 8:00"]);
	expect(after("0 0 29 2 *", from, 2)).toEqual(["2028-2-29 0:00", "2032-2-29 0:00"]);
	// No leap year at 2100, and a day of the week that must fit too.
	expect(after("0 0 29 2 *", at("2097-01-01T00:00"), 1)).toEqual(["2104-2-29 0:00"]);
	expect(after("0 0 29 2 */6", from, 1)).toEqual(["2032-2-29 0:00"]);
	// The 13th or a Friday.
	expect(after("0 8 13 * 5", at("2027-01-09T00:00"), 3)).toEqual(["2027-1-13 8:00", "2027-1-15 8:00", "2027-1-22 8:00"]);
	expect(read("*/20 9 * * *", from).next.map((time) => (time - from) / 60_000)).toEqual([60, 80, 100]);
	expect(next(from, from)).toBe(null);
	expect(next(from, from - 1)).toBe(from);
});

test("the last time that has come", () => {
	expect(latest("0 8 * * *", at("2026-12-01T00:00"), at("2026-12-24T07:59"))).toBe(at("2026-12-23T08:00"));
	expect(latest("0 8 * * *", at("2026-12-23T08:00"), at("2026-12-24T07:59"))).toBe(null);
	expect(latest("0 8 * * *", at("2026-12-23T08:00"), at("2026-12-24T08:00"))).toBe(at("2026-12-24T08:00"));
	expect(latest("0 0 29 2 *", at("2027-01-01T00:00"), at("2030-01-01T00:00"))).toBe(at("2028-02-29T00:00"));
	expect(latest(5, 5, 9)).toBe(null);
	expect(latest(6, 5, 9)).toBe(6);
});

test("the clocks go forward and back: each time comes once", () => {
	process.env.TZ = "Europe/Berlin";
	expect(new Date(2026, 6, 1).getTimezoneOffset()).toBe(-120); // The zone is taken.
	// There is no 02:30 on 29 March, and two on 25 October.
	expect(after("30 2 * * *", at("2026-03-28T12:00"), 2)).toEqual(["2026-3-29 3:30", "2026-3-30 2:30"]);
	const night = next("30 2 * * *", at("2026-10-24T12:00")) ?? 0;
	expect(new Date(night).toISOString()).toBe("2026-10-25T00:30:00.000Z");
	expect(after("30 2 * * *", night, 1)).toEqual(["2026-10-26 2:30"]);
	// Looked at in the second 02:45 there is nothing new.
	expect(latest("30 2 * * *", night, night + 75 * 60_000)).toBe(null);
	expect(after("0 * * * *", at("2026-03-29T00:30"), 3)).toEqual(["2026-3-29 1:00", "2026-3-29 3:00", "2026-3-29 4:00"]);
	expect(after("0 * * * *", at("2026-10-25T00:30"), 3)).toEqual(["2026-10-25 1:00", "2026-10-25 2:00", "2026-10-25 3:00"]);
	expect(after("30 2,3 * * *", at("2026-03-29T00:00"), 2)).toEqual(["2026-3-29 3:30", "2026-3-30 2:30"]);
	// Here the clocks change at midnight, so a day has no 00:00.
	process.env.TZ = "Africa/Cairo";
	expect(after("0 0 * * *", at("2026-04-23T12:00"), 2)).toEqual(["2026-4-24 1:00", "2026-4-25 0:00"]);
});
