import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ApiError } from "@loopbacktools/client";
import { describe, expect, it } from "vitest";
import { reasonOf, refusalOf } from "../src/refusal.ts";

const UNREACHED = "Loopback couldn't be reached.";
const UNDONE = "The picture was not uploaded.";

const answered = (message: string, status = 500) =>
	new ApiError({ status, code: "internal", message });

describe("why a call to Loopback failed", () => {
	it.each([
		[
			"the client's error",
			new ApiError({ status: 0, code: "network", message: "Failed to fetch" }),
		],
		["a sign-in's", new ApiError({ status: 0, code: "token", message: "Load failed" })],
		["what a browser's fetch throws in a host's own call", new TypeError("Failed to fetch")],
	])("is that Loopback wasn't reached where nothing answered: %s", (_, cause) => {
		expect(reasonOf(cause)).toBe(UNREACHED);
		expect(refusalOf(cause, UNDONE)).toBe(`${UNDONE} ${UNREACHED}`);
	});

	it("is what a sign-in was refused with, though the client has no status for it", () => {
		const updating = "Loopback is being updated. Try again in a minute.";
		const cause = new ApiError({ status: 0, code: "token.refused", message: updating });
		expect(reasonOf(cause)).toBe(updating);
		expect(refusalOf(cause, UNDONE)).toBe(updating);
	});

	it.each([
		["The store didn't answer.", "The store didn't answer."],
		["Bad Gateway", "Bad Gateway."],
		["Is it you?", "Is it you?"],
	])("is what Loopback answered, ended as a sentence: %s", (message, said) => {
		expect(reasonOf(answered(message))).toBe(said);
		expect(refusalOf(answered(message, 422), UNDONE)).toBe(said);
		expect(refusalOf(new Error(message), UNDONE)).toBe(said);
	});

	it("says that there was no reason where there was none", () => {
		expect(reasonOf(answered(" "))).toBe("Loopback gave no reason.");
		expect(reasonOf("nothing to read")).toBe("Loopback gave no reason.");
		expect(refusalOf(answered(""), UNDONE)).toBe(UNDONE);
	});
});

/** Where a page would show an error's own message: read from it, or taken out of it by name. */
const SHOWS =
	/\b(?!entry\b)\w+(?:\(\))?\??\.message\b|\{[^{}]*\bmessage\b[^{}]*\}\s*=\s*\w*(?:error|cause|failure|refusal)/giu;

const shownIn = (source: string) =>
	source
		.split("\n")
		.filter((line) => !/^\s*(?:\*|\/\/|\/\*)/.test(line))
		.flatMap((line) => line.match(SHOWS) ?? []);

describe("an error's own message", () => {
	it.each([
		["onSome: (error) => error.message,", "error.message"],
		['`${inbox.refusal?.message ?? ""}`', "refusal?.message"],
		["const { message } = failure;", "{ message } = failure"],
	])("is found where a page would show it: %s", (line, found) => {
		expect(shownIn(line)).toEqual([found]);
	});

	it("is shown nowhere but through `reasonOf` and `refusalOf`", () => {
		const packages = join(import.meta.dirname, "../..");

		// What Mermaid says of a diagram's source is no answer of Loopback's, and is said as it is.
		const files = globSync(["inbox/src/**/*.{ts,tsx}", "app/src/**/*.{ts,tsx}"], {
			cwd: packages,
		}).filter((file) => !/^inbox\/src\/(?:diagram\/|refusal\.ts$)/.test(file));

		expect(files.length).toBeGreaterThan(80);

		expect(
			files.flatMap((file) =>
				shownIn(readFileSync(join(packages, file), "utf8")).map((shown) => `${file}: ${shown}`),
			),
		).toEqual([]);
	});
});
