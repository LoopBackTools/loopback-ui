import { expect, it, vi } from "vitest";
import { answerDot } from "../src/review/dot.ts";
import type { DotAnswer } from "../src/review/dot.ts";

// Graphviz that can't be loaded where the worker runs: its chunk failed, or a page's policy forbids
// compiling its WebAssembly.
// oxlint-disable-next-line anti-slop/no-module-mocking -- a Graphviz that can't load, which dot.ts imports itself
vi.mock("@viz-js/viz", () => ({
	instance: () => Promise.reject(new Error("WebAssembly.instantiate(): Refused to compile")),
}));

it("answers that Graphviz didn't load, apart from a source it refuses, so the page stops the worker", async () => {
	const answers: Array<DotAnswer> = [];
	await answerDot({ source: "digraph { A -> B }" }, (answer) => answers.push(answer)).catch(
		() => undefined,
	);
	expect(answers).toEqual([{ type: "unloaded" }]);
});
