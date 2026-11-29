import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Predicate, Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { loadMermaid, parsed, read, render } from "../src/diagram/mermaid.ts";
import { sameDiagram } from "../src/diagram/model.ts";
import { readCanvas } from "../src/diagram/read/canvas.ts";
import { readChart } from "../src/diagram/read/charts.ts";
import { ask, DRAWN, isDb } from "../src/diagram/read/db.ts";
import { readGantt } from "../src/diagram/read/gantt.ts";
import { readSequence } from "../src/diagram/read/sequence.ts";
import type {
	Box,
	CanvasModel,
	ChartModel,
	DiagramModel,
	GanttModel,
	SequenceModel,
	SequenceRow,
} from "../src/diagram/model.ts";
import { DIAGRAM_TYPES, familyOf } from "../src/diagram/types.ts";

const folder = join(import.meta.dirname, "diagram-corpus");

/** Every source in the corpus, by its file's name. */
const corpus = readdirSync(folder)
	.filter((name) => name.endsWith(".mmd"))
	.sort()
	.map((name) => [name, readFileSync(join(folder, name), "utf8")] as const);

const source = (name: string): string => {
	const found = corpus.find(([file]) => file === name);

	if (found === undefined) {
		throw new Error(`No ${name} in the corpus.`);
	}

	return found[1];
};

/** A source's model, which must parse. */
const modelOf = async (text: string): Promise<DiagramModel> => {
	const answer = await read(text);

	if (!answer.ok) {
		throw new Error(`Mermaid refused it: ${answer.message}`);
	}

	return answer.value;
};

const canvas = async (text: string): Promise<CanvasModel> => {
	const model = await modelOf(text);

	if (model.family !== "canvas") {
		throw new Error(`A ${model.family} model, not a canvas.`);
	}

	return model;
};

const chart = async (text: string): Promise<ChartModel> => {
	const model = await modelOf(text);

	if (model.family !== "chart") {
		throw new Error(`A ${model.family} model, not a chart.`);
	}

	return model;
};

const sequence = async (text: string): Promise<SequenceModel> => {
	const model = await modelOf(text);

	if (model.family !== "sequence") {
		throw new Error(`A ${model.family} model, not a sequence.`);
	}

	return model;
};

const gantt = async (text: string): Promise<GanttModel> => {
	const model = await modelOf(text);

	if (model.family !== "gantt") {
		throw new Error(`A ${model.family} model, not a gantt.`);
	}

	return model;
};

/** Board 1 as drawn: the agent's flowchart, with the person's Alert on-call and its arrow (spec §3.3). */
const BOARD_1 = `${source("flowchart-v2.mmd").trimEnd()}
  alert_on_call["Alert on-call<br>Slack #billing-ops"]
  dead_letters --> alert_on_call
`;

/** A box as the model gives it, its \`shape\` written here as \`outline\`. */
const drawn = ({ outline, ...box }: Omit<Box, "shape"> & { readonly outline: string }): Box => ({
	...box,
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's own word for a node's outline
	shape: outline,
});

describe("reading the corpus", () => {
	it.each(corpus)("reads %s into its family's model", async (_name, text) => {
		const answer = await read(text);

		expect(answer.ok).toBe(true);

		if (answer.ok) {
			expect(answer.value.family).toBe(familyOf(answer.type));
		}
	});

	it("passes a source Mermaid refuses through, with its line", async () => {
		expect(await read("flowchart LR\n  a -->|x b")).toMatchObject({ ok: false, line: 2 });
	});

	it("reads a diagram Mermaid draws but its reader can't model as its source alone, and reports why once", async () => {
		const reported = vi.spyOn(console, "error").mockImplementation(() => {});

		try {
			// Mermaid draws this point as "a", where its statement names it "a<b": which one an edit
			// means can't be told, so the chart is edited as its source.
			expect(await read('quadrantChart\n  "a<b": [0.3, 0.6]')).toEqual({
				ok: true,
				type: "quadrantChart",
				value: { family: "source", type: "quadrantChart" },
			});

			expect(reported.mock.calls).toEqual([
				[expect.stringContaining("quadrantChart"), expect.any(Error)],
			]);
		} finally {
			reported.mockRestore();
		}
	});

	it("answers a diagram Mermaid parses and then rejects as refused, with Mermaid's message", async () => {
		// Mermaid parses this gantt, and fails it when it works out its dates (`t2` is no date), as its
		// drawing does.
		const text = "gantt\n  dateFormat YYYY-MM-DD\n  T :t2, 1d";
		const reported = vi.spyOn(console, "error").mockImplementation(() => {});

		try {
			await expect(render(text)).rejects.toThrow("Invalid date:t2");
			expect(await read(text)).toEqual({ ok: false, line: null, message: "Invalid date:t2" });
			expect(reported).not.toHaveBeenCalled();
		} finally {
			reported.mockRestore();
		}
	});

	it("reads a diagram whose reader-only db method fails as its source alone, reported once", async () => {
		// er's drawing reads Mermaid's layout data alone (`getData`); `getEntities` is the reader's. A
		// failure there is no refusal by Mermaid, which draws the diagram.
		const text = source("er.mmd");
		const loaded = await loadMermaid();
		const parsedDb: unknown = (await loaded.mermaidAPI.getDiagramFromText(text)).db;
		const reported = vi.spyOn(console, "error").mockImplementation(() => {});

		const entities = vi
			.spyOn(Object.getPrototypeOf(parsedDb), "getEntities")
			.mockImplementation(() => {
				throw new Error("No entities.");
			});

		try {
			expect(await read(text)).toEqual({
				ok: true,
				type: "er",
				value: { family: "source", type: "er" },
			});
			expect(reported).toHaveBeenCalledTimes(1);
		} finally {
			entities.mockRestore();
			reported.mockRestore();
		}
	});

	it("reports nothing for a diagram its reader models", async () => {
		const reported = vi.spyOn(console, "error").mockImplementation(() => {});

		try {
			await read(source("board-1.mmd"));

			expect(reported).not.toHaveBeenCalled();
		} finally {
			reported.mockRestore();
		}
	});
});

/** What a call threw, or nothing. */
const thrown = (run: () => void): Error | undefined => {
	try {
		run();
	} catch (error) {
		return error instanceof Error ? error : new Error(String(error));
	}

	return undefined;
};

/** A method of Mermaid's db that fails, as a gantt's `getTasks` does on a date it can't read. */
const failing = () => {
	throw new Error("Invalid date:t2");
};

describe("a db method that fails after Mermaid's parse", () => {
	it.each([
		[
			"canvas",
			() =>
				readCanvas("flowchart-v2", {
					getDirection: () => "LR",
					getData: failing,
					getEdges: () => [],
				}),
		],
		["sequence", () => readSequence({ getActors: failing })],
		[
			"gantt",
			() =>
				readGantt({
					getSections: () => [],
					getAxisFormat: () => "",
					getDateFormat: () => "YYYY-MM-DD",
					getExcludes: () => [],
					getTasks: failing,
				}),
		],
		["chart", () => readChart("pie", { getSections: failing }, "")],
	])("is Mermaid's refusal of a %s diagram, its message kept", (_family, run) => {
		const error = thrown(run);

		expect(Predicate.isTagged(error, "Refused")).toBe(true);
		expect(error?.message).toBe("Invalid date:t2");
	});

	it("is not a reader's own failure, which an answer it can't decode is", () => {
		const error = thrown(() => readChart("pie", { getSections: () => 42 }, ""));

		expect(error).toBeInstanceOf(Error);
		expect(Predicate.isTagged(error, "Refused")).toBe(false);
	});
});

