import { afterEach, describe, expect, it, vi } from "vitest";
import { DIAGRAM_TYPES, familyOf } from "../src/diagram/types.ts";
import type { Family } from "../src/diagram/types.ts";
import { loadMermaid, parsed, queued } from "../src/diagram/mermaid.ts";
import { FULL_SAMPLES } from "./diagram-full.ts";
import { LONG_SAMPLES } from "./diagram-long.ts";
import { SAMPLES } from "./diagram-samples.ts";

afterEach(() => {
	vi.restoreAllMocks();
});

const count = (family: Family) =>
	Object.values(DIAGRAM_TYPES).filter((each) => each === family).length;

describe("the diagram types", () => {
	it("are the types Mermaid registers, less its own two", async () => {
		const loaded = await loadMermaid();

		const registered = loaded
			.getRegisteredDiagramsMetadata()
			.map(({ id }) => id)
			.filter((id) => id !== "error" && id !== "---")
			.sort();

		expect(registered).toEqual(Object.keys(DIAGRAM_TYPES).sort());
		expect(Object.keys(DIAGRAM_TYPES)).toHaveLength(37);
	});

	it("fall to the five editor families as the spec counts them", () => {
		expect([
			count("canvas"),
			count("sequence"),
			count("gantt"),
			count("chart"),
			count("source"),
		]).toEqual([8, 1, 1, 10, 17]);
	});

	it("name a family for a type, and the source editor for one not known", () => {
		expect(familyOf("flowchart-v2")).toBe("canvas");
		expect(familyOf("gantt")).toBe("gantt");
		expect(familyOf("a-type-mermaid-adds-later")).toBe("source");
	});

	it("have a sample of each", () => {
		expect(SAMPLES.map(([id]) => id).sort()).toEqual(Object.keys(DIAGRAM_TYPES).sort());
	});
});

describe("Mermaid's own parse", () => {
	it("answers a type and a db", async () => {
		const loaded = await loadMermaid();

		expect(loaded.mermaidAPI.getDiagramFromText).toBeInstanceOf(Function);

		const diagram = await loaded.mermaidAPI.getDiagramFromText("flowchart LR\n  a --> b");

		expect(diagram.type).toBe("flowchart-v2");
		expect(diagram.db).toBeInstanceOf(Object);
	});

	it.each(SAMPLES)("parses a sample of %s to its type", async (id, source) => {
		const answer = await parsed(source, ({ type }) => type);

		expect(answer).toEqual({ ok: true, type: id, value: id });
	});

	it.each(LONG_SAMPLES)("parses a %s with long names to its type", async (id, source) => {
		const answer = await parsed(source, ({ type }) => type);

		expect(answer).toEqual({ ok: true, type: id, value: id });
	});

	it.each(FULL_SAMPLES)("parses a %s with all it can write to its type", async (id, source) => {
		const answer = await parsed(source, ({ type }) => type);

		expect(answer).toEqual({ ok: true, type: id, value: id });
	});

	it("runs two calls made at once one after the other, the copy before the next call", async () => {
		const events: Array<string> = [];

		const [first, second] = await Promise.all([
			parsed("flowchart LR\n  a --> b", () => {
				events.push("copy of the first");
			}),
			queued(async () => {
				events.push("the second starts");
			}),
		]);

		expect(first.ok).toBe(true);
		expect(second).toBeUndefined();
		expect(events).toEqual(["copy of the first", "the second starts"]);
	});

	it("keeps a call that is still running from the next one", async () => {
		const events: Array<string> = [];

		await Promise.all([
			queued(async () => {
				events.push("first starts");
				await new Promise<void>((resolve) => {
					setTimeout(resolve, 20);
				});
				events.push("first ends");
			}),
			queued(async () => {
				events.push("second starts");
			}),
		]);

		expect(events).toEqual(["first starts", "first ends", "second starts"]);
	});

	it("runs a queued call after one that failed", async () => {
		const failed = queued(async () => {
			throw new Error("No.");
		});

		const after = queued(async () => "ran");

		await expect(failed).rejects.toThrow("No.");
		await expect(after).resolves.toBe("ran");
	});

	it("answers a broken flowchart with the line it broke on", async () => {
		const answer = await parsed("flowchart LR\n  a -->|x b", () => null);

		expect(answer).toMatchObject({ ok: false, line: 2 });
	});
});
