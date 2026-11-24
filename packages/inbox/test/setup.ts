import "@testing-library/jest-dom/vitest";
import { answerDot } from "../src/review/dot.ts";
import type { DotAsked } from "../src/review/dot.ts";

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
