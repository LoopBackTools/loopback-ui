import { describe, expect, it } from "vitest";
import { initials } from "../src/people.tsx";

/** The initials an avatar draws where a person has no picture. */
describe("initials", () => {
	it("takes the first letter or digit of each of the first two words", () => {
		expect(initials("Zane Brooks")).toBe("ZB");
		expect(initials("Sam")).toBe("S");
		expect(initials("Ada King Lovelace")).toBe("AK");
	});

	it("skips brackets and punctuation before a word's first letter", () => {
		expect(initials("e2 (test)")).toBe("ET");
		expect(initials("“Ada” Lovelace")).toBe("AL");
	});

	it("reads letters beyond ASCII", () => {
		expect(initials("Émile Zola")).toBe("ÉZ");
	});

	it("passes over a word with no letter or digit", () => {
		expect(initials("Zane — Brooks")).toBe("ZB");
	});

	it("gives nothing for a name with no letter or digit, so the caller draws its figure", () => {
		expect(initials("(—)")).toBe("");
		expect(initials("")).toBe("");
	});
});
