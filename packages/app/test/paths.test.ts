import { describe, expect, it } from "vitest";
import { safeNext } from "../src/paths.ts";

describe("safeNext", () => {
	it.each([
		["a tab the URL parser strips", "/\t/evil.example"],
		["a newline the URL parser strips", "/\n/evil.example"],
		["a carriage return the URL parser strips", "/\r/evil.example"],
		["a tab then a backslash", "/\t\\evil.example"],
		["a NUL", "/\0/evil.example"],
		["a DEL", "/\u007f/evil.example"],
		["a control character mid-path", "/inbox\t/x"],
		["a protocol-relative URL", "//evil.example/x"],
		["a backslash", String.raw`/\evil.example/x`],
		["a backslash mid-path", String.raw`/a\b`],
		["an absolute URL", "https://evil.example/x"],
		["no value", null],
		["an empty value", ""],
	])("sends %s to the inbox", (_, next) => {
		expect(safeNext(next)).toBe("/");
	});

	it.each(["/.//evil.example/x", "/%2e%2e//evil.example/x"])(
		"returns %s as given, never re-parsed into a protocol-relative path",
		(next) => {
			const kept = safeNext(next);

			expect(kept).toBe(next);
			expect(kept.startsWith("//")).toBe(false);
			expect(new URL(kept, "https://app.test").origin).toBe("https://app.test");
		},
	);

	it("keeps a path, its query and its hash", () => {
		expect(safeNext("/w/acme/asks/acme-1?owner=ada#top")).toBe("/w/acme/asks/acme-1?owner=ada#top");
		expect(safeNext("/")).toBe("/");
	});
});
