import { describe, expect, it } from "vitest";
import { rowKeysOf, sectionIn, taskIn } from "../src/diagram/gantt/keys.ts";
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
			"untold",
		],
		["itself deleted", ABC, ["Contract", "Release"], "task2", "gone"],
		[
			"itself deleted, one added at the end",
			ABC,
			["Contract", "Release", "Docs"],
			"task2",
			"untold",
		],
		["itself renamed, one before it deleted", ABC, ["Words", "Release"], "task2", "untold"],
		["every task deleted", ABC, [], "task2", "gone"],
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
		["an id of its own that has gone", ["a: Text", "b: Words"], ["b: Text"], "a", "gone"],
	])("%s", (_name, was, now, id, wanted) => {
		const found = taskIn(chart(...was), chart(...now), id);

		expect(found.now === undefined ? found.lost : found.now.id).toBe(wanted);
	});
});

/** A chart of sections with no task in them. */
const sections = (...names: ReadonlyArray<string>): GanttModel => ({
	...chart(),
	sections: names.map((name) => ({ name, tasks: [] })),
});

describe("which section of a chart is which on the chart as it is now", () => {
	it.each([
		["one before it deleted", ABC, ["Text", "Release"], 1, { now: 0 }],
		["one before it moved below it", ABC, ["Text", "Contract", "Release"], 1, { now: 0 }],
		["itself renamed", ABC, ["Contract", "Words", "Release"], 1, { now: 1 }],
		["one before it deleted, one added", ABC, ["Text", "Release", "Docs"], 1, { now: 0 }],
		["itself deleted", ABC, ["Contract", "Release"], 1, { lost: "gone" }],
		["itself deleted, one added", ABC, ["Contract", "Release", "Docs"], 1, { lost: "untold" }],
	])("%s", (_name, was, now, section, wanted) => {
		expect(sectionIn(sections(...was), sections(...now), section)).toEqual(wanted);
	});
});

describe("the keys of a chart's rows", () => {
	it("go along with their tasks and sections, and are never used twice", () => {
		const first = rowKeysOf(undefined, chart(...ABC));
		const second = rowKeysOf(first, chart("Text", "Docs", "Contract"));
		const third = rowKeysOf(second, chart("Docs", "Release", "Contract"));

		expect(second.tasks.get("task1")).toBe(first.tasks.get("task2"));
		expect(second.tasks.get("task3")).toBe(first.tasks.get("task1"));
		expect(second.sections.get(0)).toBe(first.sections.get(0));
		expect(third.tasks.get("task1")).toBe(second.tasks.get("task2"));
		expect(third.tasks.get("task3")).toBe(first.tasks.get("task1"));

		const all = [first, second, third].flatMap(({ tasks, sections: drawn }) => [
			...tasks.values(),
			...drawn.values(),
		]);

		// Three tasks and a section at first, then two tasks that weren't there before.
		expect(new Set(all).size).toBe(6);

		for (const { tasks, sections: drawn } of [first, second, third]) {
			expect(new Set([...tasks.values(), ...drawn.values()]).size).toBe(4);
		}
	});
});
