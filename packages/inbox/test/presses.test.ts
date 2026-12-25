import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newPresses } from "../src/presses.ts";
import type { Presses } from "../src/presses.ts";

let presses: Presses;

beforeEach(() => {
	vi.useFakeTimers();
	presses = newPresses();
	presses.shows("plan, version 1", "as it began");
});

afterEach(() => {
	vi.useRealTimers();
});

/** Presses a yes, or sends the person's own words, after each of `waits` in milliseconds: which went. */
const pressed = (waits: ReadonlyArray<number>, isTheirWords = false) =>
	waits.map((wait) => {
		vi.advanceTimersByTime(wait);

		return presses.answers(isTheirWords) === null;
	});

describe("an answer pressed", () => {
	it("goes at once, and again and again, where nothing new has come", () => {
		presses.shows("plan, version 1", "as it began");
		expect(pressed([0, 50, 50])).toEqual([true, true, true]);
	});

	it.each([
		["a yes", false],
		["what they wrote", true],
	])("is held within 700 ms of a new version, and goes after that: %s", (_, isTheirWords) => {
		presses.shows("plan, version 2", "as it is now");
		expect(pressed([690], isTheirWords)).toEqual([false]);
		expect(pressed([710], isTheirWords)).toEqual([true]);

		presses.shows("another ask", "as it began");
		expect(pressed([710], isTheirWords)).toEqual([true]);
	});

	it("is held by a word in the thread where it is a yes, and not where they wrote it", () => {
		presses.shows("plan, version 1", "with a word more");
		expect(pressed([100], true)).toEqual([true]);
		presses.shows("plan, version 1", "with two words more");
		expect(pressed([100], false)).toEqual([false]);
	});

	it("is held for as long as the presses go on that began before it, until a pause", () => {
		expect(pressed([0])).toEqual([true]);
		vi.advanceTimersByTime(100);
		presses.shows("plan, version 2", "as it is now");
		expect(pressed([150, 250, 250, 250, 250])).toEqual([false, false, false, false, false]);
		expect(pressed([710, 50])).toEqual([true, true]);
	});

	it("is held where what it is on has just moved, and so are those that follow it at once", () => {
		vi.advanceTimersByTime(1000);
		presses.moved();
		expect(presses.answers(false)).toEqual({ why: "moved", inARow: 1 });
		expect(pressed([650, 650, 710])).toEqual([false, false, true]);
	});

	it("goes where what moved was pressed, and sent nothing", () => {
		vi.advanceTimersByTime(1000);
		presses.moved();
		expect(pressed([10])).toEqual([true]);
	});

	it("says how many in a row have been held, however often something new comes", () => {
		const held = [2, 3, 4].map((version) => {
			vi.advanceTimersByTime(1000);
			presses.shows(`plan, version ${version}`, `as version ${version} came`);

			return presses.answers(false);
		});

		expect(held).toEqual([1, 2, 3].map((inARow) => ({ why: "new", inARow })));
		vi.advanceTimersByTime(710);
		expect(presses.answers(false)).toBeNull();
	});
});