/** Mermaid 12.3.0's own code, by the source file each section of its chunks was built from. */
const mermaidCode = (): ReadonlyMap<string, string> => {
	const chunks = join(
		dirname(createRequire(import.meta.url).resolve("mermaid")),
		"chunks",
		"mermaid.core",
	);

	const sections = new Map<string, string>();

	for (const file of readdirSync(chunks).filter((name) => name.endsWith(".mjs"))) {
		const parts = readFileSync(join(chunks, file), "utf8").split(/^\/\/ (src\/\S+)$/m);

		for (let at = 1; at < parts.length; at += 2) {
			const path = parts[at] ?? "";

			sections.set(path, `${sections.get(path) ?? ""}${parts[at + 1] ?? ""}`);
		}
	}

	return sections;
};

/** The renderer that draws each type with a reader, in Mermaid 12.3.0's sources. */
const RENDERERS = new Map([
	["flowchart-v2", "src/diagrams/flowchart/flowRenderer-v3-unified.ts"],
	["flowchart-elk", "src/diagrams/flowchart/flowRenderer-v3-unified.ts"],
	["swimlane", "src/diagrams/flowchart/flowRenderer-v3-unified.ts"],
	["classDiagram", "src/diagrams/class/classRenderer-v3-unified.ts"],
	["stateDiagram", "src/diagrams/state/stateRenderer-v3-unified.ts"],
	["er", "src/diagrams/er/erRenderer-unified.ts"],
	["architecture", "src/diagrams/architecture/architectureRenderer.ts"],
	["c4", "src/diagrams/c4/c4Renderer.ts"],
	["sequence", "src/diagrams/sequence/sequenceRenderer.ts"],
	["gantt", "src/diagrams/gantt/ganttRenderer.js"],
	["pie", "src/diagrams/pie/pieRenderer.ts"],
	["xychart", "src/diagrams/xychart/xychartRenderer.ts"],
	["quadrantChart", "src/diagrams/quadrant-chart/quadrantRenderer.ts"],
	["sankey", "src/diagrams/sankey/sankeyRenderer.ts"],
	["radar", "src/diagrams/radar/renderer.ts"],
	["treemap", "src/diagrams/treemap/renderer.ts"],
	["packet", "src/diagrams/packet/renderer.ts"],
	["journey", "src/diagrams/user-journey/journeyRenderer.ts"],
	["venn", "src/diagrams/venn/vennRenderer.ts"],
	["wardley", "src/diagrams/wardley/wardleyRenderer.ts"],
]);

/** Whether a renderer's code calls a method: `.method(`, the method's whole name, not a part of a longer one. */
const calls = (code: string, method: string): boolean =>
	new RegExp(String.raw`\.${method}\s*\(`).test(code);

describe("the db methods Mermaid's drawing calls", () => {
	const code = mermaidCode();

	/** The code of the renderer that draws a type. */
	const drawing = (type: string): string => {
		const found = code.get(RENDERERS.get(type) ?? "");

		if (found === undefined) {
			throw new Error(`No renderer of ${type} in Mermaid's code.`);
		}

		return found;
	};

	it("are listed for every type with a reader", () => {
		expect([...DRAWN.keys()].sort()).toEqual(
			Object.entries(DIAGRAM_TYPES)
				.flatMap(([type, family]) => (family === "source" ? [] : [type]))
				.sort(),
		);
	});

	it.each([...DRAWN])("are each called by Mermaid's drawing of %s", (type, methods) => {
		expect([...methods].filter((method) => !calls(drawing(type), method))).toEqual([]);
	});

	it("leave out er's getEntities, which only the reader calls", () => {
		expect(calls(drawing("er"), "getEntities")).toBe(false);
	});

	it("are none for sankey, whose drawing calls none of the db methods its reader calls", () => {
		expect([...(DRAWN.get("sankey") ?? ["missing"])]).toEqual([]);
		expect(calls(drawing("sankey"), "getLinks")).toBe(false);
	});

	it("match a method's whole name only", () => {
		expect(calls("db.getDataSet(x)", "getData")).toBe(false);
		expect(calls("db.getData ()", "getData")).toBe(true);
	});
});

