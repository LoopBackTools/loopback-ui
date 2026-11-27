import "@testing-library/jest-dom/vitest";
import { beforeEach, vi } from "vitest";
import { answerDot } from "../src/review/dot.ts";
import type { DotAsked } from "../src/review/dot.ts";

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

// Kumo's tabs measure where their indicator goes; jsdom has no layout to observe.
globalThis.ResizeObserver ??= class {
	observe() {}
	unobserve() {}
	disconnect() {}
};

// Nor has it pointer capture, which an edge being dragged to resize a column takes (`ResizeHandle`).
if (!("setPointerCapture" in Element.prototype)) {
	Object.defineProperty(Element.prototype, "setPointerCapture", { value: () => {} });
	Object.defineProperty(Element.prototype, "releasePointerCapture", { value: () => {} });
}

// Nor can it scroll, which Kumo's tabs do to bring the picked one into view.
if (!("scrollIntoView" in Element.prototype)) {
	Object.defineProperty(Element.prototype, "scrollIntoView", { value: () => {} });
}

// Nor has it workers. The one the inbox starts lays a dot diagram out (`review/dot-worker.ts`): here
// it runs in the page, answering as that worker answers (`answerDot`), so a test draws what the page
// would, through the same messages, deadline included.
class InPageWorker extends EventTarget implements Worker {
	onerror = null;
	onmessage = null;
	onmessageerror = null;
	#stopped = false;
	constructor(url: string | URL) {
		super();

		if (!String(url).includes("dot-worker")) {
			throw new Error(`No worker is made from ${String(url)}.`);
		}
	}
	postMessage(asked: DotAsked) {
		void answerDot(asked, (data) => {
			if (!this.#stopped) {
				this.dispatchEvent(new MessageEvent("message", { data }));
			}
		});
	}
	terminate() {
		this.#stopped = true;
	}
}

globalThis.Worker ??= InPageWorker;
