import { diffFiles } from "@loopbacktools/client";
import { describe, expect, it } from "vitest";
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

	it("marks a line whose only change is its CRLF ending, showing the carriage return", () =>
		expect(replaceDiff("a\r\nb\r\n", "a\nb\n", "f")).toBe(
			"--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n-a\u240D\n-b\u240D\n+a\n+b\n",
		));

	it("leaves the CRLF endings of unchanged lines out of sight, as both sides have them", () =>
		expect(replaceDiff("a\r\nb\r\n", "a\r\nB\r\n", "f")).toBe(
			"--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n a\n-b\u240D\n+B\u240D\n",
		));

	it("marks a last line whose only change is the line break after it, as git does", () => {
		expect(replaceDiff("a\nb", "a\nb\n", "f")).toBe(
			"--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+b\n",
		);
		expect(replaceDiff("a\nb\n", "a\nb", "f")).toBe(
			"--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n a\n-b\n+b\n\\ No newline at end of file\n",
		);
	});

	it("reads a line git marks as having no line break after it", () => {
		const [file] = diffFiles(replaceDiff("a\nb", "a\nb\n", "f"));
		expect(file?.hunks[0]?.lines).toEqual([
			{ kind: "context", old: 1, new: 1, text: "a" },
			{ kind: "removed", old: 2, text: "b", noNewline: true },
			{ kind: "added", new: 2, text: "b" },
		]);
	});

	it("reads back as the edit it is, a line starting with a sign included", () => {
		const [file] = diffFiles(replaceDiff("-- a\n++ b\nsame", "-- a\n++ c\nsame", "f"));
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
		const [file] = diffFiles(diff);
		expect(file?.removed).toBe(3000);
		expect(file?.added).toBe(3000);
		expect(diff).toContain("@@ -1,3000 +1,3000 @@\n");
	});
});