describe("a canvas", () => {
	it("reads board 1's boxes, its seven arrows and its billing group", async () => {
		const model = await canvas(BOARD_1);

		expect(model).toMatchObject({ family: "canvas", type: "flowchart-v2", direction: "LR" });

		expect(model.boxes).toEqual(
			[
				{ id: "stripe", name: "Stripe", second: "Outside", lines: [], outline: "squareRect" },
				{
					id: "webhooks",
					name: "webhooks",
					second: "Worker",
					lines: [],
					outline: "squareRect",
					group: "billing",
				},
				{ id: "ledger", name: "LEDGER", second: "D1 database", lines: [], outline: "cylinder" },
				{
					id: "retries",
					name: "RETRIES",
					second: "Queue · 2s → 64s",
					lines: [],
					outline: "squareRect",
				},
				{
					id: "retrier",
					name: "retrier",
					second: "Worker",
					lines: [],
					outline: "squareRect",
					group: "billing",
				},
				{
					id: "dead_letters",
					name: "DEAD_LETTERS",
					second: "R2 bucket",
					lines: [],
					outline: "squareRect",
				},
				{
					id: "alert_on_call",
					name: "Alert on-call",
					second: "Slack #billing-ops",
					lines: [],
					outline: "squareRect",
				},
			].map(drawn),
		);

		const plain = { nth: 0, stroke: "normal", kind: "arrow_point" };

		expect(model.arrows).toEqual([
			{ ...plain, from: "stripe", to: "webhooks", label: "POST" },
			{ ...plain, from: "webhooks", to: "ledger", label: "apply" },
			{ ...plain, from: "webhooks", to: "retries", label: "on failure" },
			{ ...plain, from: "retries", to: "retrier" },
			{ ...plain, from: "retrier", to: "ledger", label: "retry apply", stroke: "dotted" },
			{ ...plain, from: "retrier", to: "dead_letters", label: "after 6 attempts" },
			{ ...plain, from: "dead_letters", to: "alert_on_call" },
		]);

		expect(model.groups).toEqual([{ id: "billing", name: "Billing Worker" }]);
	});

	it("reads the agent's board 1, which has no group", async () => {
		const model = await canvas(source("board-1.mmd"));

		expect(model.boxes.map((box) => box.id)).toEqual([
			"stripe",
			"webhooks",
			"ledger",
			"retries",
			"retrier",
			"dead_letters",
		]);

		expect(model.arrows).toHaveLength(6);
		expect(model.groups).toEqual([]);
	});

	it("numbers the arrows between the same two boxes, and reads thick, open and invisible ones", async () => {
		const model = await canvas("flowchart TD\n  a --> b\n  a ==> b\n  a --- b\n  a ~~~ b");

		expect(model.direction).toBe("TD");

		expect(model.arrows.map(({ nth, stroke, kind }) => [nth, stroke, kind])).toEqual([
			[0, "normal", "arrow_point"],
			[1, "thick", "arrow_point"],
			[2, "normal", "arrow_open"],
			[3, "normal", "invisible"],
		]);
	});

	it("reads chains and & lists as one arrow a link", async () => {
		const model = await canvas(source("agent-ampersand.mmd"));

		expect(model.arrows.map(({ from, to }) => `${from} ${to}`)).toEqual([
			"a gateway",
			"b gateway",
			"gateway auth",
			"gateway billing",
			"gateway search",
			"auth db",
			"billing db",
		]);
	});

	it("reads nested subgraphs as groups in their parents", async () => {
		const model = await canvas(source("agent-nested-subgraphs.mmd"));

		expect(model.groups).toEqual(
			expect.arrayContaining([
				{ id: "platform", name: "Platform" },
				{ id: "edge", name: "Edge", parent: "platform" },
				{ id: "core", name: "Core", parent: "platform" },
				{ id: "billing", name: "Billing", parent: "core" },
			]),
		);

		expect(model.groups).toHaveLength(4);
		expect(model.boxes.find((box) => box.id === "retrier")?.group).toBe("billing");
		expect(model.boxes.find((box) => box.id === "ledger")).toMatchObject({ group: "core" });
	});

	it("reads a swimlane's lanes as groups", async () => {
		const model = await canvas(source("swimlane.mmd"));

		expect(model.type).toBe("swimlane");

		expect(model.groups.map((group) => group.id).sort()).toEqual(["Billing", "Stripe"]);
		expect(model.boxes.find((box) => box.id === "a")).toMatchObject({ group: "Stripe" });
	});

	it("reads a class's members as its lines, namespaces as groups, relations by their arrows", async () => {
		const model = await canvas(source("classDiagram.mmd"));

		expect(model.boxes).toEqual(
			[
				{
					id: "Webhook",
					name: "Webhook",
					lines: ["+String id", "+apply() bool"],
					outline: "classBox",
				},
				{ id: "Ledger", name: "Ledger", lines: [], outline: "classBox" },
				{ id: "RetriedWebhook", name: "RetriedWebhook", lines: [], outline: "classBox" },
				{ id: "Retrier", name: "Retrier", lines: [], outline: "classBox", group: "Billing" },
			].map(drawn),
		);

		expect(model.groups).toEqual([{ id: "Billing", name: "Billing" }]);

		expect(model.arrows).toEqual([
			{ from: "Webhook", to: "Ledger", nth: 0, label: "apply", stroke: "normal", kind: "-->" },
			{ from: "Webhook", to: "RetriedWebhook", nth: 0, stroke: "normal", kind: "<|--" },
		]);
	});

	it("reads a class's annotation, its cardinalities and a lollipop's interface by the names the source gives", async () => {
		const model = await canvas(
			'classDiagram\n  class Port {\n    <<interface>>\n    -retry(int n)$ void\n  }\n  Port "1" ..> "*" Queue : feeds\n  Port --() Sink',
		);

		expect(model.boxes).toEqual(
			expect.arrayContaining([
				drawn({
					id: "Port",
					name: "Port",
					lines: ["-retry(int n)$ void"],
					outline: "classBox",
					kind: "interface",
				}),
				expect.objectContaining({ id: "Sink", name: "Sink" }),
			]),
		);

		expect(model.arrows).toEqual([
			{
				from: "Port",
				to: "Queue",
				nth: 0,
				label: "feeds",
				stroke: "dotted",
				kind: '"1" ..> "*"',
			},
			{ from: "Port", to: "Sink", nth: 0, stroke: "normal", kind: "--()" },
		]);
	});

	it("reads a lollipop and a class of one name as one box, the class's, its members kept", async () => {
		// The model's ids are the source's names: the source names one thing `I`, so it is one box.
		const model = await canvas("classDiagram\n  class I {\n    +pay() bool\n  }\n  A --() I");

		expect(model.boxes.filter((box) => box.id === "I")).toEqual([
			drawn({ id: "I", name: "I", lines: ["+pay() bool"], outline: "classBox" }),
		]);

		expect(model.arrows).toEqual([{ from: "A", to: "I", nth: 0, stroke: "normal", kind: "--()" }]);
	});

	it("reads a lollipop interface two classes share as one box, and one named as a class as that class", async () => {
		const model = await canvas(
			"classDiagram\n  class I\n  A --() IPayable\n  B --() IPayable\n  C --() I",
		);

		expect(model.boxes.map((box) => box.id).sort()).toEqual(["A", "B", "C", "I", "IPayable"]);
		expect(model.boxes.find((box) => box.id === "I")?.shape).toBe("classBox");

		expect(model.arrows.map(({ from, to, nth }) => [from, to, nth])).toEqual([
			["A", "IPayable", 0],
			["B", "IPayable", 0],
			["C", "I", 0],
		]);
	});

	it("reads er attributes as lines, and entities by their names, not Mermaid's ids", async () => {
		const model = await canvas(source("er.mmd"));

		expect(model.boxes).toEqual(
			[
				{
					id: "CUSTOMER",
					name: "CUSTOMER",
					lines: ["string name", "string email PK"],
					outline: "erBox",
				},
				{ id: "ORDER", name: "ORDER", lines: [], outline: "erBox" },
				{ id: "LINE_ITEM", name: "LINE_ITEM", lines: [], outline: "erBox" },
			].map(drawn),
		);

		expect(model.arrows).toEqual([
			{ from: "CUSTOMER", to: "ORDER", nth: 0, label: "places", stroke: "normal", kind: "||--o{" },
			{
				from: "ORDER",
				to: "LINE_ITEM",
				nth: 0,
				label: "contains",
				stroke: "normal",
				kind: "||--|{",
			},
		]);
	});

	it("reads an er alias, keys and comments, and a non-identifying relationship", async () => {
		const model = await canvas(
			'erDiagram\n  p["Person"] {\n    string email PK, UK "login"\n  }\n  p }|..o| ADDRESS : has',
		);

		expect(model.boxes[0]).toEqual(
			drawn({
				id: "p",
				name: "Person",
				lines: ['string email PK, UK "login"'],
				outline: "erBox",
			}),
		);

		expect(model.arrows).toEqual([
			{ from: "p", to: "ADDRESS", nth: 0, label: "has", stroke: "dotted", kind: "}|..o|" },
		]);
	});

	it("reads a state diagram's start and end as [*], its composite state as a group", async () => {
		const model = await canvas(source("stateDiagram.mmd"));

		expect(model.boxes.map((box) => box.id)).toEqual([
			"Received",
			"Applied",
			"Waiting",
			"Attempt",
			"DeadLetter",
		]);

		expect(model.boxes.find((box) => box.id === "Waiting")).toMatchObject({ group: "Retrying" });
		expect(model.groups).toEqual([{ id: "Retrying", name: "Retrying" }]);

		expect(model.arrows.map(({ from, to, label }) => [from, to, label])).toEqual([
			["[*]", "Received", undefined],
			["Received", "Applied", "apply"],
			["Received", "Retrying", "on failure"],
			["[*]", "Waiting", undefined],
			["Waiting", "Attempt", undefined],
			["Retrying", "DeadLetter", "after 6 attempts"],
			["Applied", "[*]", undefined],
		]);

		expect(model.arrows.every((arrow) => arrow.kind === "transition")).toBe(true);
	});

	it("names a composite state's concurrent regions by their place in it, the same each time", async () => {
		const text =
			"stateDiagram-v2\n  state Active {\n    [*] --> A\n    --\n    [*] --> B\n    --\n    C\n  }";

		const first = await canvas(text);

		expect(sameDiagram(first, await canvas(text))).toBe(true);

		expect(first.groups).toEqual([
			{ id: "Active", name: "Active" },
			{ id: "Active/region-1", name: "", parent: "Active" },
			{ id: "Active/region-2", name: "", parent: "Active" },
			{ id: "Active/region-3", name: "", parent: "Active" },
		]);

		expect(first.boxes.map((box) => [box.id, box.group])).toEqual([
			["A", "Active/region-1"],
			["B", "Active/region-2"],
			["C", "Active/region-3"],
		]);
	});

	it("isn't the same diagram once a state moves to another region", async () => {
		expect(
			sameDiagram(
				await canvas("stateDiagram-v2\n  state Active {\n    A\n    C\n    --\n    B\n  }"),
				await canvas("stateDiagram-v2\n  state Active {\n    A\n    --\n    B\n    C\n  }"),
			),
		).toBe(false);
	});

	it("reads a state's name and its further descriptions as Mermaid draws them", async () => {
		const model = await canvas(
			'stateDiagram-v2\n  state "Applied it" as Applied\n  Received : arrived\n  Received : signed',
		);

		expect(model.boxes).toEqual(
			[
				{ id: "Applied", name: "Applied it", lines: [], outline: "rect" },
				{ id: "Received", name: "arrived", lines: ["signed"], outline: "rectWithTitle" },
			].map(drawn),
		);
	});

	it("reads architecture services with their icons and groups, and the sides each edge joins", async () => {
		const model = await canvas(source("architecture.mmd"));

		expect(model.boxes).toEqual(
			[
				{
					id: "webhooks",
					name: "webhooks",
					lines: [],
					outline: "service",
					icon: "server",
					group: "api",
				},
				{
					id: "ledger",
					name: "LEDGER",
					lines: [],
					outline: "service",
					icon: "database",
					group: "api",
				},
				{
					id: "dead",
					name: "DEAD_LETTERS",
					lines: [],
					outline: "service",
					icon: "disk",
					group: "api",
				},
				{ id: "stripe", name: "Stripe", lines: [], outline: "service", icon: "internet" },
			].map(drawn),
		);

		expect(model.groups).toEqual([{ id: "api", name: "Billing" }]);

		expect(model.arrows).toEqual([
			{
				from: "stripe",
				to: "webhooks",
				nth: 0,
				stroke: "normal",
				kind: "-->",
				sides: { from: "R", to: "L" },
			},
			{
				from: "webhooks",
				to: "ledger",
				nth: 0,
				stroke: "normal",
				kind: "-->",
				sides: { from: "R", to: "L" },
			},
			{
				from: "webhooks",
				to: "dead",
				nth: 0,
				stroke: "normal",
				kind: "-->",
				sides: { from: "B", to: "T" },
			},
		]);
	});

	it("reads c4 elements by kind, an external one marked, and relations", async () => {
		const model = await canvas(source("c4.mmd"));

		expect(model.boxes).toEqual(
			[
				{
					id: "customer",
					name: "Customer",
					second: "Pays",
					lines: [],
					outline: "person",
					kind: "person",
				},
				{
					id: "billing",
					name: "Billing API",
					second: "Takes payments",
					lines: [],
					outline: "system",
					kind: "system",
				},
				{
					id: "stripe",
					name: "Stripe",
					second: "Payments",
					lines: [],
					outline: "external_system",
					kind: "system",
					external: true,
				},
			].map(drawn),
		);

		expect(model.arrows).toEqual([
			{ from: "customer", to: "billing", nth: 0, label: "Uses", stroke: "normal", kind: "rel" },
			{
				from: "stripe",
				to: "billing",
				nth: 0,
				label: "POSTs webhooks",
				stroke: "normal",
				kind: "rel",
			},
		]);
	});

	it("reads c4 boundaries as groups, with each element's technology as a line", async () => {
		const model = await canvas(source("agent-c4.mmd"));

		expect(model.groups).toEqual([
			{ id: "billing", name: "Billing" },
			{ id: "storage", name: "Storage", parent: "billing" },
		]);

		expect(model.boxes.find((box) => box.id === "api")).toEqual(
			drawn({
				id: "api",
				name: "API",
				second: "Takes payments",
				lines: ["Hono"],
				outline: "container",
				kind: "container",
				group: "billing",
			}),
		);

		const ledger = model.boxes.find((box) => box.id === "ledger");

		expect([ledger?.shape, ledger?.kind, ledger?.group]).toEqual([
			"container_db",
			"container",
			"storage",
		]);

		expect(model.arrows.map(({ from, to, kind }) => [from, to, kind])).toEqual([
			["customer", "api", "rel"],
			["stripe", "api", "birel"],
			["api", "ledger", "rel"],
		]);
	});
});

