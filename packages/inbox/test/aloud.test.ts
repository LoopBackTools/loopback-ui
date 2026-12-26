import { describe, expect, it } from "vitest";
import { aloud, heard, SILENT } from "../src/diagram/aloud.ts";

describe("what a live region says", () => {
	it("changes with each thing said, the same words again too, and nothing else to see", () => {
		const once = aloud(SILENT, "Moved bar Contract");
		const twice = aloud(once, "Moved bar Contract");
		const again = aloud(twice, "Moved bar Contract");
		const said = [once, twice, again, aloud(again, "Deleted Contract")].map(heard);

		for (const [index, words] of said.entries()) {
			expect(words).not.toBe(said[index - 1]);
		}

		expect(said.map((words) => words.trim())).toEqual([
			"Moved bar Contract",
			"Moved bar Contract",
			"Moved bar Contract",
			"Deleted Contract",
		]);
	});

	it("is empty where nothing is said", () => {
		expect(heard(SILENT)).toBe("");
		expect(heard(aloud(SILENT, ""))).toBe("");
	});
});
