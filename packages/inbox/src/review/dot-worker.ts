import { answerDot } from "./dot.ts";
import type { DotAnswer, DotAsked } from "./dot.ts";

/** The worker's own scope, as far as answering the page goes. */
// oxlint-disable-next-line anti-slop/no-chained-type-assertions, quality/no-chained-type-assertions -- the inbox is typed for the page, which has no type for a worker's own scope
const scope = globalThis as unknown as {
	addEventListener: (type: "message", listener: (event: MessageEvent<DotAsked>) => void) => void;
	postMessage: (message: DotAnswer, transfer: Array<Transferable>) => void;
};

// Lays out each dot source the page sends, away from the page's thread (`answerDot`).
scope.addEventListener("message", ({ data }) => {
	void answerDot(data, (message) => scope.postMessage(message, []));
});