describe("a sequence diagram", () => {
	it("reads its columns in order and its rows in source order, a block's open and close among them", async () => {
		const model = await sequence(source("sequence.mmd"));

		expect(model.columns).toEqual([
			{ id: "S", alias: "Stripe", kind: "participant" },
			{ id: "W", alias: "webhooks", kind: "participant" },
			{ id: "L", alias: "LEDGER", kind: "participant" },
		]);

		expect(model.rows).toEqual([
			{ kind: "message", from: "S", to: "W", text: "POST /webhook", arrow: "->>" },
			{ kind: "message", from: "W", to: "L", text: "apply", arrow: "->>" },
			{ kind: "open", block: "alt", text: "failed" },
			{ kind: "message", from: "W", to: "S", text: "500", arrow: "-)" },
			{ kind: "close", block: "alt" },
			{ kind: "note", over: ["W", "L"], placement: "over", text: "retried with backoff" },
			{ kind: "message", from: "L", to: "W", text: "ok", arrow: "-->>" },
		]);

		expect(model.boxes).toEqual([]);
	});

	it("reads a divider in the block it divides, nested blocks, notes and boxes", async () => {
		const model = await sequence(source("agent-sequence.mmd"));

		expect(model.columns.map((column) => column.id)).toEqual(["U", "B", "W", "L"]);

		expect(model.boxes).toEqual([
			{ name: "Clients", columns: ["U", "B"] },
			{ name: "Server side", columns: ["W", "L"] },
		]);

		expect(model.rows).toEqual([
			{ kind: "message", from: "U", to: "B", text: "Pay", arrow: "->>" },
			{ kind: "message", from: "B", to: "W", text: "POST /pay", arrow: "->>" },
			{ kind: "note", over: ["W"], placement: "right of", text: "validates the signature" },
			{ kind: "open", block: "alt", text: "apply succeeds" },
			{ kind: "message", from: "W", to: "L", text: "apply", arrow: "->>" },
			{ kind: "message", from: "L", to: "W", text: "ok", arrow: "-->>" },
			{ kind: "divider", block: "alt", text: "apply fails" },
			{ kind: "message", from: "W", to: "B", text: "500", arrow: "-->>" },
			{ kind: "open", block: "loop", text: "every 2s up to 6 times" },
			{ kind: "message", from: "W", to: "L", text: "retry apply", arrow: "->>" },
			{ kind: "close", block: "loop" },
			{ kind: "close", block: "alt" },
			{ kind: "note", over: ["U", "B"], placement: "over", text: "the user sees the result" },
			{ kind: "message", from: "W", to: "B", text: "200", arrow: "-->>" },
			{ kind: "message", from: "B", to: "U", text: "Done", arrow: "-->>" },
		]);
	});

	it("reads every arrow as the source writes it, a central connection's () included", async () => {
		const arrows = ["->>", "-->>", "->", "-->", "-x", "--x", "-)", "--)", "<<->>", "<<-->>"];

		const halves = [
			"-|\\",
			"-|/",
			String.raw`-\\`,
			"-//",
			"--|\\",
			"--|/",
			String.raw`--\\`,
			"--//",
		];

		const reversed = [
			"/|-",
			String.raw`\|-`,
			"//-",
			String.raw`\\-`,
			"/|--",
			String.raw`\|--`,
			"//--",
			String.raw`\\--`,
		];

		const all = [...arrows, ...halves, ...reversed];

		const model = await sequence(
			`sequenceDiagram\n${all.map((arrow, index) => `  A${arrow}B: m${index}`).join("\n")}\n  A ()->> B: c1\n  A ->>() B: c2`,
		);

		expect(model.rows.map((row) => (row.kind === "message" ? row.arrow : row.kind))).toEqual([
			...all,
			"()->>",
			"->>()",
		]);
	});

	it("leaves out activations and autonumber, which are no rows of its own", async () => {
		const model = await sequence(
			"sequenceDiagram\n  autonumber\n  A->>+B: go\n  activate A\n  B-->>-A: done\n  deactivate A",
		);

		expect(model.rows).toEqual([
			{ kind: "message", from: "A", to: "B", text: "go", arrow: "->>" },
			{ kind: "message", from: "B", to: "A", text: "done", arrow: "-->>" },
		]);
	});

	it("reads a line break in a row's text or an alias, however the source spells it, as one (M7)", async () => {
		const text =
			"sequenceDiagram\n  participant A as Ann<br>Lee\n  A->>B: one<br/>two\n  Note over A: x<br>y<BR />z\n  loop a<br />b\n    A->>B: x\n  end";

		// Mermaid keeps each as the source spells it, and draws each as a line break.
		const kept = await parsed(text, (diagram) => {
			const db = diagram.db;

			return isDb(db)
				? ask(db, "getMessages", Schema.Array(Schema.Struct({ message: Schema.Unknown }))).map(
						(each) => each.message,
					)
				: [];
		});

		expect(kept.ok && kept.value.slice(0, 3)).toEqual(["one<br/>two", "x<br>y<BR />z", "a<br />b"]);

		const model = await sequence(text);

		expect(model.columns[0]?.alias).toBe("Ann\nLee");
		expect(model.rows.slice(0, 3)).toEqual([
			{ kind: "message", from: "A", to: "B", text: "one\ntwo", arrow: "->>" },
			{ kind: "note", over: ["A"], placement: "over", text: "x\ny\nz" },
			{ kind: "open", block: "loop", text: "a\nb" },
		]);
	});

	it("fails a row whose text isn't text, rather than reading it as empty", () => {
		const db = {
			getActors: () => new Map([["A", { type: "participant" }]]),
			getActorKeys: () => ["A"],
			getBoxes: () => [],
			getMessages: () => [{ from: "A", to: "A", message: 42, type: 0 }],
		};

		expect(() => readSequence(db)).toThrow();
	});
});

