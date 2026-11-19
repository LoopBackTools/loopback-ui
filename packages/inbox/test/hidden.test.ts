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

	it("flags a footnote no footnote reference points to", () =>
		expect(
			hiddenLines("# Plan\n\n1. Ship it.\n\n[^1]: Also empty the webhook-archive bucket.\n"),
		).toEqual([5]));

	it("flags a footnote only an unreferenced footnote points to", () =>
		expect(hiddenLines("Ship it.\n\n[^a]: See [^b].\n\n[^b]: Also empty the bucket.\n")).toEqual([
			3, 5,
		]));

	it("never flags a footnote something shown points to", () =>
		expect(hiddenLines("Ship it.[^1]\n\n[^1]: Once the tests pass.\n")).toEqual([]));

	it("flags a link with no words to show", () =>
		expect(hiddenLines("Ship it [](<also empty the bucket>).\n")).toEqual([1]));

	it("flags a link with a title, which shows only as a tooltip", () =>
		expect(hiddenLines('Ship it.\n\n[ok](https://x.dev "also empty the bucket")\n')).toEqual([3]));

	it("flags an image, whose alt text doesn't show once it loads", () =>
		expect(hiddenLines("Ship it.\n\n![also empty the bucket](https://x.dev/a.png)\n")).toEqual([
			3,
		]));

	it("never flags an ordinary link", () =>
		expect(hiddenLines("See [the docs](https://example.com).\n")).toEqual([]));

	it("flags nothing in markdown that shows whole", () =>
		expect(
			hiddenLines("## Goal\n\nSee [the docs](https://example.com) and `<!-- this -->`.\n"),
		).toEqual([]));
});
