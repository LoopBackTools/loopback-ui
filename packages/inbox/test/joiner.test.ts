import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { JOINS_BACK, JOINS_ON, VIRAMA } from "../src/joiner.ts";
import { holdsUnseen, markedText, seenText } from "../src/unseen.tsx";

const ZWNJ = "\u200C";

/** A sentence of each script that spells with the non-joiner, as people write it. */
const SPELLED = [
	["Persian", `\u0645\u06CC${ZWNJ}\u062E\u0648\u0627\u0647\u0645`],
	["Persian with a mark on the letter before", `\u0645\u06CC\u0651${ZWNJ}\u062E`],
	["Urdu", `\u0628\u06C1${ZWNJ}\u062A\u0631`],
	["Hindi", `\u0915\u094D${ZWNJ}\u0937`],
	["Bengali", `\u0995\u09CD${ZWNJ}\u09B7`],
	["two in one word", `\u0646\u0645\u06CC${ZWNJ}\u062A\u0648\u0627\u0646\u06CC${ZWNJ}\u0645`],
] as const;

describe("the non-joiner in what people read", () => {
	it("has the sets of tr46, which are Unicode's own", () => {
		const theirs: unknown = createRequire(import.meta.url)("tr46/lib/regexes.js");

		expect(theirs).toMatchObject({
			combiningClassVirama: new RegExp(VIRAMA, "u"),
			validZWNJ: new RegExp(`${JOINS_ON}\\u200C${JOINS_BACK}`, "u"),
		});
	});

	it.each(SPELLED)("stays where the spelling has it, unmarked and copied: %s", (_, text) => {
		expect(holdsUnseen([text])).toBe(false);
		expect(markedText(text)).toBe(text);
		expect(seenText(text)).toBe(text);
	});

	it.each([
		["in a Latin word", `de${ZWNJ}ploy`],
		["in a command", `rm${ZWNJ} -rf`],
		["at a word's end", `\u0645\u06CC${ZWNJ}`],
		["at a word's beginning", `${ZWNJ}\u0645\u06CC`],
		["before a space", `\u0645\u06CC${ZWNJ} \u062E`],
		["after a letter that never joins on", `\u062F${ZWNJ}\u062E`],
		["alone", ZWNJ],
	])("is marked and left out %s", (_, text) => {
		expect(holdsUnseen([text])).toBe(true);
		expect(markedText(text)).toBe(text.replace(ZWNJ, "U+200C"));
		expect(seenText(text)).toBe(text.replace(ZWNJ, ""));
	});

	it("is marked where two stand together, as only one can be spelled", () => {
		expect(seenText(`\u0645\u06CC${ZWNJ}${ZWNJ}\u062E`)).toBe("\u0645\u06CC\u062E");
	});

	it("keeps nothing else hidden between two such letters", () => {
		expect(seenText("\u0645\u06CC\u200B\u202E\u062E")).toBe("\u0645\u06CC\u062E");
	});
});