/** Each task's id, start and end, the chart read in a time zone of its own. */
const datesIn = async (zone: string, text: string) => {
	const was = process.env["TZ"];

	process.env["TZ"] = zone;

	try {
		const model = await gantt(text);

		return model.sections.flatMap((section) =>
			section.tasks.map((task) => [task.id, task.start, task.end]),
		);
	} finally {
		if (was === undefined) {
			delete process.env["TZ"];
		} else {
			process.env["TZ"] = was;
		}
	}
};

describe("a gantt chart", () => {
	it("reads each task's dates as Mermaid computed them, what it starts after and its length", async () => {
		const model = await gantt(source("gantt.mmd"));

		expect(model).toMatchObject({ family: "gantt", dateFormat: "YYYY-MM-DD", excludes: [] });
		expect(model.axisFormat).toBeUndefined();

		expect(model.sections.map((section) => section.name)).toEqual(["Server", "UI"]);

		expect(model.sections[0]?.tasks).toEqual([
			{
				id: "s1",
				name: "Contract",
				start: "2026-12-01",
				end: "2026-12-03",
				duration: "2d",
				tags: [],
			},
			{
				id: "s2",
				name: "Server and agent text",
				start: "2026-12-03",
				end: "2026-12-05",
				startsAfter: "s1",
				duration: "2d",
				tags: [],
			},
		]);

		expect(model.sections[1]?.tasks.map((task) => [task.id, task.start, task.end])).toEqual([
			["u1", "2026-12-05", "2026-12-06"],
			["u2", "2026-12-06", "2026-12-08"],
		]);
	});

	it("reads the ids a task ends `until`, as it reads those it starts `after` (N6)", async () => {
		const model = await gantt(
			"gantt\n  dateFormat YYYY-MM-DD\n  section S\n  First :a1, 2024-01-05, 3d\n  Later :a3, 2024-01-03, 1d\n  Second :a2, 2024-01-01, until a1  a3\n",
		);

		expect(model.sections[0]?.tasks[2]).toEqual({
			id: "a2",
			name: "Second",
			start: "2024-01-01",
			end: "2024-01-03",
			endsUntil: "a1 a3",
			tags: [],
		});
	});

	it("reads tags, excludes and a milestone", async () => {
		const model = await gantt(source("agent-gantt.mmd"));

		expect(model.excludes).toEqual(["weekends"]);

		const tasks = new Map(
			model.sections.flatMap((section) => section.tasks.map((task) => [task.id, task])),
		);

		expect(tasks.get("s1")?.tags).toEqual(["done"]);
		expect(tasks.get("u2")?.tags).toEqual(["active", "crit"]);
		expect(tasks.get("m1")?.tags).toEqual(["milestone"]);
		expect(model.sections.map((section) => section.tasks.length)).toEqual([3, 3, 1]);
	});

	it("reads an end given as a date, a task with no id, one with no start, and a time of day", async () => {
		const model = await gantt(
			"gantt\n  dateFormat YYYY-MM-DD HH:mm\n  axisFormat %H:%M\n  First :a1, 2026-12-01 10:00, 2026-12-01 10:30\n  Second :after a1, 1h\n  Third :30m",
		);

		expect(model.axisFormat).toBe("%H:%M");

		expect(model.sections).toEqual([
			{
				name: "",
				tasks: [
					{ id: "a1", name: "First", start: "2026-12-01T10:00", end: "2026-12-01T10:30", tags: [] },
					{
						id: "task1",
						name: "Second",
						start: "2026-12-01T10:30",
						end: "2026-12-01T11:30",
						startsAfter: "a1",
						duration: "1h",
						tags: [],
					},
					{
						id: "task2",
						name: "Third",
						start: "2026-12-01T11:30",
						end: "2026-12-01T12:00",
						startsAfter: "task1",
						duration: "30m",
						tags: [],
					},
				],
			},
		]);
	});

	it("reads a date-only chart's dates as dates, in a zone whose clocks go forward at midnight", async () => {
		// Santiago's clocks went from 00:00 to 01:00 on 2026-09-06: Mermaid's day starts at 01:00 there.
		expect(
			await datesIn(
				"America/Santiago",
				"gantt\n  dateFormat YYYY-MM-DD\n  c1 :c1, 2026-09-06, 2d\n  c2 :c2, after c1, 1d",
			),
		).toEqual([
			["c1", "2026-09-06", "2026-09-08"],
			["c2", "2026-09-08", "2026-09-09"],
		]);
	});

	it("reads a date-only chart's dates as dates in Cairo, whose clocks go forward at midnight too", async () => {
		// Cairo's went forward at midnight on 2026-04-24.
		expect(
			await datesIn("Africa/Cairo", "gantt\n  dateFormat YYYY-MM-DD\n  e1 :e1, 2026-04-24, 1d"),
		).toEqual([["e1", "2026-04-24", "2026-04-25"]]);
	});

	it("reads a timed chart's times as Mermaid computed them, where the clocks go forward at midnight", async () => {
		// The chart writes times, so the model gives them: a midnight Santiago skipped is 01:00 there,
		// as Mermaid computes it, and a time after it is the time written.
		expect(
			await datesIn(
				"America/Santiago",
				"gantt\n  dateFormat YYYY-MM-DD HH:mm\n  c1 :c1, 2026-09-06 00:00, 2d\n  c2 :c2, 2026-09-07 10:00, 2h",
			),
		).toEqual([
			["c1", "2026-09-06T01:00", "2026-09-08T01:00"],
			["c2", "2026-09-07T10:00", "2026-09-07T12:00"],
		]);
	});

	it("reads a gantt with a vert marker as its source alone, since the model has no place for one", async () => {
		const reported = vi.spyOn(console, "error").mockImplementation(() => {});

		try {
			expect(
				await modelOf(
					"gantt\n  dateFormat YYYY-MM-DD\n  Cutover :vert, v1, 2026-12-03, 0d\n  Work :w1, 2026-12-01, 3d",
				),
			).toEqual({ family: "source", type: "gantt" });

			expect(reported).toHaveBeenCalledTimes(1);
		} finally {
			reported.mockRestore();
		}
	});

	it("reads two sections of one name in a row as Mermaid keeps them, every task in the first", async () => {
		// Mermaid's tasks name their section only by its name, so the second section's tasks can't be
		// told from the first's (it draws them the same).
		const model = await gantt(
			"gantt\n  dateFormat YYYY-MM-DD\n  section A\n  t1 :t1, 2026-12-01, 1d\n  section A\n  t2 :t2, 2026-12-02, 1d",
		);

		expect(
			model.sections.map((section) => [section.name, section.tasks.map((task) => task.id)]),
		).toEqual([
			["A", ["t1", "t2"]],
			["A", []],
		]);
	});
});

