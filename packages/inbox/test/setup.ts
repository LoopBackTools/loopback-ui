import "@testing-library/jest-dom/vitest";
import { beforeEach, vi } from "vitest";
import type { Sight, ToCome } from "../src/sight.ts";

// Every test file's clock starts at noon, and runs on in real time from there. Fixtures stamp their
// times as their module loads ("a minute ago"), and the inbox says a time of today as "at 14:05" and
// one of an earlier day as "yesterday": a run that crossed midnight drew a fixture from just before it
// as yesterday's. Only `Date` is faked, so timers are as they were. A test that fakes timers of its
// own replaces this clock, and its `vi.useRealTimers()` would leave the real one for the tests after
// it, so each test starts on this clock again, where it has run on to.
const NOON = new Date(2026, 10, 26, 12, 0, 0).getTime();
const began = performance.now();

const pinClock = () => {
	vi.useFakeTimers({
		toFake: ["Date"],
		now: NOON + (performance.now() - began),
		shouldAdvanceTime: true,
	});
};

pinClock();

beforeEach(pinClock);

// Nor has jsdom a screen, so nothing of an ask is ever on it, and no yes would go: here all of it has
// been seen from the first. The rule itself is tested in sight.test.tsx and sight-box.test.ts, which
// take the real one back and lay an ask out by hand.
// oxlint-disable-next-line anti-slop/no-module-mocking -- a seam in the inbox to hand it another rule would be a way around the rule
vi.mock("../src/sight.ts", async (original) => {
	const { createContext } = await import("react");
	const real = await original<{ readonly NOTHING_TO_COME: ToCome }>();

	const seen: Sight = {
		ask: () => "yes",
		next: () => "held",
		back: () => true,
		onStage: () => {},
		undrawn: () => {},
		onSaid: () => {},
		isMoved: () => null,
		waits: () => null,
		outOfSight: () => false,
		toCome: () => real.NOTHING_TO_COME,
		follow: () => () => {},
		forget: () => {},
		onLaidOut: () => {},
	};

	return {
		...real,
		SightContext: createContext(seen),
		useSight: () => seen,
		// It reads the module's own context, not the one above, and would say after a second that a yes waits.
		useWaits: () => null,
	};
});

// jsdom lays nothing out, so nothing is at a point of it. A test that drives a real browser runs in
// Node, with no document of its own.
if ("document" in globalThis && !("elementFromPoint" in document)) {
	Object.assign(document, { elementFromPoint: () => null });
}

// Kumo's tabs measure where their indicator goes; jsdom has no layout to observe.
globalThis.ResizeObserver ??= class {
	observe() {}
	unobserve() {}
	disconnect() {}
};

// Nor has it the matrix React Flow reads its viewport's zoom from, stubbed as React Flow's own guide
// to testing under jsdom does: the scale of a `scale(n)` transform, else 1.
if (!("DOMMatrixReadOnly" in globalThis)) {
	Object.defineProperty(globalThis, "DOMMatrixReadOnly", {
		value: class {
			readonly m22: number;

			constructor(transform?: string) {
				const scale = /scale\(([\d.]+)\)/.exec(transform ?? "")?.[1];
				this.m22 = scale === undefined ? 1 : Number(scale);
			}
		},
	});
}

// Nor has it pointer capture, which an edge being dragged to resize a column takes (`ResizeHandle`).
// A test that drives a real browser runs in Node, with no elements of its own.
if ("Element" in globalThis && !("setPointerCapture" in Element.prototype)) {
	Object.defineProperty(Element.prototype, "setPointerCapture", { value: () => {} });
	Object.defineProperty(Element.prototype, "releasePointerCapture", { value: () => {} });
}

// Nor can it scroll, which Kumo's tabs do to bring the picked one into view.
if ("Element" in globalThis && !("scrollIntoView" in Element.prototype)) {
	Object.defineProperty(Element.prototype, "scrollIntoView", {
		configurable: true,
		value: () => {},
		writable: true,
	});
}
