import { answerDot } from "./dot.ts";
import type { DotAnswer, DotAsked } from "./dot.ts";

/**
 * The worker's own scope, as far as answering the page goes: `self`, as a dedicated worker has it.
 * The inbox is typed for the page, whose `self` is a window, so this module declares the worker's.
 */
declare const self: {
	addEventListener: (type: "message", listener: (event: MessageEvent<DotAsked>) => void) => void;
	postMessage: (message: DotAnswer, transfer: Array<Transferable>) => void;
};

// Lays out each dot source the page sends, away from the page's thread (`answerDot`).
self.addEventListener("message", ({ data }) => {
	void answerDot(data, (message) => self.postMessage(message, []));
});
