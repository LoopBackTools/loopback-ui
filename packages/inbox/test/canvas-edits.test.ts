import { describe, expect, it } from "vitest";
import { boxFields, boxSteps, newBox } from "../src/diagram/canvas/edits.ts";
import type { Now } from "../src/diagram/canvas/edits.ts";
import { OFFERED, outlineOf } from "../src/diagram/canvas/outlines.ts";
import { read } from "../src/diagram/mermaid.ts";
import type { CanvasModel } from "../src/diagram/model.ts";
import { statementMap } from "../src/diagram/statements.ts";

const canvasOf = async (source: string): Promise<CanvasModel> => {
	const answer = await read(source);

	if (!answer.ok || answer.value.family !== "canvas") {
		throw new Error(`Not a canvas diagram:\n${source}`);
	}

	return answer.value;
};

const FLOW =
	"flowchart LR\n  a[Plan]\n  b{Ship?}\n  c@{ shape: datastore, label: Keep }\n  a --> b\n";

/** The first box of `model` named `id`. */
const boxIn = (model: CanvasModel, id: string) => {
	const found = model.boxes.find((each) => each.id === id);

	if (found === undefined) {
		throw new Error(`No box ${id}`);
	}

	return found;
};

describe("the box editor's outline", () => {
	it("offers a flowchart box the outlines the canvas offers, its own chosen", async () => {
		const model = await canvasOf(FLOW);

		const field = boxFields(model.type, boxIn(model, "b"), false).find(
			(each) => each.key === "outline",
		);

		expect(field?.value).toBe("diam");
		expect(field?.choices?.map((each) => each.id)).toEqual(OFFERED.map((each) => each.id));
	});

	it("keeps an outline it doesn't offer among the choices, so saving never changes it unasked", async () => {
		const model = await canvasOf(FLOW);

		const field = boxFields(model.type, boxIn(model, "c"), false).find(
			(each) => each.key === "outline",
		);

		expect(field?.value).toBe("datastore");
		expect(field?.choices?.map((each) => each.id)).toContain("datastore");
	});

	it("offers no outline for a box of another type, nor in a new box's editor", async () => {
		const model = await canvasOf("classDiagram\n  class Retrier\n");
		const flow = await canvasOf(FLOW);

		expect(boxFields(model.type, boxIn(model, "Retrier"), false).map((each) => each.key)).toEqual([
			"name",
			"lines",
		]);
		expect(
			boxFields(flow.type, { name: "New box", lines: [] }, true).map((each) => each.key),
		).toEqual(["name", "second"]);
	});

	it("saves a changed outline as a reshape of the box, by the outline's short name", async () => {
		const model = await canvasOf(FLOW);

		const now: Now = { source: FLOW, model, map: await statementMap(FLOW, model.type) };
		const steps = boxSteps("a", boxIn(model, "a"), { name: "Plan", second: "", outline: "hex" });

		expect(steps.map((step) => step(now))).toEqual([
			{ kind: "reshape-box", model, id: "a", outline: "hex" },
		]);
		expect(boxSteps("a", boxIn(model, "a"), { name: "Plan", second: "", outline: "rect" })).toEqual(
			[],
		);
	});
});

describe("a new box's outline", () => {
	it("is the one the Add tool chose: a bracket form's word where it has one, else its short name", async () => {
		const model = await canvasOf(FLOW);

		expect(newBox(model, { name: "Ask" }, undefined, outlineOf("hex")).shape).toBe("hexagon");
		expect(newBox(model, { name: "Ask" }, undefined, outlineOf("cloud")).shape).toBe("cloud");
		expect(newBox(model, { name: "Ask" }, undefined).shape).toBe("squareRect");
	});

	it("stays the type's own plain box outside a flowchart, whatever was chosen", async () => {
		const model = await canvasOf("classDiagram\n  class Retrier\n");

		expect(newBox(model, { name: "Ask" }, undefined, outlineOf("hex")).shape).toBe("classBox");
	});
});