describe("a chart", () => {
	it("reads a pie's slices", async () => {
		expect(await chart(source("pie.mmd"))).toEqual({
			family: "chart",
			type: "pie",
			columns: ["value"],
			rows: [
				{ label: "Applied", values: [86] },
				{ label: "Dead-lettered", values: [4] },
				{ label: "Retrying", values: [10] },
			],
		});
	});

	it("reads an xychart's plots as rows, and its y axis as its range", async () => {
		expect(await chart(source("xychart.mmd"))).toEqual({
			family: "chart",
			type: "xychart",
			columns: ["type", "mon", "tue", "wed"],
			rows: [
				{ label: "", values: ["bar", 12, 40, 33] },
				{ label: "", values: ["line", 10, 30, 30] },
			],
			range: { min: 0, max: 100 },
		});
	});

	it("reads an xychart's series by their titles", async () => {
		const model = await chart(
			'xychart-beta\n  x-axis [apr, may]\n  y-axis 0 --> 200\n  bar "retries" [120, 80]\n  line "applied" [90, 150]',
		);

		expect(model.rows).toEqual([
			{ label: "retries", values: ["bar", 120, 80] },
			{ label: "applied", values: ["line", 90, 150] },
		]);

		expect(model.range).toEqual({ min: 0, max: 200 });
	});

	it("reads a quadrant chart's points from their own statements", async () => {
		expect(await chart(source("quadrantChart.mmd"))).toEqual({
			family: "chart",
			type: "quadrantChart",
			columns: ["x", "y"],
			rows: [
				{ label: "Campaign A", values: [0.3, 0.6] },
				{ label: "Campaign B", values: [0.45, 0.23] },
			],
		});
	});

	it("reads a quadrant point named by a markdown string", async () => {
		expect((await chart('quadrantChart\n  "`**Hot**`": [0.3, 0.6]')).rows).toEqual([
			{ label: "**Hot**", values: [0.3, 0.6] },
		]);
	});

	it("reads a quadrant point that is quoted, classed or styled", async () => {
		const model = await chart(
			'quadrantChart\n  %% a comment: [0.1, 0.2]\n  "Point A": [0.3, 0.6] radius: 10\n  B:::hot: [1, 0]\n  classDef hot color: #ff0000',
		);

		expect(model.rows).toEqual([
			{ label: "Point A", values: [0.3, 0.6] },
			{ label: "B", values: [1, 0] },
		]);
	});

	it("reads a sankey's flows", async () => {
		expect((await chart(source("sankey.mmd"))).rows).toEqual([
			{ label: "Webhooks", values: ["Applied", 86] },
			{ label: "Webhooks", values: ["Retried", 14] },
			{ label: "Retried", values: ["Applied", 10] },
			{ label: "Retried", values: ["Dead letters", 4] },
		]);
	});

	it("reads a radar's curves on its axes", async () => {
		expect(await chart(source("radar.mmd"))).toEqual({
			family: "chart",
			type: "radar",
			columns: ["Speed", "Cost", "Safety"],
			rows: [
				{ label: "Plan A", values: [1, 2, 3] },
				{ label: "Plan B", values: [3, 2, 1] },
			],
		});
	});

	it("reads a treemap's leaves by their paths", async () => {
		expect(await chart(source("treemap.mmd"))).toEqual({
			family: "chart",
			type: "treemap",
			columns: ["value"],
			rows: [
				{ label: "Billing / Webhooks", values: [30] },
				{ label: "Billing / Ledger", values: [50] },
				{ label: "Other / Docs", values: [20] },
			],
		});
	});

	it("reads a packet's fields, one Mermaid cut across rows of bits joined again", async () => {
		expect((await chart(source("packet.mmd"))).rows).toEqual([
			{ label: "Source Port", values: [0, 15] },
			{ label: "Destination Port", values: [16, 31] },
			{ label: "Sequence Number", values: [32, 63] },
		]);

		expect(
			(await chart('packet\n  0-15: "A"\n  16-47: "B"\n  48-111: "C"\n  +8: "D"')).rows,
		).toEqual([
			{ label: "A", values: [0, 15] },
			{ label: "B", values: [16, 47] },
			{ label: "C", values: [48, 111] },
			{ label: "D", values: [112, 119] },
		]);
	});

	it("reads a journey's tasks with their scores, people and sections", async () => {
		expect(await chart(source("journey.mmd"))).toEqual({
			family: "chart",
			type: "journey",
			columns: ["score", "people", "section"],
			rows: [
				{ label: "Enter card", values: [3, "Customer", "Checkout"] },
				{ label: "Confirm", values: [5, "Customer, Stripe", "Checkout"] },
			],
		});
	});

	it("reads a venn's sets and overlaps by their sets", async () => {
		expect(await chart(source("venn.mmd"))).toEqual({
			family: "chart",
			type: "venn",
			columns: ["size", "label"],
			rows: [
				{ label: "A", values: [10, "Webhooks"] },
				{ label: "B", values: [6, "Retries"] },
				{ label: "A,B", values: [3, ""] },
			],
		});
	});

	it("reads a wardley map's components back to the source's 0 to 1", async () => {
		expect(await chart(source("wardley.mmd"))).toEqual({
			family: "chart",
			type: "wardley",
			columns: ["visibility", "evolution"],
			rows: [
				{ label: "Customer", values: [0.95, 0.6] },
				{ label: "Ledger", values: [0.4, 0.8] },
			],
		});

		expect((await chart("wardley-beta\n  component Queue [0.013, 0.007]")).rows).toEqual([
			{ label: "Queue", values: [0.013, 0.007] },
		]);
	});

	it("reads two pies asked for at once, each from its own parse", async () => {
		const [first, second] = await Promise.all([
			chart('pie\n  "Applied" : 86\n  "Retrying" : 10'),
			chart('pie\n  "Dead-lettered" : 4'),
		]);

		expect(first.rows).toEqual([
			{ label: "Applied", values: [86] },
			{ label: "Retrying", values: [10] },
		]);

		expect(second.rows).toEqual([{ label: "Dead-lettered", values: [4] }]);
	});
});

