import { describe, expect, it } from "vitest";
import { matches, PAGE, pageOf } from "../src/groups/paging.ts";

const items = (count: number): ReadonlyArray<number> => Array.from({ length: count }, (_, i) => i);

describe("pageOf", () => {
	it("shows a page at a time: twenty", () => {
		expect(PAGE).toBe(20);
	});

	it("takes the first `shown` and says how many are left", () => {
		const { rows, more } = pageOf(items(45), 20);
		expect(rows).toEqual(items(20));
		expect(more).toBe(25);
	});

	it("shows everything, and no more, where it all fits", () => {
		expect(pageOf(items(7), 20)).toEqual({ rows: items(7), more: 0 });
		expect(pageOf(items(20), 20)).toEqual({ rows: items(20), more: 0 });
		expect(pageOf([], 20)).toEqual({ rows: [], more: 0 });
	});

	it("shows further pages as `shown` grows, never past the end", () => {
		expect(pageOf(items(45), 40)).toMatchObject({ more: 5 });
		expect(pageOf(items(45), 60)).toEqual({ rows: items(45), more: 0 });
	});
});

describe("matches", () => {
	it("is case-insensitive, on substrings", () => {
		expect(matches("ESIG", "Design")).toBe(true);
		expect(matches("design", "DESIGN")).toBe(true);
		expect(matches("sign ", "Design team")).toBe(true);
		expect(matches("xyz", "Design")).toBe(false);
	});

	it("matches any of the fields, skipping those it hasn't", () => {
		expect(matches("ada", undefined, "Ada Lovelace")).toBe(true);
		expect(matches("lovelace@", "Ada", "ada.LOVELACE@example.com")).toBe(true);
		expect(matches("ada", undefined, "Tom")).toBe(false);
	});

	it("matches everything for no words", () => {
		expect(matches("", "Design")).toBe(true);
		expect(matches("   ", "Design")).toBe(true);
		expect(matches("", undefined)).toBe(true);
	});
});
