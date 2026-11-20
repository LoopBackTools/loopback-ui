import { describe, expect, it } from "vitest";
import { parseDiff } from "../src/diff.ts";
import { replaceDiff } from "../src/review/lines.ts";

describe("an edit as a diff", () => {
	it("marks only the lines an edit changes", () =>
		expect(replaceDiff("a\nb\nc", "a\nB1\nB2\nc", "src/x.ts")).toBe(
			"--- a/src/x.ts\n+++ b/src/x.ts\n@@ -1,3 +1,4 @@\n a\n-b\n+B1\n+B2\n c\n",
		));

	it("writes a whole new block as added", () =>
		expect(replaceDiff("", "x\ny", "f")).toContain("@@ -0,0 +1,2 @@\n+x\n+y\n"));

	it("writes a whole removed block as removed", () =>
		expect(replaceDiff("x\ny", "", "f")).toContain("@@ -1,2 +0,0 @@\n-x\n-y\n"));

	it("keeps a line common to both sides in the middle as context, between what changed around it", () =>
		expect(replaceDiff("a\nb\nkeep\nc\nd", "a\nB\nkeep\nC\nd", "f")).toBe(
			"--- a/f\n+++ b/f\n@@ -1,5 +1,5 @@\n a\n-b\n+B\n keep\n-c\n+C\n d\n",
		));

	it("reads a line ending in CRLF as the same line ending in LF", () =>
		expect(replaceDiff("a\r\nb\r\n", "a\nb\nc\n", "f")).toBe(
			"--- a/f\n+++ b/f\n@@ -1,2 +1,3 @@\n a\n b\n+c\n",
		));

	it("reads back as the edit it is, a line starting with a sign included", () => {
		const [file] = parseDiff(replaceDiff("-- a\n++ b\nsame", "-- a\n++ c\nsame", "f"));
		expect(file?.hunks[0]?.lines.map((line) => [line.kind, line.text])).toEqual([
			["context", "-- a"],
			["removed", "++ b"],
			["added", "++ c"],
			["context", "same"],
		]);
	});

	it("diffs an edit too large to compare line by line as every old line removed, then every new one added", () => {
		const before = Array.from({ length: 3000 }, (_, at) => `old ${at}`).join("\n");
		const after = Array.from({ length: 3000 }, (_, at) =>
			at === 1500 ? "old 1500" : `new ${at}`,
		).join("\n");
		const diff = replaceDiff(before, after, "f");
		const [file] = parseDiff(diff);
		expect(file?.removed).toBe(3000);
		expect(file?.added).toBe(3000);
		expect(diff).toContain("@@ -1,3000 +1,3000 @@\n");
	});
});