/** A label with a double quote, a `#` and a `;` in it, each written as the entity Mermaid reads. */
const SAID = "say #quot;hi#quot; #35;1#59; ok";
const SEEN = 'say "hi" #1; ok';

/** The same without a double quote, where the source can't hold one even as an entity. */
const NAMED = "n #35;1#59; ok";
const NAME = "n #1; ok";

const box = (model: DiagramModel, id: string) =>
	model.family === "canvas" ? model.boxes.find((each) => each.id === id) : undefined;

const arrow = (model: DiagramModel) => (model.family === "canvas" ? model.arrows[0] : undefined);
const group = (model: DiagramModel) => (model.family === "canvas" ? model.groups[0] : undefined);
const row = (model: DiagramModel) => (model.family === "sequence" ? model.rows[0] : undefined);

const cells = (model: DiagramModel) =>
	model.family === "chart"
		? [...model.columns, ...model.rows.flatMap((each) => [each.label, ...each.values])]
		: [];

/** What a case reads out of a model: a text, a number, a row, or a list of them. */
type Read = string | number | undefined | SequenceRow | ReadonlyArray<Read>;

const ENTITIES: ReadonlyArray<
	readonly [name: string, source: string, read: (model: DiagramModel) => Read, seen: Read]
> = [
	[
		"a flowchart box's name",
		`flowchart LR\n  a["${SAID}"] --> b`,
		(model) => box(model, "a")?.name,
		SEEN,
	],
	[
		"a flowchart box's second line",
		`flowchart LR\n  a["A<br>${SAID}"]`,
		(model) => box(model, "a")?.second,
		SEEN,
	],
	[
		"a flowchart arrow's label",
		`flowchart LR\n  a -->|${SAID}| b`,
		(model) => arrow(model)?.label,
		SEEN,
	],
	[
		"a flowchart group's name",
		`flowchart LR\n  subgraph s ["${SAID}"]\n    a\n  end`,
		(model) => group(model)?.name,
		SEEN,
	],
	["a class's name", `classDiagram\n  class A["${SAID}"]`, (model) => box(model, "A")?.name, SEEN],
	[
		"a class's member",
		`classDiagram\n  class A {\n    +String ${NAMED}\n  }`,
		(model) => box(model, "A")?.lines,
		[`+String ${NAME}`],
	],
	[
		"a class relation's label",
		`classDiagram\n  A --> B : ${SAID}`,
		(model) => arrow(model)?.label,
		SEEN,
	],
	[
		"a class relation's cardinality",
		`classDiagram\n  A "${NAMED}" --> B`,
		(model) => arrow(model)?.kind,
		`"${NAME}" -->`,
	],
	[
		"a state's description",
		`stateDiagram-v2\n  A : ${SAID}`,
		(model) => box(model, "A")?.name,
		SEEN,
	],
	[
		"a state's transition",
		`stateDiagram-v2\n  A --> B : ${SAID}`,
		(model) => arrow(model)?.label,
		SEEN,
	],
	[
		"an er entity's alias",
		`erDiagram\n  p["${NAMED}"] {\n    string x\n  }`,
		(model) => box(model, "p")?.name,
		NAME,
	],
	[
		"an er attribute's comment",
		`erDiagram\n  p {\n    string x "${NAMED}"\n  }`,
		(model) => box(model, "p")?.lines,
		[`string x "${NAME}"`],
	],
	[
		"an er relationship's role",
		`erDiagram\n  A ||--o{ B : "${NAMED}"`,
		(model) => arrow(model)?.label,
		NAME,
	],
	[
		"an architecture service's title",
		`architecture-beta\n  service a(server)[${NAMED}]`,
		(model) => box(model, "a")?.name,
		NAME,
	],
	[
		"an architecture group's title",
		`architecture-beta\n  group g(cloud)[${NAMED}]\n  service a(server)[A] in g`,
		(model) => group(model)?.name,
		NAME,
	],
	[
		"an architecture edge's title",
		`architecture-beta\n  service a(server)[A]\n  service b(server)[B]\n  a:R -[${NAMED}]- L:b`,
		(model) => arrow(model)?.label,
		NAME,
	],
	[
		"a c4 element's label and description",
		`C4Context\n  Person(a, "${SAID}", "${SAID}")`,
		(model) => [box(model, "a")?.name, box(model, "a")?.second],
		[SEEN, SEEN],
	],
	[
		"a c4 relation's label",
		`C4Context\n  Person(a, "A")\n  System(b, "B")\n  Rel(a, b, "${SAID}")`,
		(model) => arrow(model)?.label,
		SEEN,
	],
	[
		"a c4 boundary's label",
		`C4Context\n  Boundary(x, "${SAID}") {\n    System(b, "B")\n  }`,
		(model) => group(model)?.name,
		SEEN,
	],
	[
		"a message's text",
		`sequenceDiagram\n  A->>B: ${SAID}`,
		(model) => row(model),
		{ kind: "message", from: "A", to: "B", text: SEEN, arrow: "->>" },
	],
	[
		"a participant's alias",
		`sequenceDiagram\n  participant A as ${NAMED}`,
		(model) => (model.family === "sequence" ? model.columns[0]?.alias : undefined),
		NAME,
	],
	[
		"a note's text",
		`sequenceDiagram\n  participant A\n  Note over A: ${SAID}`,
		(model) => (row(model)?.kind === "note" ? row(model) : undefined),
		{ kind: "note", over: ["A"], placement: "over", text: SEEN },
	],
	[
		"a block's text",
		`sequenceDiagram\n  loop ${SAID}\n    A->>B: x\n  end`,
		(model) => row(model),
		{ kind: "open", block: "loop", text: SEEN },
	],
	[
		"a box's name",
		`sequenceDiagram\n  box ${NAMED}\n    participant A\n  end`,
		(model) => (model.family === "sequence" ? model.boxes[0]?.name : undefined),
		NAME,
	],
	[
		"a gantt task's name",
		`gantt\n  dateFormat YYYY-MM-DD\n  ${SAID} :t1, 2026-12-01, 1d`,
		(model) => (model.family === "gantt" ? model.sections[0]?.tasks[0]?.name : undefined),
		SEEN,
	],
	[
		"a gantt section's name",
		`gantt\n  dateFormat YYYY-MM-DD\n  section ${SAID}\n  x :t1, 2026-12-01, 1d`,
		(model) =>
			model.family === "gantt"
				? model.sections.map((each) => [each.name, each.tasks.length])
				: undefined,
		[[SEEN, 1]],
	],
	["a pie slice's label", `pie\n  "${SAID}" : 1`, cells, ["value", SEEN, 1]],
	[
		"an xychart's category and series",
		`xychart-beta\n  x-axis ["${SAID}", b]\n  bar "${SAID}" [1, 2]`,
		cells,
		["type", SEEN, "b", SEEN, "bar", 1, 2],
	],
	[
		"a quadrant point's name",
		`quadrantChart\n  "${NAMED}": [0.3, 0.6]`,
		cells,
		["x", "y", NAME, 0.3, 0.6],
	],
	[
		"a radar's axis and curve",
		`radar-beta\n  axis a["${SAID}"], b["B"], c["C"]\n  curve x["${SAID}"]{1, 2, 3}`,
		cells,
		[SEEN, "B", "C", SEEN, 1, 2, 3],
	],
	[
		"a treemap's path",
		`treemap-beta\n"${SAID}"\n    "${SAID}": 5`,
		cells,
		["value", `${SEEN} / ${SEEN}`, 5],
	],
	[
		"a packet field's label",
		`packet\n  0-15: "${SAID}"`,
		cells,
		["first bit", "last bit", SEEN, 0, 15],
	],
	[
		"a journey's task, people and section",
		`journey\n  section ${SAID}\n    ${SAID}: 3: ${NAMED}`,
		cells,
		["score", "people", "section", SEEN, 3, NAME, SEEN],
	],
	[
		"a venn set's label",
		`venn-beta\n  set A["${SAID}"]: 10`,
		cells,
		["size", "label", "A", 10, SEEN],
	],
];

