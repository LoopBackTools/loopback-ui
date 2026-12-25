import { describe, expect, it } from "vitest";
import { tasksIn } from "../src/diagram/gantt/keys.ts";
import type { GanttModel } from "../src/diagram/model.ts";

/** A chart of one section, its tasks numbered as Mermaid does, or each with the id given (`id: name`). */
const chart = (...names: ReadonlyArray<string>): GanttModel => {
	let numbered = 0;

	return {
		family: "gantt",
		dateFormat: "YYYY-MM-DD",
		excludes: [],
		sections: [
			{
				name: "Server",
				tasks: names.map((each) => {
					const [name = "", id] = each.split(": ").toReversed();
					numbered += id === undefined ? 1 : 0;

					return {
						id: id ?? `task${numbered}`,
						name,
						start: "2026-12-01",
						end: "2026-12-02",
						tags: [],
					};
				}),
			},
		],
	};
};

const ABC = ["Contract", "Text", "Release"];

describe("which task of a chart is which on the chart as it is now", () => {
	it.each([
		["one before it deleted", ABC, ["Text", "Release"], "task2", "task1"],
		["itself renamed", ABC, ["Contract", "Words", "Release"], "task2", "task2"],
		["one before it moved below it", ABC, ["Text", "Contract", "Release"], "task2", "task1"],
		["its own row moved up", ABC, ["Contract", "Release", "Text"], "task3", "task2"],
		["one before it deleted, one added", ABC, ["Text", "Release", "Docs"], "task2", "task1"],
		[
			"the first of two of its name deleted",
			["Test", "Test", "Release"],
			["Test", "Release"],
			"task1",
			undefined,
		],
		["itself deleted", ABC, ["Contract", "Release"], "task2", undefined],
		[
			"itself deleted, one added at the end",
			ABC,
			["Contract", "Release", "Docs"],
			"task2",
			undefined,
		],
		[
			"a copy of it made, which has an id",
			ABC,
			["Contract", "Text", "t4: Text", "Release"],
			"task2",
			"task2",
		],
		[
			"an id of its own, and its name another's",
			["a: Text", "b: Words"],
			["b: Text", "a: Words"],
			"a",
			"a",
		],
		[
			"an id of its own, and its name that of one without",
			["first: Text", "Text"],
			["first: Text", "Text"],
			"first",
			"first",
		],
		[
			"no id, and its name that of one with an id",
			["first: Text", "Text"],
			["first: Text", "Text"],
			"task1",
			"task1",
		],
		["an id of its own that has gone", ["a: Text", "b: Words"], ["b: Text"], "a", undefined],
	])("%s", (_name, was, now, id, wanted) => {
		expect(tasksIn(chart(...was), chart(...now)).get(id)?.id).toBe(wanted);
	});
});
