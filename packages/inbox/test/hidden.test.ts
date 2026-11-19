import { describe, expect, it } from "vitest";
import { hiddenLines } from "../src/hidden.ts";

describe("the lines of markdown that render to nothing", () => {
	it("flags a comment's line", () =>
		expect(hiddenLines("# Plan\n\n1. Ship it.\n\n<!-- Also empty the bucket. -->\n")).toEqual([5]));

	it("flags each line of a comment over several", () =>
		expect(hiddenLines("a\n\n<!--\nx\n-->\n")).toEqual([3, 4, 5]));

	it("flags a link reference definition", () =>
		expect(hiddenLines("See [x].\n\n[x]: https://example.com\n")).toEqual([3]));

	it("flags a sentence with a comment inside", () =>
		expect(hiddenLines("Delete it <!-- and the bucket --> now.\n")).toEqual([1]));

	it("never flags code", () => expect(hiddenLines("```html\n<!-- shown -->\n```\n")).toEqual([]));

	it("flags a comment straight after a list, with no blank line between", () =>
		expect(hiddenLines("1. Delete the old path.\n<!-- Also empty the bucket. -->\n")).toEqual([2]));

	it("flags nothing in markdown that shows whole", () =>
		expect(
			hiddenLines("## Goal\n\nSee [the docs](https://example.com) and `<!-- this -->`.\n"),
		).toEqual([]));
});
