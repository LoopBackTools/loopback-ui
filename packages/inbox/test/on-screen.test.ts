import { describe, expect, it } from "vitest";
import { isShowing, look, unseenOf } from "../src/on-screen.ts";
import type { Looked, Measured } from "../src/on-screen.ts";

/** A part 100 high, of which `from` to `to` is on screen. */
const showing = (from: number, to: number, more: Partial<Measured> = {}): Measured => ({
	width: 600,
	height: 100,
	picture: false,
	visible: { from, to },
	...more,
});

const away: Measured = { width: 600, height: 100, picture: false, visible: null };

/** What is known of a part after each measure, in turn. */
const after = (...steps: ReadonlyArray<readonly [number, Measured]>): Looked => {
	let looked: Looked | undefined;

	for (const [at, measured] of steps) {
		looked = look(looked, measured, at);
	}

	if (looked === undefined) {
		throw new Error("nothing was measured");
	}

	return looked;
};

describe("what of a part has been on screen", () => {
	it("is seen once it has stood half a second, and says when that was", () => {
		expect(after([0, showing(0, 100)], [499, showing(0, 100)]).whole).toBeNull();
		expect(after([0, showing(0, 100)], [580, showing(0, 100)]).whole).toBe(500);
	});

	it("starts its half second again once it has been away", () => {
		const looked = after(
			[0, showing(0, 100)],
			[400, away],
			[450, showing(0, 100)],
			[900, showing(0, 100)],
		);

		expect(looked.whole).toBeNull();
	});

	it("is seen in strips, each in its own time", () => {
		const half = after([0, showing(0, 50)], [500, showing(0, 50)], [600, showing(50, 100)]);

		expect(unseenOf(half)).toEqual({ from: 50, to: 100 });
		expect(look(half, showing(50, 100), 1100).whole).toBe(1100);
	});

	it("isn't seen by scrolling past it", () => {
		const past = after(
			[0, showing(0, 20)],
			[200, showing(20, 40)],
			[400, showing(40, 60)],
			[600, showing(60, 80)],
			[800, showing(80, 100)],
			[1000, showing(80, 100)],
		);

		expect(unseenOf(past)).toEqual({ from: 0, to: 100 });
	});

	it("counts what stays on screen while the rest scrolls", () => {
		const looked = after([0, showing(0, 60)], [300, showing(30, 90)], [500, showing(30, 90)]);

		expect(unseenOf(looked)).toEqual({ from: 0, to: 30 });
		expect(looked.seen).toEqual([{ from: 30, to: 60 }]);
	});

	it("forgives what rounding leaves at an edge", () => {
		expect(after([0, showing(0.7, 99.2)], [500, showing(0.7, 99.2)]).whole).toBe(500);
	});

	it("stays seen at another width or text size where all of it was, and else starts again", () => {
		const whole = after([0, showing(0, 100)], [500, showing(0, 100)]);
		const some = after([0, showing(0, 50)], [500, showing(0, 50)]);
		const larger = showing(0, 10, { height: 180 });
		const narrower = showing(0, 10, { width: 300, height: 180 });

		expect(look(whole, larger, 600).whole).toBe(500);
		expect(look(whole, narrower, 600).whole).toBe(500);
		expect(unseenOf(look(some, larger, 600))).toEqual({ from: 0, to: 180 });
		expect(unseenOf(look(some, narrower, 600))).toEqual({ from: 0, to: 180 });
	});

	it("starts a picture again once it has loaded, but not at another width", () => {
		const waiting = showing(0, 20, { height: 20, picture: true });
		const looked = after([0, waiting], [500, waiting]);

		expect(looked.whole).toBe(500);
		expect(look(looked, showing(0, 80, { height: 300, picture: true }), 600).whole).toBeNull();
		expect(look(looked, showing(0, 80, { width: 300, height: 10, picture: true }), 600).whole).toBe(
			500,
		);
	});

	it("never waits for what standing there wouldn't show, wherever the dock cuts a line", () => {
		const waited: Array<number> = [];

		for (let cut = 0; cut <= 25; cut += 0.25) {
			const above = showing(0, cut, { height: 25 });
			const first = after([0, above], [500, above]);
			const left = unseenOf(first);

			for (let down = 0; left !== null && down <= 25; down += 0.25) {
				if (isShowing({ from: 0, to: down }, left, 25)) {
					const shown = showing(0, down, { height: 25 });
					const next = unseenOf(look(look(first, shown, 600), shown, 1100));
					expect(next?.from ?? 25).toBeGreaterThan(left.from);
					waited.push(cut);
				}
			}
		}

		// It does wait where the rest of the line is there.
		expect(waited.length).toBeGreaterThan(0);
	});

	it("isn't a part drawn with no height, which leaves nothing unseen of it either", () => {
		expect(look(undefined, { ...away, height: 0 }, 0).whole).toBeNull();
	});
});
