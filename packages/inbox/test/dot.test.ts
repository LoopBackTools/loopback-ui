import { expect, it, vi } from "vitest";
import { answerDot } from "../src/review/dot.ts";
import type { DotAnswer } from "../src/review/dot.ts";

it("answers that Graphviz didn't load, apart from a source it refuses, so the page stops the worker", async () => {
	// Graphviz that can't be loaded where the worker runs: the page's policy forbids compiling its
	// WebAssembly, as a Content-Security-Policy without `wasm-unsafe-eval` does.
	vi.spyOn(WebAssembly, "instantiate").mockRejectedValue(
		new Error("WebAssembly.instantiate(): Refused to compile"),
	);
	const answers: Array<DotAnswer> = [];
	await answerDot({ source: "digraph { A -> B }" }, (answer) => answers.push(answer)).catch(
		() => undefined,
	);
	expect(answers).toEqual([{ type: "unloaded" }]);
});
