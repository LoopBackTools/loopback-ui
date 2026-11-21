import { describe, expect, it } from "vitest";
import { diffFiles, parseDiff, splitPath } from "../src/diff.ts";

const TWO_FILES = `diff --git a/src/retry.ts b/src/retry.ts
index 3b18e51..a9f2c07 100644
--- a/src/retry.ts
+++ b/src/retry.ts
@@ -14,4 +14,5 @@ export default {
 		const event = await verify(request);
-		await apply(event);
+		const failed = await apply(event).then(() => false, () => true);
+		if (failed) await retry(event);
 		return new Response(null);
diff --git a/src/consumer.ts b/src/consumer.ts
new file mode 100644
--- /dev/null
+++ b/src/consumer.ts
@@ -0,0 +1,2 @@
+import { apply } from "./apply.ts";
+export default {};
`;

describe("a diff's files, read once", () => {
	it("reads a diff's text once, however often its files are asked for", () => {
		const first = diffFiles(TWO_FILES);
		expect(first).toEqual(parseDiff(TWO_FILES));
		expect(diffFiles(TWO_FILES)).toBe(first);
		// The same text, read from another string, as a refetched ask carries it.
		expect(diffFiles(TWO_FILES.split("\n").join("\n"))).toBe(first);
	});

	it("reads it again for another filename, which may name its one file", () => {
		const one = "@@ -1 +1 @@\n-a\n+b\n";
		expect(diffFiles(one, "x.ts")[0]?.path).toBe("x.ts");
		expect(diffFiles(one, "y.ts")[0]?.path).toBe("y.ts");
	});
});

describe("reading a diff", () => {
	it("reads each file of a git diff: its path, its hunks, and every line numbered on its sides", () => {
		const [retry, consumer, ...rest] = parseDiff(TWO_FILES);
		expect(rest).toEqual([]);
		expect(retry).toMatchObject({ path: "src/retry.ts", added: 2, removed: 1 });
		expect(retry).not.toHaveProperty("change");
		expect(retry?.hunks[0]).toMatchObject({ range: "@@ -14,4 +14,5 @@" });
		expect(retry?.hunks[0]).not.toHaveProperty("section");
		expect(retry?.hunks[0]?.lines.map(({ kind, old, new: next }) => [kind, old, next])).toEqual([
			["context", 14, 14],
			["removed", 15, undefined],
			["added", undefined, 15],
			["added", undefined, 16],
			["context", 16, 17],
		]);
		expect(consumer).toMatchObject({
			path: "src/consumer.ts",
			added: 2,
			removed: 0,
		});
	});

	it("ends a hunk where its range says: a removed line starting -- is a line, the next header a file", () => {
		const sql = `--- a/schema.sql
+++ b/schema.sql
@@ -1,2 +1,2 @@
--- the old table
+++ the new table
-keep
+kept
--- a/seed.sql
+++ b/seed.sql
@@ -1 +1 @@
-insert 1;
+insert 2;
`;

		const [file, seed, ...rest] = parseDiff(sql);
		expect(rest).toEqual([]);
		expect(file?.path).toBe("schema.sql");
		expect(seed).toMatchObject({ path: "seed.sql", added: 1, removed: 1 });
		expect(file?.hunks[0]?.lines.map(({ kind, text }) => [kind, text])).toEqual([
			["removed", "-- the old table"],
			["added", "++ the new table"],
			["removed", "keep"],
			["added", "kept"],
		]);
	});

	it("reads a deletion and a rename", () => {
		const diff = `diff --git a/old.ts b/old.ts
deleted file mode 100644
--- a/old.ts
+++ /dev/null
@@ -1 +0,0 @@
-export {};
diff --git a/a.ts b/b.ts
similarity index 90%
rename from a.ts
rename to b.ts
--- a/a.ts
+++ b/b.ts
@@ -1 +1 @@
-export const a = 1;
+export const b = 1;
`;

		const [deleted, renamed] = parseDiff(diff);
		expect(deleted).toMatchObject({ path: "old.ts", removed: 1 });
		expect(renamed).toMatchObject({ path: "b.ts", from: "a.ts" });
	});

	it("keeps numbering a hunk whose range says too few lines, as an agent's own can", () => {
		const [file, ...rest] = parseDiff("@@ -1,1 +1,1 @@\n a\n-b\n+c\n--- d\n+e\n");
		expect(rest).toEqual([]);
		expect(file?.hunks).toHaveLength(1);
		expect(file?.hunks[0]?.lines.map(({ kind, old, new: next }) => [kind, old, next])).toEqual([
			["context", 1, 1],
			["removed", 2, undefined],
			["added", undefined, 2],
			["removed", 3, undefined],
			["added", undefined, 3],
		]);
	});

	it("reads changes an agent wrote by hand, without ranges, under the block's filename", () => {
		const [file] = parseDiff(" keep\n-drop\n+add\n", "notes.md");
		expect(file?.path).toBe("notes.md");
		expect(file?.hunks[0]?.range).toBe("");
		expect(file?.hunks[0]?.lines).toEqual([
			{ kind: "context", text: "keep" },
			{ kind: "removed", text: "drop" },
			{ kind: "added", text: "add" },
		]);
	});

	it("skips git's note that a file has no newline at its end", () => {
		const [file] = parseDiff("@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n");
		expect(file?.hunks[0]?.lines.map((line) => line.text)).toEqual(["a", "b"]);
	});

	it("reads nothing from text that holds no changes, so it can be shown as it came", () => {
		expect(parseDiff("This is not a diff.")).toEqual([]);
		expect(parseDiff("")).toEqual([]);
	});
});

describe("laying a diff out", () => {
	it("sets a file's name apart from its folder", () => {
		expect(splitPath("src/webhooks/retry.ts")).toEqual({
			folder: "src/webhooks/",
			name: "retry.ts",
		});
		expect(splitPath("README.md")).toEqual({ folder: "", name: "README.md" });
	});
});