describe("an entity in a label", () => {
	it.each(ENTITIES)("reads as its character in %s", async (_name, text, pick, seen) => {
		expect(pick(await modelOf(text))).toEqual(seen);
	});

	it("reads a named or numeric reference as the drawing shows it, and one that names none as written", async () => {
		expect(
			(await chart('pie\n  "#hearts; #9829; #amp; #nosuchname; #x41;" : 1')).rows[0]?.label,
		).toBe("♥ ♥ & &nosuchname; &x41;");
	});
});

describe("the source family", () => {
	const types = Object.entries(DIAGRAM_TYPES).flatMap(([type, family]) =>
		family === "source" ? [type] : [],
	);

	it("has the 17 types the source panel edits alone", () => {
		expect(types).toHaveLength(17);
	});

	it.each(types)("reads %s as its type alone", async (type) => {
		expect(await modelOf(source(`${type}.mmd`))).toEqual({ family: "source", type });
	});
});

describe("the same diagram", () => {
	it.each(corpus)("is %s parsed twice", async (_name, text) => {
		expect(sameDiagram(await modelOf(text), await modelOf(text))).toBe(true);
	});

	it("isn't, once a box's label changes", async () => {
		const before = await modelOf(BOARD_1);
		const after = await modelOf(BOARD_1.replace("LEDGER<br>D1 database", "LEDGER<br>D1"));

		expect(sameDiagram(before, after)).toBe(false);
	});

	it("isn't, once an arrow's label, a row's text, a task's date or a number changes", async () => {
		const pairs: ReadonlyArray<readonly [string, string, string]> = [
			["board-1.mmd", "|apply|", "|applies|"],
			["sequence.mmd", "POST /webhook", "POST /hook"],
			["gantt.mmd", "2026-12-01", "2026-12-02"],
			["xychart.mmd", "[12, 40, 33]", "[12, 41, 33]"],
			["quadrantChart.mmd", "[0.3, 0.6]", "[0.3, 0.7]"],
			["sankey.mmd", "Webhooks,Applied,86", "Webhooks,Applied,85"],
		];

		for (const [name, from, to] of pairs) {
			const text = source(name);

			expect(text).toContain(from);
			expect(sameDiagram(await modelOf(text), await modelOf(text.replace(from, to)))).toBe(false);
		}
	});

	it("is, whatever order the source declares its boxes and arrows in", async () => {
		expect(
			sameDiagram(
				await modelOf("flowchart LR\n  a[A] --> b[B]\n  c[C] --> b"),
				await modelOf("flowchart LR\n  c[C]\n  b[B]\n  c --> b\n  a[A] --> b"),
			),
		).toBe(true);
	});

	it("compares a subgraph with only a title, or a task with no id, by the name the source gives", async () => {
		expect(
			sameDiagram(
				await modelOf(
					'flowchart LR\n  subgraph "Edge"\n    a\n  end\n  subgraph "Core"\n    b\n  end',
				),
				await modelOf(
					'flowchart LR\n  subgraph "Core"\n    b\n  end\n  subgraph "Edge"\n    a\n  end',
				),
			),
		).toBe(true);

		expect(
			sameDiagram(
				await modelOf("gantt\n  dateFormat YYYY-MM-DD\n  Named :t9, 2026-12-01, 1d\n  Plain :1d"),
				await modelOf(
					"gantt\n  dateFormat YYYY-MM-DD\n  Named :t9, 2026-12-01, 1d\n  Plain :after t9, 1d",
				),
			),
		).toBe(true);
	});

	it("isn't, between two families or two types", async () => {
		expect(sameDiagram(await modelOf(source("pie.mmd")), await modelOf(source("sankey.mmd")))).toBe(
			false,
		);

		expect(
			sameDiagram(
				await modelOf("flowchart LR\n  a --> b"),
				await modelOf("flowchart-elk LR\n  a --> b"),
			),
		).toBe(false);
	});
});
