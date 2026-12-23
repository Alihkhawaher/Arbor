/** What our tests use of Bun's own test runner, in place of its types package. */
declare module "bun:test" {
	type Run = () => unknown;
	interface Test {
		(name: string, run: Run, options?: number | { timeout?: number }): void;
		skip: Test;
		only: Test;
		if(condition: boolean): Test;
		skipIf(condition: boolean): Test;
	}
	export const test: Test;
	export function describe(name: string, run: () => void): void;
	export function beforeAll(run: Run, wait?: number): void;
	export function beforeEach(run: Run): void;
	export function afterEach(run: Run): void;
	export function afterAll(run: Run, wait?: number): void;

	interface Expect<Result> {
		not: Expect<Result>;
		resolves: Expect<Promise<void>>;
		rejects: Expect<Promise<void>>;
		toBe(value: unknown): Result;
		toEqual(value: unknown): Result;
		toStrictEqual(value: unknown): Result;
		toMatchObject(value: object): Result;
		toContain(value: unknown): Result;
		toMatch(value: string | RegExp): Result;
		toHaveLength(length: number): Result;
		toBeUndefined(): Result;
		toBeNull(): Result;
		toBeTruthy(): Result;
		toBeFalsy(): Result;
		toBeGreaterThan(value: number): Result;
		toBeLessThan(value: number): Result;
		toBeCloseTo(value: number, digits?: number): Result;
		toBeInstanceOf(type: unknown): Result;
		toThrow(message?: string | RegExp): Result;
	}
	export function expect(value: unknown, message?: string): Expect<void>;
}
