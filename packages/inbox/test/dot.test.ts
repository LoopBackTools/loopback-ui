import { expect, it, vi } from "vitest";
import { answerDot, type DotAnswer } from "../src/review/dot.ts";

// Graphviz that can't be loaded where the worker runs: its chunk failed, or a page's policy forbids
// compiling its WebAssembly.
vi.mock("@viz-js/viz", () => ({
	instance: () => Promise.reject(new Error("WebAssembly.instantiate(): Refused to compile")),
}));

it("answers that it can't lay a source out when Graphviz won't load, so the page stops the worker", async () => {
	const answers: DotAnswer[] = [];
	await answerDot({ source: "digraph { A -> B }" }, (answer) => answers.push(answer)).catch(
		() => undefined,
	);
	expect(answers).toEqual([{ type: "refused" }]);
});
