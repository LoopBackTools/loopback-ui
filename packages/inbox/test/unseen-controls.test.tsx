import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { hiddenLines } from "../src/hidden.ts";
import { Characters, codePoint, holdsUnseen, markedText } from "../src/unseen.tsx";

afterEach(cleanup);

/**
 * The control characters the Mac and iPhone apps mark, each range by its ends and a character in
 * its middle: none draws, and a command can hold a backspace or an escape that the person asked to
 * allow it never sees.
 */
const RANGES: ReadonlyArray<readonly [number, number]> = [
	[0x00_00, 0x00_08],
	[0x00_0b, 0x00_0b],
	[0x00_0e, 0x00_1f],
	[0x00_7f, 0x00_84],
	[0x00_86, 0x00_9f],
	[0xff_f9, 0xff_fc],
];

const CONTROLS = RANGES.flatMap(([first, last]) => [
	...new Set([first, Math.floor((first + last) / 2), last]),
]);

/**
 * Three the apps leave alone, which Chrome draws as nothing all the same: a form feed and a carriage
 * return in `pre` and `pre-wrap` (no width, no new line), and U+0085 as a blank gap in every style,
 * never a new line (measured in headless Chrome 158).
 */
const MEASURED = [0x00_0c, 0x00_0d, 0x00_85];

const hex = (code: number) => codePoint(String.fromCodePoint(code));

describe("the characters that draw nothing", () => {
	it.each([...CONTROLS, ...MEASURED].map(hex))("marks %s", (point) => {
		const character = String.fromCodePoint(Number.parseInt(point.slice(2), 16));

		expect(holdsUnseen([`ok${character}go`])).toBe(true);
		expect(markedText(`ok${character}go`)).toBe(`ok${point}go`);
	});

	it.each([0x00_09, 0x00_0a].map(hex))("leaves %s alone", (point) => {
		const character = String.fromCodePoint(Number.parseInt(point.slice(2), 16));

		expect(holdsUnseen([`ok${character}go`])).toBe(false);
		expect(markedText(`ok${character}go`)).toBe(`ok${character}go`);
	});

	it("leaves a carriage return alone where it ends a line, before a new line or the text's end", () => {
		expect(holdsUnseen(["one\r\ntwo\r"])).toBe(false);
		expect(markedText("one\r\ntwo\r")).toBe("one\r\ntwo\r");
	});

	it("writes an escape as its code point", () =>
		expect(markedText("echo \u001B[2Jdone")).toBe("echo U+001B[2Jdone"));

	it("draws a backspace as a mark named for it, and a line's ending as itself", () => {
		const { container } = render(<Characters words={"rm -rf build\u0008\r\nls\rcd"} />);

		expect(screen.getByRole("img", { name: "hidden character U+0008" })).toHaveTextContent(
			"U+0008",
		);
		expect(screen.getByRole("img", { name: "hidden character U+000D" })).toHaveTextContent(
			"U+000D",
		);
		expect(screen.getAllByRole("img")).toHaveLength(2);
		expect(container).toHaveTextContent("rm -rf buildU+0008 lsU+000Dcd", {
			normalizeWhitespace: true,
		});
	});

	it("flags a plan's line holding a backspace", () =>
		expect(hiddenLines("# Plan\n\nRun the tests.\nDelete the\u0008 bucket.\n")).toEqual([4]));

	it("flags none of a plan's lines for ending in a carriage return and a new line", () =>
		expect(hiddenLines("# Plan\r\n\r\nRun the tests.\r\nShip it.\r\n")).toEqual([]));

	it("flags a plan's line holding a carriage return written as a reference inside it", () =>
		expect(hiddenLines("# Plan\n\nRun&#13;rm -rf build.\n")).toEqual([3]));
});
