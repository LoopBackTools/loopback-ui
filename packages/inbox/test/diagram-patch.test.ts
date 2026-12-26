import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Change, DiagramPosition } from "@loopbacktools/client";
import { Predicate } from "effect";
import { describe, expect, it } from "vitest";
import { read } from "../src/diagram/mermaid.ts";
import { sameDiagram } from "../src/diagram/model.ts";
import type {
	Box,
	CanvasModel,
	ChartModel,
	DiagramModel,
	GanttModel,
	SequenceModel,
} from "../src/diagram/model.ts";
import { applyChanges, inclusiveEndDates, newBoxId, patch } from "../src/diagram/patch.ts";
import type { DiagramEdit } from "../src/diagram/patch.ts";
import { statementMap } from "../src/diagram/statements.ts";
import { startsAfter } from "../src/diagram/write/gantt.ts";
import { edited, looksLost, stylesLost } from "./diagram-edited.ts";
import type { Before } from "./diagram-edited.ts";

const corpus = (name: string): string =>
	readFileSync(join(import.meta.dirname, "diagram-corpus", name), "utf8");

const modelOf = async (source: string): Promise<DiagramModel> => {
	const answer = await read(source);

	if (!answer.ok) {
		throw new Error(`Mermaid refused it, line ${answer.line}: ${answer.message}\n${source}`);
	}

	return answer.value;
};

const beforeOf = async (source: string): Promise<Before> => {
	const model = await modelOf(source);
	const map = await statementMap(source, "type" in model ? model.type : model.family);

	expect(map.whole, source).toBe(true);

	return { source, map, model };
};

/** The lines of the source a change rewrites or takes away, as they were: a line only added to is none. */
const touchedLines = (source: string, changes: ReadonlyArray<Change>): Array<string> => {
	const lines: Array<{ text: string; from: number; to: number }> = [];
	let from = 0;

	for (const text of source.split("\n")) {
		lines.push({ text, from, to: from + text.length });
		from += text.length + 1;
	}

	// A line is touched where a change takes away or rewrites any of its text, or the line itself.
	const hit = (line: { readonly from: number; readonly to: number }) =>
		changes.some((change) => {
			if (change.from === change.to) {
				return change.from > line.from && change.from < line.to;
			}

			const start = Math.max(change.from, line.from);
			const end = Math.min(change.to, line.to + 1);

			return start < end && (start < line.to || line.from === line.to);
		});

	return lines.flatMap((line) => (hit(line) ? [line.text.trim()] : []));
};

interface Checked {
	readonly after: string;
	readonly says: string;
	readonly move: boolean;
	readonly model: DiagramModel;
	readonly touched: ReadonlyArray<string>;
}

/**
 * An edit patched into a source and held to spec §4.5's rule 2: Mermaid's parse of the patched
 * source is the editor's model after the edit (`edited`).
 */
const check = async (
	source: string,
	make: (model: DiagramModel) => DiagramEdit,
	drawn?: ReadonlyMap<string, DiagramPosition>,
): Promise<Checked> => {
	const before = await beforeOf(source);
	const edit = make(before.model);
	const result = patch(source, before.map, edit, drawn);

	if ("refused" in result) {
		throw new Error(`Refused: ${result.refused}\n${source}`);
	}

	const after = applyChanges(source, result.changes);
	const model = await modelOf(after);
	const expected = edited(before, edit);

	expect(
		sameDiagram(model, expected),
		`rule 2:\n${after}\nread ${JSON.stringify(model)}\nexpected ${JSON.stringify(expected)}`,
	).toBe(true);
	expect(await stylesLost(before, edit, after), `each arrow's linkStyle kept:\n${after}`).toEqual(
		[],
	);
	expect(
		await looksLost(before, edit, after),
		`each box's classes and styles kept:\n${after}`,
	).toEqual([]);
	expect(result.says.length).toBeLessThanOrEqual(140);

	return {
		after,
		says: result.says,
		move: result.move,
		model,
		touched: touchedLines(source, result.changes),
	};
};

const refusal = async (
	source: string,
	make: (model: DiagramModel) => DiagramEdit,
): Promise<string> => {
	const before = await beforeOf(source);
	const result = patch(source, before.map, make(before.model));

	return "refused" in result ? result.refused : "";
};

const canvas = (model: DiagramModel): CanvasModel => {
	if (model.family !== "canvas") {
		throw new Error(`A ${model.family} model.`);
	}

	return model;
};

const sequence = (model: DiagramModel): SequenceModel => {
	if (model.family !== "sequence") {
		throw new Error(`A ${model.family} model.`);
	}

	return model;
};

const gantt = (model: DiagramModel): GanttModel => {
	if (model.family !== "gantt") {
		throw new Error(`A ${model.family} model.`);
	}

	return model;
};

const chart = (model: DiagramModel): ChartModel => {
	if (model.family !== "chart") {
		throw new Error(`A ${model.family} model.`);
	}

	return model;
};

/** A box like one the model has, as an editor adds one: its outline, icon and kind, named anew. */
const like = (
	model: CanvasModel,
	id: string,
	name: string,
	extra: Partial<Box> = {},
): Omit<Box, "id"> => {
	const found = model.boxes.find((box) => box.id === id);

	if (found === undefined) {
		throw new Error(`No box ${id}.`);
	}

	const { id: _id, group: _group, second: _second, ...rest } = found;

	return { ...rest, lines: [], name, ...extra };
};

/** Every canvas row of spec §4.3, one case each, on one source a type. */
interface CanvasCase {
	readonly name: string;
	readonly edit: (model: CanvasModel) => DiagramEdit;
	/** The source's lines the edit rewrites or takes away, trimmed: every other line stays byte for byte. */
	readonly touches: ReadonlyArray<string>;
	/** What the patched source holds. */
	readonly holds?: ReadonlyArray<string>;
}

const runCases = (source: string, cases: ReadonlyArray<CanvasCase>) => {
	it.each(cases.map((each) => [each.name, each] as const))(
		"%s",
		async (_name, each) => {
			const done = await check(source, (model) => each.edit(canvas(model)));

			expect(done.touched).toEqual(each.touches);

			for (const text of each.holds ?? []) {
				expect(done.after).toContain(text);
			}
		},
		30_000,
	);
};

// ---------------------------------------------------------------------------------------------
// Board 1, the spec's golden.
// ---------------------------------------------------------------------------------------------

const BOARD_1 = [
	"flowchart LR",
	'  stripe["Stripe<br>Outside"]',
	'  webhooks["webhooks<br>Worker"]',
	'  ledger[("LEDGER<br>D1 database")]',
	'  retries["RETRIES<br>Queue · 2s → 64s"]',
	'  retrier["retrier<br>Worker"]',
	'  dead_letters["DEAD_LETTERS<br>R2 bucket"]',
	"  stripe -->|POST| webhooks",
	"  webhooks -->|apply| ledger",
	"  webhooks -->|on failure| retries",
	"  retries --> retrier",
	"  retrier -.->|retry apply| ledger",
	"  retrier -->|after 6 attempts| dead_letters",
	"",
].join("\n");

/** Spec §5.4's golden: board 1 as the person left it, the 692 bytes the agent reads. */
const BOARD_1_EDITED = [
	"---",
	"positions:",
	"  stripe: [0, 170]",
	"  webhooks: [250, 170]",
	"  ledger: [500, 0]",
	"  retries: [500, 170]",
	"  retrier: [750, 170]",
	"  dead_letters: [750, 350]",
	"  alert_on_call: [500, 350]",
	"---",
	"flowchart LR",
	'  stripe["Stripe<br>Outside"]',
	'  webhooks["webhooks<br>Worker"]',
	'  ledger[("LEDGER<br>D1 database")]',
	'  retries["RETRIES<br>Queue · 2s → 64s"]',
	'  retrier["retrier<br>Worker"]',
	'  dead_letters["DEAD_LETTERS<br>R2 bucket"]',
	'  alert_on_call["Alert on-call<br>Slack #billing-ops"]',
	"  stripe -->|POST| webhooks",
	"  webhooks -->|apply| ledger",
	"  webhooks -->|on failure| retries",
	"  retries --> retrier",
	"  retrier -.->|retry apply| ledger",
	"  retrier -->|after 6 attempts| dead_letters",
	"  dead_letters --> alert_on_call",
	"",
].join("\n");

const DRAWN_1 = new Map<string, DiagramPosition>([
	["stripe", { x: 0, y: 170 }],
	["webhooks", { x: 250, y: 170 }],
	["ledger", { x: 500, y: 0 }],
	["retries", { x: 500, y: 170 }],
	["retrier", { x: 750, y: 170 }],
	["dead_letters", { x: 750, y: 350 }],
]);

describe("board 1, edited as spec §5.4 shows", () => {
	it("is the golden, byte for byte: a box added where it was dropped, then an arrow to it", async () => {
		const first = await check(
			BOARD_1,
			(model) => ({
				kind: "add-box",
				model: canvas(model),
				box: like(canvas(model), "stripe", "Alert on-call", { second: "Slack #billing-ops" }),
				at: { x: 500, y: 350 },
			}),
			DRAWN_1,
		);

		expect(first.says).toBe("added box Alert on-call");
		expect(first.move).toBe(false);

		const second = await check(first.after, (model) => ({
			kind: "connect",
			model: canvas(model),
			arrow: { from: "dead_letters", to: "alert_on_call", stroke: "normal", kind: "arrow_point" },
		}));

		expect(second.after).toBe(BOARD_1_EDITED);
		expect(Buffer.byteLength(second.after)).toBe(692);
		expect(second.touched).toEqual([]);
	});

	it('quotes a new box\'s label where Mermaid needs it: "Retry (6)"', async () => {
		const done = await check(BOARD_1, (model) => ({
			kind: "add-box",
			model: canvas(model),
			box: like(canvas(model), "stripe", "Retry (6)"),
		}));

		expect(done.after).toContain('  retry_6["Retry (6)"]\n');
		expect(done.touched).toEqual([]);
	});
});

// ---------------------------------------------------------------------------------------------
// New ids.
// ---------------------------------------------------------------------------------------------

describe("a new box's id", () => {
	it("is its label as a slug, made unique: alert_on_call, then alert_on_call_2", async () => {
		const add = (model: DiagramModel): DiagramEdit => ({
			kind: "add-box",
			model: canvas(model),
			box: like(canvas(model), "stripe", "Alert on-call"),
		});

		const first = await check(BOARD_1, add);
		const second = await check(first.after, add);

		expect(
			canvas(second.model)
				.boxes.map((box) => box.id)
				.slice(-2),
		).toEqual(["alert_on_call", "alert_on_call_2"]);
	});

	it("takes no id a positions line from an earlier round gives", async () => {
		const source = `---\npositions:\n  alert_on_call: [10, 10]\n---\n${BOARD_1}`;
		const model = canvas(await modelOf(source));

		expect(newBoxId(source, model, "Alert on-call")).toBe("alert_on_call_2");

		const done = await check(source, (each) => ({
			kind: "add-box",
			model: canvas(each),
			box: like(canvas(each), "stripe", "Alert on-call"),
		}));

		expect(canvas(done.model).boxes.some((box) => box.id === "alert_on_call_2")).toBe(true);
	});

	it("takes no id the type's grammar reads as a keyword: a box named End is end_2", async () => {
		const done = await check(BOARD_1, (model) => ({
			kind: "add-box",
			model: canvas(model),
			box: like(canvas(model), "stripe", "End"),
		}));

		expect(done.after).toContain('  end_2["End"]\n');
		expect(newBoxId(BOARD_1, canvas(await modelOf(BOARD_1)), "subgraph")).toBe("subgraph_2");
	});
});

// ---------------------------------------------------------------------------------------------
// The canvas types, every row of §4.3.
// ---------------------------------------------------------------------------------------------

const FLOW = [
	"flowchart LR",
	"  %% the agent's own comment",
	'  stripe["Stripe<br>Outside"]',
	'  webhooks["webhooks<br>Worker"]',
	'  ledger[("LEDGER<br>D1 database")]',
	"  subgraph billing [Billing Worker]",
	'    retrier["retrier<br>Worker"]',
	"    dead[DEAD]",
	"  end",
	"  stripe -->|POST| webhooks",
	"  webhooks -->|apply| ledger & retrier",
	"  retrier --> dead",
	"  retrier -.->|retry| ledger --> audit",
	"  classDef store fill:#1c1d22",
	"  class ledger,dead store",
	"  style stripe fill:#f96",
	'  click webhooks "https://example.com"',
	"  linkStyle 0 stroke:#0a0",
	"  linkStyle 3,5 stroke:#f00",
	"",
].join("\n");

describe("a flowchart", () => {
	runCases(FLOW, [
		{
			name: "adds a box after the last box statement, at its indent",
			edit: (model) => ({
				kind: "add-box",
				model,
				box: like(model, "stripe", "Alert on-call", { second: "Slack #billing-ops" }),
			}),
			touches: [],
			holds: [
				'  ledger[("LEDGER<br>D1 database")]\n  alert_on_call["Alert on-call<br>Slack #billing-ops"]\n',
			],
		},
		{
			name: "adds a box in the group it is dropped in, in its block",
			edit: (model) => ({
				kind: "add-box",
				model,
				box: like(model, "dead", "Backoff", { group: "billing" }),
			}),
			touches: [],
			holds: ['    dead[DEAD]\n    backoff["Backoff"]\n  end'],
		},
		{
			name: "renames a box in the statement that gives its label, its second line kept",
			edit: (model) => ({
				kind: "rename-box",
				model,
				id: "ledger",
				name: "BOOKS",
				second: "D1 database",
			}),
			touches: ['ledger[("LEDGER<br>D1 database")]'],
			holds: ['  ledger[("BOOKS<br>D1 database")]'],
		},
		{
			name: "changes a box's second line",
			edit: (model) => ({
				kind: "rename-box",
				model,
				id: "webhooks",
				name: "webhooks",
				second: "Queue consumer",
			}),
			touches: ['webhooks["webhooks<br>Worker"]'],
			holds: ['  webhooks["webhooks<br>Queue consumer"]'],
		},
		{
			name: "gives a box no statement labels its label at its first mention",
			edit: (model) => ({ kind: "rename-box", model, id: "audit", name: "Audit log" }),
			touches: ["retrier -.->|retry| ledger --> audit"],
			holds: ['  retrier -.->|retry| ledger --> audit["Audit log"]'],
		},
		{
			name: "duplicates a box with a new id, after the last box statement, in the class it is in",
			edit: (model) => ({ kind: "duplicate-box", model, id: "ledger" }),
			touches: ["class ledger,dead store"],
			holds: ['  ledger_2[("LEDGER<br>D1 database")]\n', "  class ledger,ledger_2,dead store\n"],
		},
		{
			name: "deletes a box from every statement: its arrows, a chain's links, an & list, its class and its linkStyle",
			edit: (model) => ({ kind: "delete-box", model, id: "retrier" }),
			touches: [
				'retrier["retrier<br>Worker"]',
				"webhooks -->|apply| ledger & retrier",
				"retrier --> dead",
				"retrier -.->|retry| ledger --> audit",
				"linkStyle 3,5 stroke:#f00",
			],
			holds: [
				"  webhooks -->|apply| ledger\n",
				"  ledger --> audit\n",
				"  linkStyle 2 stroke:#f00\n",
			],
		},
		{
			name: "deletes a box from its style and its class list, renumbering the linkStyle lines after its arrows",
			edit: (model) => ({ kind: "delete-box", model, id: "stripe" }),
			touches: [
				'stripe["Stripe<br>Outside"]',
				"stripe -->|POST| webhooks",
				"style stripe fill:#f96",
				"linkStyle 0 stroke:#0a0",
				"linkStyle 3,5 stroke:#f00",
			],
			holds: ["  linkStyle 2,4 stroke:#f00\n"],
		},
		{
			name: "deletes a box from a class list that keeps the others",
			edit: (model) => ({ kind: "delete-box", model, id: "dead" }),
			touches: [
				"dead[DEAD]",
				"retrier --> dead",
				"class ledger,dead store",
				"linkStyle 3,5 stroke:#f00",
			],
			holds: ["  class ledger store\n", "  linkStyle 4 stroke:#f00\n"],
		},
		{
			name: "groups boxes in a new block after the last statement",
			edit: (model) => ({ kind: "group", model, ids: ["stripe", "webhooks"], name: "Edge" }),
			touches: [],
			holds: [
				"  linkStyle 3,5 stroke:#f00\n  subgraph edge [Edge]\n    stripe\n    webhooks\n  end\n",
			],
		},
		{
			name: "ungroups, the block's lines going and what was in it kept",
			edit: (model) => ({ kind: "ungroup", model, id: "billing" }),
			touches: ["subgraph billing [Billing Worker]", "end"],
		},
		{
			name: "moves a box into a group: the block gains a line naming it",
			edit: (model) => ({ kind: "regroup", model, id: "stripe", group: "billing" }),
			touches: [],
			holds: ["    dead[DEAD]\n    stripe\n  end"],
		},
		{
			name: "moves a box out of a group: the block loses its line",
			edit: (model) => ({ kind: "regroup", model, id: "dead" }),
			touches: ["dead[DEAD]"],
			holds: ["  end\n  dead[DEAD]\n"],
		},
		{
			name: "connects two boxes after the last arrow",
			edit: (model) => ({
				kind: "connect",
				model,
				arrow: { from: "stripe", to: "ledger", stroke: "normal", kind: "arrow_point" },
			}),
			touches: [],
			holds: ["  retrier -.->|retry| ledger --> audit\n  stripe --> ledger\n"],
		},
		{
			name: "relabels an arrow in its statement",
			edit: (model) => ({
				kind: "relabel-arrow",
				model,
				arrow: { from: "stripe", to: "webhooks", nth: 0 },
				label: "POST /hook",
			}),
			touches: ["stripe -->|POST| webhooks"],
			holds: ['  stripe -->|"POST /hook"| webhooks\n'],
		},
		{
			name: "relabels an arrow of an & list, the list printed an arrow a line",
			edit: (model) => ({
				kind: "relabel-arrow",
				model,
				arrow: { from: "webhooks", to: "ledger", nth: 0 },
				label: "pays in",
			}),
			touches: ["webhooks -->|apply| ledger & retrier"],
			holds: ["  webhooks -->|pays in| ledger\n  webhooks -->|apply| retrier\n"],
		},
		{
			name: "takes an arrow's label away",
			edit: (model) => ({
				kind: "relabel-arrow",
				model,
				arrow: { from: "stripe", to: "webhooks", nth: 0 },
			}),
			touches: ["stripe -->|POST| webhooks"],
			holds: ["  stripe --> webhooks\n"],
		},
		{
			name: "deletes an arrow, its linkStyle going and those after it renumbered",
			edit: (model) => ({
				kind: "delete-arrow",
				model,
				arrow: { from: "retrier", to: "dead", nth: 0 },
			}),
			touches: ["retrier --> dead", "linkStyle 3,5 stroke:#f00"],
			holds: ["  linkStyle 4 stroke:#f00\n"],
		},
		{
			name: "moves an arrow's end in its statement, which draws only it: its number and its linkStyle stay",
			edit: (model) => ({
				kind: "reconnect",
				model,
				arrow: { from: "stripe", to: "webhooks", nth: 0 },
				from: "stripe",
				to: "ledger",
			}),
			touches: ["stripe -->|POST| webhooks"],
			holds: [
				"  stripe -->|POST| ledger\n",
				"  linkStyle 0 stroke:#0a0\n",
				"  linkStyle 3,5 stroke:#f00\n",
			],
		},
		{
			name: "moves the end of an arrow of a chain: the chain is printed an arrow a line, where it was",
			edit: (model) => ({
				kind: "reconnect",
				model,
				arrow: { from: "retrier", to: "ledger", nth: 0 },
				from: "retrier",
				to: "dead",
			}),
			touches: ["retrier -.->|retry| ledger --> audit"],
			holds: ["  retrier -.->|retry| dead\n  ledger --> audit\n  classDef"],
		},
		{
			name: "deletes a box its click line names, and the line with it",
			edit: (model) => ({ kind: "delete-box", model, id: "webhooks" }),
			touches: [
				'webhooks["webhooks<br>Worker"]',
				"stripe -->|POST| webhooks",
				"webhooks -->|apply| ledger & retrier",
				'click webhooks "https://example.com"',
				"linkStyle 0 stroke:#0a0",
				"linkStyle 3,5 stroke:#f00",
			],
			holds: ["  linkStyle 0,2 stroke:#f00\n"],
		},
	]);

	it("moves a box's line in positions only, and says so", async () => {
		const source = `---\npositions:\n  stripe: [0, 170]\n  webhooks: [250, 170]\n---\n${FLOW}`;

		const done = await check(source, (model) => ({
			kind: "move-boxes",
			model: canvas(model),
			moved: new Map([["webhooks", { x: 260, y: 190 }]]),
		}));

		expect(done.touched).toEqual(["webhooks: [250, 170]"]);
		expect(done.after).toContain("  webhooks: [260, 190]\n");
		expect(done.move).toBe(true);
		expect(done.says).toBe("moved box webhooks");
	});

	it("places a box's copy where it is given, after the box's own line", async () => {
		const source = `---\npositions:\n  stripe: [0, 170]\n---\n${FLOW}`;

		const done = await check(source, (model) => ({
			kind: "duplicate-box",
			model: canvas(model),
			id: "stripe",
			at: { x: 240, y: 170 },
		}));

		expect(done.after).toContain("  stripe: [0, 170]\n  stripe_2: [240, 170]\n---");
	});
});

describe("a flowchart's subgraphs that give only a title (amendment 19)", () => {
	it("keep their ids when a subgraph is added before two of them", async () => {
		const source = [
			"flowchart LR",
			"  subgraph outer [Outer]",
			"    a",
			"    b",
			"  end",
			"  subgraph Billing Area",
			"    c",
			"  end",
			"  subgraph subGraph2 [Payments]",
			"    d",
			"  end",
			"",
		].join("\n");

		const before = canvas(await modelOf(source));

		expect(before.groups.map((group) => group.id).sort()).toEqual([
			"outer",
			"subGraph1",
			"subGraph2",
		]);

		const done = await check(source, (model) => ({
			kind: "group",
			model: canvas(model),
			ids: ["a"],
			name: "Inner",
		}));

		expect(
			canvas(done.model)
				.groups.map((group) => group.id)
				.sort(),
		).toEqual(["inner", "outer", "subGraph1", "subGraph2"]);
		expect(done.touched).toEqual(["subgraph Billing Area"]);
		expect(done.after).toContain('  subgraph subGraph1 ["Billing Area"]\n');
	});

	it("keep their ids when a subgraph before them is taken away", async () => {
		const source = [
			"flowchart LR",
			"  subgraph first [First]",
			"    a",
			"  end",
			"  subgraph Billing Area",
			"    c",
			"  end",
			"  subgraph subGraph1 [Payments]",
			"    d",
			"  end",
			"",
		].join("\n");

		// The written subGraph1 and the generated one collide: the source is one Mermaid reads with two
		// groups of one id, so take a source without the collision.
		const clean = source.replace("subGraph1 [Payments]", "payments [Payments]");

		const done = await check(clean, (model) => ({
			kind: "ungroup",
			model: canvas(model),
			id: "first",
		}));

		expect(done.after).toContain('  subgraph subGraph1 ["Billing Area"]\n');
	});
});

const CLASS = [
	"classDiagram",
	'  class Webhook["Web hook"] {',
	"    +String id",
	"    +apply() bool",
	"  }",
	"  class Ledger",
	"  Ledger : +post(amount) void",
	"  Webhook --> Ledger : apply",
	"  Webhook <|-- RetriedWebhook",
	"  Retrier ..> Ledger",
	"  namespace Billing {",
	"    class Retrier",
	"    class Refunder",
	"  }",
	"  style Ledger fill:#f96",
	'  cssClass "Ledger,Webhook" hot',
	'  note for Ledger "keeps every payment"',
	"",
].join("\n");

describe("a class diagram", () => {
	runCases(CLASS, [
		{
			name: "adds a class after the last class statement",
			edit: (model) => ({ kind: "add-box", model, box: like(model, "Ledger", "Refund") }),
			touches: [],
			holds: ['  Ledger : +post(amount) void\n  class refund["Refund"]\n'],
		},
		{
			name: "adds a class in a namespace",
			edit: (model) => ({
				kind: "add-box",
				model,
				box: like(model, "Ledger", "Backoff", { group: "Billing" }),
			}),
			touches: [],
			holds: ['    class Refunder\n    class backoff["Backoff"]\n  }'],
		},
		{
			name: "renames a class in its label",
			edit: (model) => ({ kind: "rename-box", model, id: "Webhook", name: "Hook (6)" }),
			touches: ['class Webhook["Web hook"] {'],
			holds: ['  class Webhook["Hook (6)"] {'],
		},
		{
			name: "gives a class only a relation names a statement of its own for its label",
			edit: (model) => ({ kind: "rename-box", model, id: "RetriedWebhook", name: "Retried" }),
			touches: [],
			holds: ['class RetriedWebhook["Retried"]'],
		},
		{
			name: "duplicates a class with its members, in the css class it is in",
			edit: (model) => ({ kind: "duplicate-box", model, id: "Webhook" }),
			touches: ['cssClass "Ledger,Webhook" hot'],
			holds: [
				'  class web_hook["Web hook"] {\n    +String id\n    +apply() bool\n  }',
				'cssClass "Ledger,Webhook,web_hook" hot',
			],
		},
		{
			name: "deletes a class from its relations, its member lines, its style, its css class and its note",
			edit: (model) => ({ kind: "delete-box", model, id: "Ledger" }),
			touches: [
				"class Ledger",
				"Ledger : +post(amount) void",
				"Webhook --> Ledger : apply",
				"Retrier ..> Ledger",
				"style Ledger fill:#f96",
				'cssClass "Ledger,Webhook" hot',
				'note for Ledger "keeps every payment"',
			],
			holds: ['  cssClass "Webhook" hot\n'],
		},
		{
			name: "groups classes in a new namespace after the last statement",
			edit: (model) => ({ kind: "group", model, ids: ["Ledger", "RetriedWebhook"], name: "Books" }),
			touches: [],
			holds: ["  namespace Books {\n    class Ledger\n    class RetriedWebhook\n  }\n"],
		},
		{
			name: "ungroups a namespace",
			edit: (model) => ({ kind: "ungroup", model, id: "Billing" }),
			touches: ["namespace Billing {", "}"],
		},
		{
			name: "moves a class into a namespace",
			edit: (model) => ({ kind: "regroup", model, id: "Ledger", group: "Billing" }),
			touches: [],
			holds: ["    class Refunder\n    class Ledger\n  }"],
		},
		{
			name: "moves a class out of a namespace",
			edit: (model) => ({ kind: "regroup", model, id: "Retrier" }),
			touches: ["class Retrier"],
			holds: ["  }\n  class Retrier\n"],
		},
		{
			name: "connects two classes after the last relation",
			edit: (model) => ({
				kind: "connect",
				model,
				arrow: { from: "Retrier", to: "Webhook", label: "retries", stroke: "normal", kind: "-->" },
			}),
			touches: [],
			holds: ["  Retrier ..> Ledger\n  Retrier --> Webhook : retries\n"],
		},
		{
			name: "relabels a relation",
			edit: (model) => ({
				kind: "relabel-arrow",
				model,
				arrow: { from: "Webhook", to: "Ledger", nth: 0 },
				label: "posts",
			}),
			touches: ["Webhook --> Ledger : apply"],
			holds: ["  Webhook --> Ledger : posts\n"],
		},
		{
			name: "deletes a relation",
			edit: (model) => ({
				kind: "delete-arrow",
				model,
				arrow: { from: "Webhook", to: "Ledger", nth: 0 },
			}),
			touches: ["Webhook --> Ledger : apply"],
		},
		{
			name: "edits a class's members in its block",
			edit: (model) => ({
				kind: "edit-lines",
				model,
				id: "Webhook",
				lines: ["+String id", "+int tries", "+apply() bool"],
			}),
			touches: ['class Webhook["Web hook"] {', "+String id", "+apply() bool", "}"],
			holds: [
				'  class Webhook["Web hook"] {\n    +String id\n    +int tries\n    +apply() bool\n  }',
			],
		},
		{
			name: "edits members written as lines of their own, in a block in their place",
			edit: (model) => ({
				kind: "edit-lines",
				model,
				id: "Ledger",
				lines: ["+post(amount) void", "+void(id) void"],
			}),
			touches: ["class Ledger", "Ledger : +post(amount) void"],
			holds: ["  class Ledger {\n    +post(amount) void\n    +void(id) void\n  }"],
		},
	]);
});

const STATE = [
	"stateDiagram-v2",
	"  [*] --> Received",
	'  state "Waiting for retry" as Waiting',
	"  Received --> Applied : apply",
	"  Received --> Waiting : on failure",
	"  state Retrying {",
	"    [*] --> Attempt",
	"    Attempt --> Backoff",
	"  }",
	"  Waiting --> Retrying",
	"  Retrying --> DeadLetter : after 6 attempts",
	"  Applied --> [*]",
	"  Received : signed",
	"  note right of Applied : done",
	"  class DeadLetter bad",
	"  classDef bad fill:#f00",
	"",
].join("\n");

describe("a state diagram", () => {
	runCases(STATE, [
		{
			name: "adds a state after the last state statement",
			edit: (model) => ({ kind: "add-box", model, box: like(model, "Waiting", "Paused (6)") }),
			touches: [],
			holds: ['  Received : signed\n  state "Paused (6)" as paused_6\n'],
		},
		{
			name: "adds a state in a composite state",
			edit: (model) => ({
				kind: "add-box",
				model,
				box: like(model, "Waiting", "Giving up", { group: "Retrying" }),
			}),
			touches: [],
			holds: ['    Attempt --> Backoff\n    state "Giving up" as giving_up\n  }'],
		},
		{
			name: 'renames a state in its `state "…" as`',
			edit: (model) => ({ kind: "rename-box", model, id: "Waiting", name: "Held" }),
			touches: ['state "Waiting for retry" as Waiting'],
			holds: ['  state "Held" as Waiting\n'],
		},
		{
			name: "gives a state only transitions name a statement of its own",
			edit: (model) => ({ kind: "rename-box", model, id: "Applied", name: "Applied once" }),
			touches: [],
			holds: ['state "Applied once" as Applied'],
		},
		{
			name: "duplicates a state with its descriptions",
			edit: (model) => ({ kind: "duplicate-box", model, id: "Waiting" }),
			touches: [],
			holds: ['state "Waiting for retry" as waiting_for_retry'],
		},
		{
			name: "deletes a state from its transitions and its note",
			edit: (model) => ({ kind: "delete-box", model, id: "Applied" }),
			touches: ["Received --> Applied : apply", "Applied --> [*]", "note right of Applied : done"],
		},
		{
			name: "deletes a state from its class line",
			edit: (model) => ({ kind: "delete-box", model, id: "DeadLetter" }),
			touches: ["Retrying --> DeadLetter : after 6 attempts", "class DeadLetter bad"],
		},
		{
			name: "groups states in a new composite state",
			edit: (model) => ({ kind: "group", model, ids: ["Applied", "DeadLetter"], name: "Done" }),
			touches: [],
			holds: ['  state "Done" as done {\n    Applied\n    DeadLetter\n  }\n'],
		},
		{
			name: "moves a state into a composite state",
			edit: (model) => ({ kind: "regroup", model, id: "DeadLetter", group: "Retrying" }),
			touches: [],
			holds: ["    Attempt --> Backoff\n    DeadLetter\n  }"],
		},
		{
			name: "moves a state out of a composite state, with the transition that names it there",
			edit: (model) => ({ kind: "regroup", model, id: "Backoff" }),
			touches: ["Attempt --> Backoff"],
			holds: ["  }\n  Attempt --> Backoff\n"],
		},
		{
			name: "connects two states after the last transition",
			edit: (model) => ({
				kind: "connect",
				model,
				arrow: { from: "DeadLetter", to: "[*]", stroke: "normal", kind: "transition" },
			}),
			touches: [],
			holds: ["  Applied --> [*]\n  DeadLetter --> [*]\n"],
		},
		{
			name: "relabels a transition",
			edit: (model) => ({
				kind: "relabel-arrow",
				model,
				arrow: { from: "Received", to: "Applied", nth: 0 },
				label: "apply #1; once",
			}),
			touches: ["Received --> Applied : apply"],
		},
		{
			name: "deletes a transition",
			edit: (model) => ({
				kind: "delete-arrow",
				model,
				arrow: { from: "Waiting", to: "Retrying", nth: 0 },
			}),
			touches: ["Waiting --> Retrying"],
		},
		{
			name: "edits a state's further descriptions",
			edit: (model) => ({
				kind: "edit-lines",
				model,
				id: "Received",
				lines: ["checked", "retried"],
			}),
			touches: [],
			holds: ["  Received : signed\n  Received : checked\n  Received : retried\n"],
		},
	]);

	it("keeps a composite state that transitions name, refusing to ungroup it", async () => {
		expect(
			await refusal(STATE, (model) => ({ kind: "ungroup", model: canvas(model), id: "Retrying" })),
		).toMatch(/keeps its frame/);
	});

	it("ungroups a composite state no transition names", async () => {
		const source =
			"stateDiagram-v2\n  state Retrying {\n    Attempt --> Backoff\n  }\n  Received --> Attempt\n";

		const done = await check(source, (model) => ({
			kind: "ungroup",
			model: canvas(model),
			id: "Retrying",
		}));

		expect(done.touched).toEqual(["state Retrying {", "}"]);
	});
});

const ER = [
	"erDiagram",
	"  CUSTOMER ||--o{ ORDER : places",
	"  ORDER ||--|{ LINE_ITEM : contains",
	"  CUSTOMER {",
	"    string name",
	"    string email PK",
	"  }",
	'  ORDER["Order"]',
	"  style ORDER fill:#f96",
	"",
].join("\n");

describe("an er diagram", () => {
	runCases(ER, [
		{
			name: "adds an entity after the last entity statement",
			edit: (model) => ({ kind: "add-box", model, box: like(model, "ORDER", "Refund") }),
			touches: [],
			holds: ['  ORDER["Order"]\n  refund["Refund"]\n'],
		},
		{
			name: "renames an entity in its block's statement, an alias added",
			edit: (model) => ({ kind: "rename-box", model, id: "CUSTOMER", name: "Customer (6)" }),
			touches: ["CUSTOMER {"],
			holds: ['  CUSTOMER["Customer (6)"] {\n'],
		},
		{
			name: "gives an entity only relationships name a statement of its own",
			edit: (model) => ({ kind: "rename-box", model, id: "LINE_ITEM", name: "Line item" }),
			touches: [],
			holds: ['LINE_ITEM["Line item"]'],
		},
		{
			name: "duplicates an entity with its attributes",
			edit: (model) => ({ kind: "duplicate-box", model, id: "CUSTOMER" }),
			touches: [],
			holds: ['  customer["CUSTOMER"] {\n    string name\n    string email PK\n  }'],
		},
		{
			name: "deletes an entity from its relationships, its alias and its style",
			edit: (model) => ({ kind: "delete-box", model, id: "ORDER" }),
			touches: [
				"CUSTOMER ||--o{ ORDER : places",
				"ORDER ||--|{ LINE_ITEM : contains",
				'ORDER["Order"]',
				"style ORDER fill:#f96",
			],
		},
		{
			name: "connects two entities after the last relationship",
			edit: (model) => ({
				kind: "connect",
				model,
				arrow: {
					from: "CUSTOMER",
					to: "LINE_ITEM",
					label: "reviews",
					stroke: "normal",
					kind: "||--o{",
				},
			}),
			touches: [],
			holds: ['  ORDER ||--|{ LINE_ITEM : contains\n  CUSTOMER ||--o{ LINE_ITEM : "reviews"\n'],
		},
		{
			name: "relabels a relationship",
			edit: (model) => ({
				kind: "relabel-arrow",
				model,
				arrow: { from: "CUSTOMER", to: "ORDER", nth: 0 },
				label: "to",
			}),
			touches: ["CUSTOMER ||--o{ ORDER : places"],
			holds: ['  CUSTOMER ||--o{ ORDER : "to"\n'],
		},
		{
			name: "deletes a relationship, an entity it alone named kept",
			edit: (model) => ({
				kind: "delete-arrow",
				model,
				arrow: { from: "ORDER", to: "LINE_ITEM", nth: 0 },
			}),
			touches: ["ORDER ||--|{ LINE_ITEM : contains"],
			holds: ["  LINE_ITEM\n"],
		},
		{
			name: "edits an entity's attributes in its block",
			edit: (model) => ({
				kind: "edit-lines",
				model,
				id: "CUSTOMER",
				lines: ["string name", "string email PK", 'int age "in years"'],
			}),
			touches: ["CUSTOMER {", "string name", "string email PK", "}"],
			holds: ['    int age "in years"\n'],
		},
	]);

	it("refuses a group: er has none", async () => {
		expect(
			await refusal(ER, (model) => ({
				kind: "group",
				model: canvas(model),
				ids: ["ORDER"],
				name: "Sales",
			})),
		).toMatch(/no groups/);
	});
});

const ARCHITECTURE = [
	"architecture-beta",
	"  group api(cloud)[Billing]",
	"  service webhooks(server)[webhooks] in api",
	"  service ledger(database)[LEDGER] in api",
	"  service stripe(internet)[Stripe]",
	"  junction hub in api",
	"  stripe:R --> L:webhooks",
	"  webhooks:R -[apply]-> L:ledger",
	"  webhooks:B --> T:hub",
	"",
].join("\n");

describe("an architecture diagram", () => {
	runCases(ARCHITECTURE, [
		{
			name: "adds a service in a group after the last service",
			edit: (model) => ({
				kind: "add-box",
				model,
				box: like(model, "ledger", "Queue", { group: "api" }),
			}),
			touches: [],
			holds: ["  junction hub in api\n  service queue(database)[Queue] in api\n"],
		},
		{
			name: "renames a service",
			edit: (model) => ({ kind: "rename-box", model, id: "ledger", name: "BOOKS" }),
			touches: ["service ledger(database)[LEDGER] in api"],
			holds: ["  service ledger(database)[BOOKS] in api\n"],
		},
		{
			name: "duplicates a service",
			edit: (model) => ({ kind: "duplicate-box", model, id: "stripe" }),
			touches: [],
			holds: ["  service stripe_2(internet)[Stripe]\n"],
		},
		{
			name: "deletes a service and its edges",
			edit: (model) => ({ kind: "delete-box", model, id: "webhooks" }),
			touches: [
				"service webhooks(server)[webhooks] in api",
				"stripe:R --> L:webhooks",
				"webhooks:R -[apply]-> L:ledger",
				"webhooks:B --> T:hub",
			],
		},
		{
			name: "groups a service in a new group",
			edit: (model) => ({ kind: "group", model, ids: ["stripe"], name: "Outside" }),
			touches: ["service stripe(internet)[Stripe]"],
			holds: [
				"  group api(cloud)[Billing]\n  group outside[Outside]\n",
				"  service stripe(internet)[Stripe] in outside\n",
			],
		},
		{
			name: "ungroups, its services and junctions taken out of it",
			edit: (model) => ({ kind: "ungroup", model, id: "api" }),
			touches: [
				"group api(cloud)[Billing]",
				"service webhooks(server)[webhooks] in api",
				"service ledger(database)[LEDGER] in api",
				"junction hub in api",
			],
		},
		{
			name: "moves a service into a group",
			edit: (model) => ({ kind: "regroup", model, id: "stripe", group: "api" }),
			touches: ["service stripe(internet)[Stripe]"],
			holds: ["  service stripe(internet)[Stripe] in api\n"],
		},
		{
			name: "moves a service out of a group",
			edit: (model) => ({ kind: "regroup", model, id: "ledger" }),
			touches: ["service ledger(database)[LEDGER] in api"],
			holds: ["  service ledger(database)[LEDGER]\n"],
		},
		{
			name: "connects two services after the last edge",
			edit: (model) => ({
				kind: "connect",
				model,
				arrow: {
					from: "stripe",
					to: "ledger",
					stroke: "normal",
					kind: "-->",
					sides: { from: "B", to: "T" },
				},
			}),
			touches: [],
			holds: ["  webhooks:B --> T:hub\n  stripe:B --> T:ledger\n"],
		},
		{
			name: "relabels an edge with a title",
			edit: (model) => ({
				kind: "relabel-arrow",
				model,
				arrow: { from: "webhooks", to: "ledger", nth: 0 },
				label: "posts",
			}),
			touches: ["webhooks:R -[apply]-> L:ledger"],
			holds: ["  webhooks:R -[posts]-> L:ledger\n"],
		},
		{
			name: "deletes an edge",
			edit: (model) => ({
				kind: "delete-arrow",
				model,
				arrow: { from: "webhooks", to: "hub", nth: 0 },
			}),
			touches: ["webhooks:B --> T:hub"],
		},
	]);
});

const C4 = [
	"C4Container",
	"  title Billing",
	'  Person(customer, "Customer", "Pays")',
	'  System_Boundary(billing, "Billing") {',
	'    Container(api, "API", "Hono", "Takes payments")',
	'    Boundary(storage, "Storage") {',
	'      ContainerDb(ledger, "LEDGER", "D1", "Keeps every payment")',
	"    }",
	"  }",
	'  System_Ext(stripe, "Stripe", "Payments")',
	'  Rel(customer, api, "Uses", "HTTPS")',
	'  BiRel(stripe, api, "POSTs webhooks")',
	'  Rel(api, ledger, "Applies")',
	'  UpdateElementStyle(stripe, $bgColor="grey")',
	'  UpdateRelStyle(stripe, api, $textColor="red")',
	"",
].join("\n");

describe("a c4 diagram", () => {
	runCases(C4, [
		{
			name: "adds an element in its boundary",
			edit: (model) => ({
				kind: "add-box",
				model,
				box: like(model, "api", "Queue", { lines: ["SQS"] }),
			}),
			touches: [],
			holds: ['  System_Ext(stripe, "Stripe", "Payments")\n  Container(queue, "Queue", "SQS")\n'],
		},
		{
			name: "renames an element and its description",
			edit: (model) => ({
				kind: "rename-box",
				model,
				id: "api",
				name: "API (6)",
				second: "Takes every payment",
			}),
			touches: ['Container(api, "API", "Hono", "Takes payments")'],
			holds: ['    Container(api, "API (6)", "Hono", "Takes every payment")\n'],
		},
		{
			name: "duplicates an element in its boundary",
			edit: (model) => ({ kind: "duplicate-box", model, id: "ledger" }),
			touches: [],
			holds: ['      ContainerDb(ledger_2, "LEDGER", "D1", "Keeps every payment")\n'],
		},
		{
			name: "deletes an element from its relations and its styles",
			edit: (model) => ({ kind: "delete-box", model, id: "stripe" }),
			touches: [
				'System_Ext(stripe, "Stripe", "Payments")',
				'BiRel(stripe, api, "POSTs webhooks")',
				'UpdateElementStyle(stripe, $bgColor="grey")',
				'UpdateRelStyle(stripe, api, $textColor="red")',
			],
		},
		{
			name: "groups an element in a new boundary, its statement moved into it",
			edit: (model) => ({ kind: "group", model, ids: ["customer"], name: "People" }),
			touches: ['Person(customer, "Customer", "Pays")'],
			holds: ['  Boundary(people, "People") {\n    Person(customer, "Customer", "Pays")\n  }\n'],
		},
		{
			name: "ungroups a boundary",
			edit: (model) => ({ kind: "ungroup", model, id: "storage" }),
			touches: ['Boundary(storage, "Storage") {', "}"],
		},
		{
			name: "moves an element out of its boundary",
			edit: (model) => ({ kind: "regroup", model, id: "api" }),
			touches: ['Container(api, "API", "Hono", "Takes payments")'],
			holds: ['  }\n  Container(api, "API", "Hono", "Takes payments")\n'],
		},
		{
			name: "moves an element into a boundary",
			edit: (model) => ({ kind: "regroup", model, id: "customer", group: "billing" }),
			touches: ['Person(customer, "Customer", "Pays")'],
			holds: ['    }\n    Person(customer, "Customer", "Pays")\n  }'],
		},
		{
			name: "connects two elements after the last relation",
			edit: (model) => ({
				kind: "connect",
				model,
				arrow: { from: "customer", to: "ledger", label: "Reads", stroke: "normal", kind: "rel" },
			}),
			touches: [],
			holds: ['  Rel(api, ledger, "Applies")\n  Rel(customer, ledger, "Reads")\n'],
		},
		{
			name: "relabels a relation",
			edit: (model) => ({
				kind: "relabel-arrow",
				model,
				arrow: { from: "api", to: "ledger", nth: 0 },
				label: "Writes",
			}),
			touches: ['Rel(api, ledger, "Applies")'],
			holds: ['  Rel(api, ledger, "Writes")\n'],
		},
		{
			name: "deletes a relation, and its style with it",
			edit: (model) => ({
				kind: "delete-arrow",
				model,
				arrow: { from: "stripe", to: "api", nth: 0 },
			}),
			touches: [
				'BiRel(stripe, api, "POSTs webhooks")',
				'UpdateRelStyle(stripe, api, $textColor="red")',
			],
		},
		{
			name: "edits an element's technology",
			edit: (model) => ({ kind: "edit-lines", model, id: "api", lines: ["Hono on Workers"] }),
			touches: ['Container(api, "API", "Hono", "Takes payments")'],
			holds: ['    Container(api, "API", "Hono on Workers", "Takes payments")\n'],
		},
	]);
});

describe("flowchart-elk and swimlane", () => {
	describe("flowchart-elk", () => {
		runCases(corpus("flowchart-elk.mmd"), [
			{
				name: "adds a box",
				edit: (model) => ({ kind: "add-box", model, box: like(model, "c", "Retry later") }),
				touches: [],
			},
			{
				name: "renames a box",
				edit: (model) => ({ kind: "rename-box", model, id: "d", name: "Dead (6)" }),
				touches: ["b -->|no| d[Dead letters]"],
			},
			{
				name: "deletes a box",
				edit: (model) => ({ kind: "delete-box", model, id: "c" }),
				touches: ["b -->|yes| c[Queue]"],
			},
			{
				name: "groups boxes",
				edit: (model) => ({ kind: "group", model, ids: ["c", "d"], name: "Ends" }),
				touches: [],
			},
			{
				name: "connects",
				edit: (model) => ({
					kind: "connect",
					model,
					arrow: { from: "c", to: "a", stroke: "dotted", kind: "arrow_point" },
				}),
				touches: [],
			},
		]);
	});

	describe("swimlane", () => {
		runCases(corpus("swimlane.mmd"), [
			{
				name: "adds a box in a lane",
				edit: (model) => ({
					kind: "add-box",
					model,
					box: like(model, "a", "Sign it", { group: "Stripe" }),
				}),
				touches: [],
			},
			{
				name: "moves a box to another lane",
				edit: (model) => ({ kind: "regroup", model, id: "a", group: "Billing" }),
				touches: ["a[Send webhook]"],
			},
			{
				name: "relabels an arrow",
				edit: (model) => ({
					kind: "relabel-arrow",
					model,
					arrow: { from: "b", to: "c", nth: 0 },
					label: "fails",
				}),
				touches: ["b[Apply] --> c[Retry]"],
			},
			{
				name: "deletes an arrow",
				edit: (model) => ({ kind: "delete-arrow", model, arrow: { from: "a", to: "b", nth: 0 } }),
				touches: ["a --> b"],
			},
		]);
	});
});

describe("patches the writers leave (amendments 12 and 18)", () => {
	it("refuses to duplicate a lollipop's interface, which only its relation declares, saying so", async () => {
		const source = "classDiagram\n  class Port\n  Port --() IPay\n";

		expect(
			await refusal(source, (model) => ({
				kind: "duplicate-box",
				model: canvas(model),
				id: "IPay",
			})),
		).toMatch(/lollipop/);
	});

	it("deletes a lollipop's interface with its relation, the class kept", async () => {
		const source = "classDiagram\n  Port --() IPay\n  Port --> Ledger\n";

		const done = await check(source, (model) => ({
			kind: "delete-box",
			model: canvas(model),
			id: "IPay",
		}));

		expect(done.touched).toEqual(["Port --() IPay"]);
	});

	it("refuses to leave a namespace or a boundary empty, which Mermaid refuses", async () => {
		expect(
			await refusal("classDiagram\n  namespace A {\n    class X\n  }\n  class Y\n", (model) => ({
				kind: "regroup",
				model: canvas(model),
				id: "X",
			})),
		).toMatch(/empty/);
	});

	it("moves a class with its block from one namespace to another", async () => {
		const source =
			"classDiagram\n  namespace A {\n    class X {\n      +int n\n    }\n    class W\n  }\n  namespace B {\n    class Y\n  }\n";

		const done = await check(source, (model) => ({
			kind: "regroup",
			model: canvas(model),
			id: "X",
			group: "B",
		}));

		expect(done.after).toContain("    class Y\n    class X {\n      +int n\n    }\n  }");
	});
});

// ---------------------------------------------------------------------------------------------
// Sequence.
// ---------------------------------------------------------------------------------------------

describe("a sequence diagram", () => {
	const AGENT = corpus("agent-sequence.mmd");
	const PLAIN = corpus("sequence.mmd");

	it("moves a row into a block", async () => {
		const done = await check(PLAIN, (model) => ({
			kind: "move-row",
			model: sequence(model),
			from: 0,
			to: 2,
		}));

		expect(done.after).toContain("  alt failed\n    S->>W: POST /webhook\n    W-)S: 500\n  end");
		expect(done.touched).toEqual(["S->>W: POST /webhook"]);
		expect(done.says).toBe("moved row 1 to row 3");
	});

	it("moves a row out of a block", async () => {
		const done = await check(PLAIN, (model) => ({
			kind: "move-row",
			model: sequence(model),
			from: 3,
			to: 5,
		}));

		expect(done.after).toContain(
			"  Note over W,L: retried with backoff\n  W-)S: 500\n  L-->>W: ok",
		);
	});

	it("reorders the participants, their lines before the first row", async () => {
		const done = await check(PLAIN, (model) => ({
			kind: "order-columns",
			model: sequence(model),
			order: ["L", "S", "W"],
		}));

		expect(done.after).toContain(
			"  participant L as LEDGER\n  participant S as Stripe\n  participant W as webhooks\n  S->>W",
		);
	});

	it("reorders participants only messages imply, each given a line", async () => {
		const source = "sequenceDiagram\n  A->>B: hi\n  B->>C: there\n";

		const done = await check(source, (model) => ({
			kind: "order-columns",
			model: sequence(model),
			order: ["C", "B", "A"],
		}));

		expect(done.after).toBe(
			"sequenceDiagram\n  participant C\n  participant B\n  participant A\n  A->>B: hi\n  B->>C: there\n",
		);
	});

	it("changes a message's from and to", async () => {
		const done = await check(PLAIN, (model) => ({
			kind: "retarget",
			model: sequence(model),
			row: 1,
			from: "L",
			to: "S",
		}));

		expect(done.touched).toEqual(["W->>L: apply"]);
		expect(done.after).toContain("  L->>S: apply\n");
	});

	it("edits a row's text", async () => {
		const done = await check(AGENT, (model) => ({
			kind: "edit-row",
			model: sequence(model),
			row: 1,
			text: "POST /pay; #2",
		}));

		expect(done.touched).toEqual(["B->>W: POST /pay"]);
	});

	it("adds a message and a note", async () => {
		await check(PLAIN, (model) => ({
			kind: "add-message",
			model: sequence(model),
			at: 2,
			message: { from: "W", to: "S", text: "202", arrow: "-->>" },
		}));
		await check(PLAIN, (model) => ({
			kind: "add-note",
			model: sequence(model),
			at: 0,
			note: { over: ["S"], placement: "left of", text: "Stripe sends" },
		}));
	});

	it("adds a participant, last, and renames one", async () => {
		const added = await check(PLAIN, (model) => ({
			kind: "add-participant",
			model: sequence(model),
			name: "Dead letters",
		}));

		expect(added.after.endsWith("  participant dead_letters as Dead letters\n")).toBe(true);

		const renamed = await check(PLAIN, (model) => ({
			kind: "rename-participant",
			model: sequence(model),
			id: "W",
			alias: "webhooks (6)",
		}));

		expect(renamed.touched).toEqual(["participant W as webhooks"]);
	});

	it("renames a participant only its rows name after the first of them, so the order stays", async () => {
		const source = "sequenceDiagram\n  A->>B: hi\n  B->>A: there\n";

		const done = await check(source, (model) => ({
			kind: "rename-participant",
			model: sequence(model),
			id: "B",
			alias: "Bob",
		}));

		expect(done.after).toBe(
			"sequenceDiagram\n  A->>B: hi\n  participant B as Bob\n  B->>A: there\n",
		);
	});

	it("duplicates and deletes a row", async () => {
		const duplicated = await check(AGENT, (model) => ({
			kind: "duplicate-row",
			model: sequence(model),
			row: 0,
		}));

		expect(duplicated.after).toContain("  U->>B: Pay\n  U->>B: Pay\n");

		const deleted = await check(AGENT, (model) => ({
			kind: "delete-row",
			model: sequence(model),
			row: 2,
		}));

		expect(deleted.touched).toEqual(["Note right of W: validates the signature"]);
	});

	it("deletes a block's lines, what was in it kept", async () => {
		const done = await check(PLAIN, (model) => ({
			kind: "delete-row",
			model: sequence(model),
			row: 2,
		}));

		expect(done.touched).toEqual(["alt failed", "end"]);
	});

	it("deletes a participant with every row that names it", async () => {
		const done = await check(PLAIN, (model) => ({
			kind: "delete-participant",
			model: sequence(model),
			id: "L",
		}));

		expect(done.touched).toEqual([
			"participant L as LEDGER",
			"W->>L: apply",
			"Note over W,L: retried with backoff",
			"L-->>W: ok",
		]);
	});

	it("refuses to move a block's own lines alone", async () => {
		expect(
			await refusal(PLAIN, (model) => ({
				kind: "move-row",
				model: sequence(model),
				from: 2,
				to: 0,
			})),
		).toMatch(/message or a note/);
	});
});

// ---------------------------------------------------------------------------------------------
// Gantt.
// ---------------------------------------------------------------------------------------------

describe("a gantt chart", () => {
	const PLAIN = corpus("gantt.mmd");
	const AGENT = corpus("agent-gantt.mmd");

	it("drags a bar: its start as a date, its length kept, what follows it moved on", async () => {
		const done = await check(PLAIN, (model) => ({
			kind: "move-start",
			model: gantt(model),
			id: "s1",
			start: "2026-12-03",
		}));

		expect(done.touched).toEqual(["Contract :s1, 2026-12-01, 2d"]);
		expect(done.after).toContain("  Contract :s1, 2026-12-03, 2d\n");
		expect(done.says).toBe("moved bar Contract");
		expect(gantt(done.model).sections[1]?.tasks[1]).toMatchObject({
			id: "u2",
			start: "2026-12-08",
			end: "2026-12-10",
		});
	});

	it("drags a bar that starts after another: it gains a date", async () => {
		const done = await check(AGENT, (model) => ({
			kind: "move-start",
			model: gantt(model),
			id: "u1",
			start: "2026-12-14",
		}));

		expect(done.after).toContain("  Canvas read only    :u1, 2026-12-14, 2d\n");
	});

	it("drags an end, as a length where the task has one, over the days it doesn't exclude", async () => {
		const done = await check(AGENT, (model) => ({
			kind: "move-end",
			model: gantt(model),
			id: "s1",
			end: "2026-12-08",
		}));

		expect(done.after).toContain("  Contract            :done, s1, 2026-12-01, 5d\n");
	});

	it("drags an end given as a date", async () => {
		const source =
			"gantt\n  dateFormat YYYY-MM-DD\n  section A\n  One :a1, 2026-12-01, 2026-12-04\n";

		const done = await check(source, (model) => ({
			kind: "move-end",
			model: gantt(model),
			id: "a1",
			end: "2026-12-06",
		}));

		expect(done.after).toContain("  One :a1, 2026-12-01, 2026-12-06\n");
	});

	it("moves a task to another section", async () => {
		const done = await check(PLAIN, (model) => ({
			kind: "move-task",
			model: gantt(model),
			id: "u2",
			section: 0,
			at: 1,
		}));

		expect(done.after).toContain("  Contract :s1, 2026-12-01, 2d\n  Editing :u2, after u1, 2d\n");
		expect(done.says).toBe("moved Editing to Server");
	});

	it("renames a task and a section", async () => {
		const task = await check(PLAIN, (model) => ({
			kind: "rename-task",
			model: gantt(model),
			id: "s1",
			name: "Contract #1; first",
		}));

		expect(task.touched).toEqual(["Contract :s1, 2026-12-01, 2d"]);

		const section = await check(PLAIN, (model) => ({
			kind: "rename-section",
			model: gantt(model),
			section: 1,
			name: "Inbox",
		}));

		expect(section.touched).toEqual(["section UI"]);
	});

	it("adds a task: New task :t5, its date, 1d", async () => {
		const done = await check(PLAIN, (model) => ({
			kind: "add-task",
			model: gantt(model),
			section: 1,
			name: "New task",
			start: "2026-12-09",
			duration: "1d",
		}));

		expect(done.after).toContain("  Editing :u2, after u1, 2d\n  New task :t5, 2026-12-09, 1d\n");
		expect(done.touched).toEqual([]);
	});

	it("duplicates and deletes a task", async () => {
		const duplicated = await check(PLAIN, (model) => ({
			kind: "duplicate-task",
			model: gantt(model),
			id: "u2",
		}));

		expect(duplicated.after).toContain("  Editing :t5, after u1, 2d\n");

		const deleted = await check(PLAIN, (model) => ({
			kind: "delete-task",
			model: gantt(model),
			id: "u2",
		}));

		expect(deleted.touched).toEqual(["Editing :u2, after u1, 2d"]);
	});

	it("refuses to delete a task another starts after", async () => {
		expect(
			await refusal(PLAIN, (model) => ({ kind: "delete-task", model: gantt(model), id: "s1" })),
		).toMatch(/starts after/);
	});

	describe("a task another ends `until` (N6)", () => {
		const UNTIL =
			"gantt\n  dateFormat YYYY-MM-DD\n  section S\n  First :a1, 2024-01-05, 3d\n  Second :a2, 2024-01-01, until a1\n  Third :a3, 2024-01-02, 2d\n";

		it("refuses to delete the task another ends at, as one another starts after", async () => {
			expect(
				await refusal(UNTIL, (model) => ({ kind: "delete-task", model: gantt(model), id: "a1" })),
			).toBe("Another task ends when First starts: change it first.");
		});

		it("drags the task's start, the other's end moving with it", async () => {
			const done = await check(UNTIL, (model) => ({
				kind: "move-start",
				model: gantt(model),
				id: "a1",
				start: "2024-01-08",
			}));

			expect(done.touched).toEqual(["First :a1, 2024-01-05, 3d"]);
		});

		it("drags the start of the task that ends until another, its length kept as its duration (U6-R13)", async () => {
			const done = await check(UNTIL, (model) => ({
				kind: "move-start",
				model: gantt(model),
				id: "a2",
				start: "2024-01-08",
			}));

			expect(done.after).toContain("  Second :a2, 2024-01-08, 4d\n");

			const second = gantt(done.model).sections[0]?.tasks.find((task) => task.id === "a2");

			expect([second?.start, second?.end]).toEqual(["2024-01-08", "2024-01-12"]);
		});

		it.each([
			["no excluded days (N16)", ""],
			["weekends excluded, its hours kept (N15)", "  excludes weekends\n"],
		])(
			"drags a timed until bar's start, its length kept to the hour: %s",
			async (_name, excludes) => {
				const done = await check(
					`gantt\n  dateFormat YYYY-MM-DD HH:mm\n${excludes}  section S\n  First :a1, 2024-01-05 12:00, 1d\n  Second :a2, 2024-01-04 00:00, until a1\n`,
					(model) => ({ kind: "move-start", model: gantt(model), id: "a2", start: "2024-01-05" }),
				);

				expect(done.after).toContain("  Second :a2, 2024-01-05 00:00, 36h\n");
			},
		);

		it("drags a timed end onto a weekend the chart excludes, which Mermaid moves past it", async () => {
			const done = await check(
				"gantt\n  dateFormat YYYY-MM-DD HH:mm\n  excludes weekends\n  section S\n  First :a1, 2024-01-05 12:00, 1d\n  Second :a2, 2024-01-04 00:00, until a1\n",
				(model) => ({ kind: "move-end", model: gantt(model), id: "a2", end: "2024-01-06T12:00" }),
			);

			expect(done.after).toContain("  Second :a2, 2024-01-04 00:00, 2024-01-06 12:00\n");
		});

		it("drags the start of a bar drawn ending before it starts, its end date moved with it", async () => {
			const done = await check(
				"gantt\n  dateFormat YYYY-MM-DD\n  section S\n  First :a1, 2024-01-05, 3d\n  Late :a4, 2024-01-06, until a1\n",
				(model) => ({ kind: "move-start", model: gantt(model), id: "a4", start: "2024-01-07" }),
			);

			expect(done.after).toContain("  Late :a4, 2024-01-07, 2024-01-06\n");
		});

		it.each([
			[
				"until",
				"gantt\n  dateFormat YYYY-MM-DD\n  section S\n  First :a1, 2024-01-05, 3d\n  Second :a2, 2024-01-01, until a1 a3\n  Third :a3, 2024-01-03, 1d\n",
				"2024-01-02",
			],
			[
				"after",
				"gantt\n  dateFormat YYYY-MM-DD\n  section S\n  First :a1, 2024-01-01, 2d\n  Second :a2, after a1 a3, 1d\n  Third :a3, 2024-01-02, 5d\n",
				"2024-01-03",
			],
		])(
			"reads %s naming a task written later as Mermaid's one pass does (N11)",
			async (_name, source, start) => {
				await check(source, (model) => ({
					kind: "move-start",
					model: gantt(model),
					id: "a3",
					start,
				}));
			},
		);

		it("drags its end, which is then a date", async () => {
			const done = await check(UNTIL, (model) => ({
				kind: "move-end",
				model: gantt(model),
				id: "a2",
				end: "2024-01-04",
			}));

			expect(done.after).toContain("  Second :a2, 2024-01-01, 2024-01-04\n");
		});

		it("duplicates it, until and all", async () => {
			const done = await check(UNTIL, (model) => ({
				kind: "duplicate-task",
				model: gantt(model),
				id: "a2",
			}));

			expect(done.after).toContain(
				"  Second :a2, 2024-01-01, until a1\n  Second :t4, 2024-01-01, until a1\n",
			);
		});
	});

	it("reads a task's after field for the id as written, not as a pattern", () => {
		expect(startsAfter("Next :n1, after ab1, 1d", "a.1")).toBe(false);
		expect(startsAfter("Next :n1, after ab1 a.1, 1d", "a.1")).toBe(true);
		expect(startsAfter("Next :n1, after a.1, 1d", "a.1")).toBe(true);
		expect(startsAfter("after a.1 :n1, 2026-12-01, 1d", "a.1")).toBe(false);
	});

	it.each([
		[
			"another task's id the deleted one's would match as a pattern (ab1 for a.1)",
			"after ab1 cleanup",
		],
		["the deleted task's id in a name, not after `after`", "after a.1 cleanup"],
	])(
		"deletes a task the next follows with no start of its own, though its line holds %s",
		async (_name, next) => {
			const source = `gantt\n  dateFormat YYYY-MM-DD\n  section S\n  Zero :z1, 2026-11-28, 1d\n  First :a.1, 2026-12-01, 2d\n  ${next} :1d\n`;

			const done = await check(source, (model) => ({
				kind: "delete-task",
				model: gantt(model),
				id: "a.1",
			}));

			expect(done.touched).toEqual(["First :a.1, 2026-12-01, 2d"]);
		},
		30_000,
	);

	it("reads inclusiveEndDates from the source, in any case, and writes an end date the day before Mermaid's", async () => {
		expect(inclusiveEndDates("gantt\n  InclusiveEndDates\n")).toBe(true);
		expect(inclusiveEndDates("gantt\n  inclusiveEndDates\n")).toBe(true);
		expect(inclusiveEndDates("gantt\n  title inclusiveEndDates\n")).toBe(false);

		const source =
			"gantt\n  dateFormat YYYY-MM-DD\n  INCLUSIVEENDDATES\n  section A\n  One :a1, 2026-12-01, 2026-12-04\n";

		const done = await check(source, (model) => ({
			kind: "move-start",
			model: gantt(model),
			id: "a1",
			start: "2026-12-02",
		}));

		expect(done.after).toContain("  One :a1, 2026-12-02, 2026-12-05\n");
	});
});

// ---------------------------------------------------------------------------------------------
// Charts.
// ---------------------------------------------------------------------------------------------

/** A number, a label, a row added and one taken away, on each chart type's corpus source. */
const CHARTS: ReadonlyArray<readonly [string, string, ChartModel["rows"][number]]> = [
	["pie", "pie.mmd", { label: "Lost (6)", values: [2] }],
	["xychart", "xychart.mmd", { label: "", values: ["bar", 5, 6, 7] }],
	["quadrantChart", "quadrantChart.mmd", { label: 'Fix "it" #7; now', values: [0.7, 0.8] }],
	["sankey", "sankey.mmd", { label: "Dead letters", values: ["Archive", 3] }],
	["radar", "radar.mmd", { label: "Plan C", values: [2, 2, 2] }],
	["treemap", "treemap.mmd", { label: "Other / Guides", values: [5] }],
	["packet", "packet.mmd", { label: "Ack", values: [64, 95] }],
	["journey", "journey.mmd", { label: "Retry", values: [2, "Stripe", "Checkout"] }],
	["venn", "venn.mmd", { label: "C", values: [4, "Alerts"] }],
	["wardley", "wardley.mmd", { label: "Retrier", values: [0.5, 0.6] }],
];

describe("a chart", () => {
	it.each(CHARTS)(
		"%s: changes a number and a label, adds a row and takes one away",
		async (type, file, row) => {
			const source = corpus(file);
			const model = chart(await modelOf(source));
			const last = model.rows.length - 1;
			// A packet's fields run on from one another: its last field's last bit is the one free to change.
			const at = type === "packet" ? last : 0;

			const number =
				type === "packet"
					? 1
					: (model.rows[0]?.values.findIndex((value) => Predicate.isNumber(value)) ?? -1);

			const changed = await check(source, (each) => ({
				kind: "set-cell",
				model: chart(each),
				row: at,
				column: number,
				value: type === "wardley" || type === "quadrantChart" ? 0.25 : type === "packet" ? 70 : 9,
			}));

			expect(changed.touched).toHaveLength(1);

			if (type !== "venn" && type !== "sankey") {
				const relabelled = await check(source, (each) => ({
					kind: "set-cell",
					model: chart(each),
					row: 0,
					column: "label",
					value: type === "treemap" ? "Billing / Hooks" : "Renamed (6)",
				}));

				expect(relabelled.touched).toHaveLength(1);
			}

			const added = await check(source, (each) => ({ kind: "add-row", model: chart(each), row }));

			expect(added.touched).toEqual([]);

			// A packet's fields and a venn's overlaps hang on the rows before them: the last row is free to go.
			const deleted = await check(source, (each) => ({
				kind: "delete-row",
				model: chart(each),
				row: type === "packet" || type === "venn" ? last : 0,
			}));

			expect(deleted.touched).toHaveLength(1);
		},
		30_000,
	);

	it("changes an xychart's range on its y axis, and gives it one where it has none", async () => {
		const done = await check(corpus("xychart.mmd"), (model) => ({
			kind: "set-range",
			model: chart(model),
			min: 0,
			max: 60,
		}));

		expect(done.touched).toEqual(['y-axis "Retries" 0 --> 100']);
		expect(done.after).toContain('  y-axis "Retries" 0 --> 60\n');

		const bare = "xychart\n  x-axis [a, b]\n  bar [1, 2]\n";

		const given = await check(bare, (model) => ({
			kind: "set-range",
			model: chart(model),
			min: 0,
			max: 10,
		}));

		expect(given.after).toBe("xychart\n  x-axis [a, b]\n  y-axis 0 --> 10\n  bar [1, 2]\n");
	});

	it("says what changed, plainly: changed Apr for retries", async () => {
		const source = "xychart\n  x-axis [Mar, Apr]\n  y-axis 0 --> 100\n  bar retries [1, 2]\n";

		const done = await check(source, (model) => ({
			kind: "set-cell",
			model: chart(model),
			row: 0,
			column: 2,
			value: 5,
		}));

		expect(done.says).toBe("changed Apr for retries");
	});
});

// ---------------------------------------------------------------------------------------------
// What the model doesn't hold, kept byte for byte by a patch to its statement (task-U2-report.md's list).
// ---------------------------------------------------------------------------------------------

interface Kept {
	readonly name: string;
	readonly source: string;
	readonly edit: (model: DiagramModel) => DiagramEdit;
	/** The text the patched source still holds as written. */
	readonly kept: ReadonlyArray<string>;
}

/** A box renamed, its second line kept. */
const renameFirst =
	(id: string, name: string) =>
	(model: DiagramModel): DiagramEdit => {
		const second = canvas(model).boxes.find((box) => box.id === id)?.second;

		return second === undefined
			? { kind: "rename-box", model: canvas(model), id, name }
			: { kind: "rename-box", model: canvas(model), id, name, second };
	};

const relabel =
	(from: string, to: string, label: string) =>
	(model: DiagramModel): DiagramEdit => ({
		kind: "relabel-arrow",
		model: canvas(model),
		arrow: { from, to, nth: 0 },
		label,
	});

const KEPT: ReadonlyArray<Kept> = [
	{
		name: "every family: title, accTitle and accDescr",
		source:
			'pie title Retries\n  accTitle: Retries\n  accDescr: By outcome\n  "A" : 1\n  "B" : 2\n',
		edit: (model) => ({ kind: "set-cell", model: chart(model), row: 0, column: 0, value: 3 }),
		kept: ["pie title Retries", "accTitle: Retries", "accDescr: By outcome"],
	},
	{
		name: "every family: comments, a directive and front matter",
		source:
			'---\ntitle: Board\nconfig:\n  theme: dark\ndisplayMode: compact\n---\n%%{init: {"flowchart": {"curve": "linear"}}}%%\nflowchart LR\n  %% why\n  a[A] --> b[B]\n',
		edit: renameFirst("a", "Start"),
		kept: [
			"title: Board",
			"config:\n  theme: dark",
			"displayMode: compact",
			'%%{init: {"flowchart": {"curve": "linear"}}}%%',
			"%% why",
		],
	},
	{
		name: "canvas: classDef, class, style, :::name and click",
		source:
			'flowchart LR\n  a[A]:::hot --> b[B]\n  classDef hot fill:#f96\n  class b hot\n  style a stroke:#333\n  click a "https://x.test" "tip"\n',
		edit: renameFirst("a", "Start"),
		kept: [
			":::hot",
			"classDef hot fill:#f96",
			"class b hot",
			"style a stroke:#333",
			'click a "https://x.test" "tip"',
		],
	},
	{
		name: "flowchart: an edge's length",
		source: "flowchart LR\n  a --->|go| b\n",
		edit: relabel("a", "b", "stop"),
		kept: ["--->"],
	},
	{
		name: "flowchart: an edge's id and its @{ animate }",
		source: "flowchart LR\n  a e1@-->|go| b\n  e1@{ animate: true }\n",
		edit: relabel("a", "b", "stop"),
		kept: ["e1@-->", "e1@{ animate: true }"],
	},
	{
		name: "flowchart: an edge's @{ curve }",
		source: "flowchart LR\n  a e1@--> b\n  e1@{ curve: linear }\n",
		edit: relabel("a", "b", "stop"),
		kept: ["e1@{ curve: linear }"],
	},
	{
		name: "flowchart: linkStyle",
		source: "flowchart LR\n  a --> b\n  b --> c\n  linkStyle 1 stroke:#f00\n",
		edit: relabel("a", "b", "go"),
		kept: ["linkStyle 1 stroke:#f00"],
	},
	{
		name: "flowchart: a box's w, h and constraint",
		source: 'flowchart LR\n  a@{ shape: rect, label: "A", w: 80, h: 40, constraint: on }\n',
		edit: renameFirst("a", "Start"),
		kept: ["w: 80", "h: 40", "constraint: on"],
	},
	{
		name: "flowchart: an icon box's pos",
		source:
			'flowchart LR\n  a@{ icon: "fa:user", form: "square", label: "A", pos: "b" } --> b[B]\n',
		edit: renameFirst("a", "Start"),
		kept: ['label: "Start", pos: "b" }'],
	},
	{
		name: "flowchart: a markdown label",
		source: 'flowchart LR\n  a["`**A**`"] --> b\n',
		edit: relabel("a", "b", "go"),
		kept: ['a["`**A**`"]'],
	},
	{
		name: "flowchart: a subgraph's direction",
		source: "flowchart LR\n  subgraph s [S]\n    direction TB\n    a\n  end\n",
		edit: (model) => ({
			kind: "add-box",
			model: canvas(model),
			box: like(canvas(model), "a", "B", { group: "s" }),
		}),
		kept: ["direction TB"],
	},
	{
		name: "class: generics",
		source: "classDiagram\n  class Gen~T~\n  Gen~T~ --> Other\n",
		edit: relabel("Gen", "Other", "makes"),
		kept: ["class Gen~T~", "Gen~T~ --> Other"],
	},
	{
		name: "class: notes and annotations after the first",
		source:
			'classDiagram\n  class A {\n    <<interface>>\n    <<service>>\n  }\n  A --> B\n  note for A "why"\n  note "all"\n',
		edit: relabel("A", "B", "uses"),
		kept: ["<<service>>", 'note for A "why"', 'note "all"'],
	},
	{
		name: "class: a lollipop",
		source: "classDiagram\n  class Port\n  Port --() IPay\n  Port --> Ledger\n",
		edit: relabel("Port", "Ledger", "posts"),
		kept: ["Port --() IPay"],
	},
	{
		name: "class: the order of members against methods",
		source: "classDiagram\n  class A {\n    +run() void\n    +int n\n  }\n  A --> B\n",
		edit: relabel("A", "B", "uses"),
		kept: ["    +run() void\n    +int n"],
	},
	{
		name: "state: notes and a composite's direction",
		source:
			"stateDiagram-v2\n  state P {\n    direction LR\n    a --> b\n  }\n  note right of P : why\n  P --> c\n",
		edit: relabel("P", "c", "done"),
		kept: ["direction LR", "note right of P : why"],
	},
	{
		name: "architecture: a group's icon",
		source: "architecture-beta\n  group api(cloud)[API]\n  service a(server)[A] in api\n",
		edit: renameFirst("a", "Alpha"),
		kept: ["group api(cloud)[API]"],
	},
	{
		name: "c4: the diagram's type, a boundary's type and a $tags",
		source: 'C4Container\n  Enterprise_Boundary(b, "B", $tags="x") {\n    Person(a, "A")\n  }\n',
		edit: renameFirst("a", "Alpha"),
		kept: ["C4Container", 'Enterprise_Boundary(b, "B", $tags="x") {'],
	},
	{
		name: "c4: a deployment node's type and description",
		source:
			'C4Deployment\n  Deployment_Node(n, "Node", "Ubuntu", "Runs it") {\n    Container(a, "A", "Go")\n  }\n',
		edit: renameFirst("a", "Alpha"),
		kept: ['Deployment_Node(n, "Node", "Ubuntu", "Runs it") {'],
	},
	{
		name: "c4: an element's $sprite, $tags and $link, and its styles",
		source:
			'C4Context\n  Person(a, "A", "D", $sprite="p", $tags="t", $link="l")\n  System(b, "B")\n  Rel(a, b, "Uses", "HTTPS", $tags="r")\n  UpdateElementStyle(a, $bgColor="grey")\n  UpdateRelStyle(a, b, $textColor="red")\n  UpdateLayoutConfig($c4ShapeInRow="3")\n',
		edit: renameFirst("a", "Alpha"),
		kept: [
			'$sprite="p", $tags="t", $link="l"',
			'Rel(a, b, "Uses", "HTTPS", $tags="r")',
			'UpdateElementStyle(a, $bgColor="grey")',
			'UpdateRelStyle(a, b, $textColor="red")',
			'UpdateLayoutConfig($c4ShapeInRow="3")',
		],
	},
	{
		name: "c4: a relation's technology and description, and RelIndex",
		source:
			'C4Context\n  Person(a, "A")\n  System(b, "B")\n  RelIndex(1, a, b, "Uses", "HTTPS", "Every day")\n',
		edit: relabel("a", "b", "Reads"),
		kept: ["RelIndex(1, a, b,", '"HTTPS", "Every day")'],
	},
	{
		name: "sequence: autonumber, activations, create and destroy",
		source:
			"sequenceDiagram\n  autonumber 10 5\n  A->>+B: hi\n  activate A\n  create participant C\n  B->>C: make\n  destroy C\n  B->>C: end\n  deactivate A\n  B-->>-A: done\n",
		edit: (model) => ({ kind: "edit-row", model: sequence(model), row: 0, text: "hello" }),
		kept: [
			"autonumber 10 5",
			"A->>+B: hello",
			"activate A",
			"create participant C",
			"destroy C",
			"deactivate A",
			"B-->>-A: done",
		],
	},
	{
		name: "sequence: a box's colour, a participant's links and :wrap:",
		source:
			'sequenceDiagram\n  box rgb(1, 2, 3) Clients\n    participant A\n  end\n  participant B\n  link A: Home @ https://x.test\n  links B: {"Docs": "https://y.test"}\n  A->>B: wrap:a long line\n  B->>A: nowrap:back\n',
		edit: (model) => ({ kind: "edit-row", model: sequence(model), row: 0, text: "short" }),
		kept: [
			"box rgb(1, 2, 3) Clients",
			"link A: Home @ https://x.test",
			'links B: {"Docs": "https://y.test"}',
			"A->>B: wrap:short",
			"B->>A: nowrap:back",
		],
	},
	{
		name: "sequence: details on a participant",
		source:
			'sequenceDiagram\n  participant A as Alice\n  properties A: {"class": "x"}\n  A->>A: hi\n',
		edit: (model) => ({
			kind: "rename-participant",
			model: sequence(model),
			id: "A",
			alias: "Ann",
		}),
		kept: ['properties A: {"class": "x"}'],
	},
	{
		name: "gantt: until, includes, weekday, tickInterval, todayMarker, weekend and click",
		source:
			'gantt\n  dateFormat YYYY-MM-DD\n  excludes weekends\n  includes 2026-12-05\n  weekday monday\n  weekend friday\n  tickInterval 1day\n  todayMarker off\n  section S\n  One :a1, 2026-12-01, 2d\n  Two :a2, after a1, until a1\n  click a1 href "https://x.test"\n',
		edit: (model) => ({ kind: "rename-task", model: gantt(model), id: "a1", name: "First" }),
		kept: [
			"includes 2026-12-05",
			"weekday monday",
			"weekend friday",
			"tickInterval 1day",
			"todayMarker off",
			"until a1",
			'click a1 href "https://x.test"',
		],
	},
	{
		name: "gantt: inclusiveEndDates",
		source:
			"gantt\n  dateFormat YYYY-MM-DD\n  inclusiveEndDates\n  section S\n  One :a1, 2026-12-01, 2026-12-03\n",
		edit: (model) => ({ kind: "rename-task", model: gantt(model), id: "a1", name: "First" }),
		kept: ["inclusiveEndDates", "2026-12-03"],
	},
	{
		name: "pie: showData",
		source: corpus("agent-pie.mmd"),
		edit: (model) => ({ kind: "set-cell", model: chart(model), row: 0, column: 0, value: 80 }),
		kept: ["pie showData"],
	},
	{
		name: "xychart: horizontal, axis titles and the range given",
		source: 'xychart horizontal\n  x-axis "Day" [a, b]\n  y-axis "Count" 0 --> 10\n  bar [1, 2]\n',
		edit: (model) => ({ kind: "set-cell", model: chart(model), row: 0, column: 1, value: 3 }),
		kept: ["xychart horizontal", 'x-axis "Day" [a, b]', 'y-axis "Count" 0 --> 10'],
	},
	{
		name: "quadrant: its axes and quadrants, and a point's class and styles",
		source:
			"quadrantChart\n  x-axis Low --> High\n  y-axis Few --> Many\n  quadrant-1 Grow\n  Point A:::hot: [0.3, 0.6] radius: 10, color: #ff0000\n  Point B: [0.4, 0.2]\n  classDef hot color:#f00\n",
		edit: (model) => ({ kind: "set-cell", model: chart(model), row: 0, column: 0, value: 0.35 }),
		kept: [
			"x-axis Low --> High",
			"quadrant-1 Grow",
			":::hot",
			"radius: 10, color: #ff0000",
			"classDef hot color:#f00",
		],
	},
	{
		name: "radar: axis and curve ids, and its options",
		source:
			'radar-beta\n  axis a["Speed"], b["Cost"], c["Safety"]\n  curve x["Plan A"]{1, 2, 3}\n  max 5\n  ticks 5\n  showLegend true\n',
		edit: (model) => ({ kind: "set-cell", model: chart(model), row: 0, column: 0, value: 4 }),
		kept: [
			'axis a["Speed"], b["Cost"], c["Safety"]',
			'curve x["Plan A"]',
			"max 5",
			"ticks 5",
			"showLegend true",
		],
	},
	{
		name: "treemap: a leaf's class",
		source:
			'treemap-beta\n"Billing"\n    "Webhooks": 30:::hot\n    "Ledger": 50\nclassDef hot fill:#f96\n',
		edit: (model) => ({ kind: "set-cell", model: chart(model), row: 0, column: 0, value: 31 }),
		kept: [":::hot", "classDef hot fill:#f96"],
	},
	{
		name: "journey: a section with no tasks",
		source: "journey\n  section Empty\n  section Checkout\n    Pay: 3: Me\n",
		edit: (model) => ({ kind: "set-cell", model: chart(model), row: 0, column: 0, value: 4 }),
		kept: ["section Empty"],
	},
	{
		name: "venn: text items and style lines",
		source: 'venn-beta\n  set A["Hooks"]: 10\n    text "x"\n  set B: 6\n  style A fill:#f96\n',
		edit: (model) => ({ kind: "set-cell", model: chart(model), row: 1, column: 0, value: 7 }),
		kept: ['    text "x"', "style A fill:#f96"],
	},
	{
		name: "wardley: anchors, pipelines, links, notes and the rest",
		source:
			'wardley-beta\n  title Billing\n  anchor User [0.95, 0.9]\n  component Ledger [0.4, 0.8] label [10, 5] inertia\n  component Hook [0.6, 0.3] (build)\n  pipeline Ledger {\n    component Book [0.5]\n  }\n  User -> Ledger\n  note "why" [0.3, 0.3]\n  evolve Hook 0.9\n',
		edit: (model) => ({ kind: "set-cell", model: chart(model), row: 1, column: 0, value: 0.65 }),
		kept: [
			"anchor User [0.95, 0.9]",
			"label [10, 5] inertia",
			"(build)",
			"pipeline Ledger {\n    component Book [0.5]\n  }",
			"User -> Ledger",
			'note "why" [0.3, 0.3]',
			"evolve Hook 0.9",
		],
	},
	{
		name: "positions from an earlier round",
		source: corpus("agent-positions.mmd"),
		edit: renameFirst("ledger", "BOOKS"),
		kept: ["  stripe: [0, 170]\n  webhooks: [250, 170]\n  ledger: [500, 90]\n"],
	},
	{
		name: "a style line ending in an entity's `;` (amendment 6)",
		source: "flowchart LR\n  a[A] --> b[B]\n  style a fill:#f96;\n  style b color:#fff\n",
		edit: renameFirst("a", "Start"),
		kept: ["  style a fill:#f96;\n"],
	},
];

describe("what the model doesn't hold, kept by a patch to its statement", () => {
	it.each(KEPT.map((each) => [each.name, each] as const))(
		"%s",
		async (_name, each) => {
			const done = await check(each.source, each.edit);

			for (const text of each.kept) {
				expect(done.after, text).toContain(text);
			}
		},
		30_000,
	);
});

describe("what can't be patched", () => {
	it("is refused for a source the map can't account for, which is edited as text", async () => {
		const source = "flowchart LR\n  a --> b\n  style z fill:#f00\n";
		const model = canvas(await modelOf(source));
		const map = await statementMap(source, "flowchart-v2");

		expect(map.whole).toBe(false);
		expect(patch(source, map, { kind: "rename-box", model, id: "a", name: "A" })).toEqual({
			refused: "Edit this diagram in its source: the drawing can't tell which line says what.",
		});
	});

	it("is refused, naming why, where a writer can't print the edit", async () => {
		expect(
			await refusal(BOARD_1, (model) => ({
				kind: "rename-box",
				model: canvas(model),
				id: "stripe",
				name: "two\nlines",
			})),
		).toMatch(/line break/);
	});
});

// ---------------------------------------------------------------------------------------------
// The U6 review's findings: each a probe of the review, as a case.
// ---------------------------------------------------------------------------------------------

describe("a sequence whose participants only its rows name (I1, ruling U6-R5)", () => {
	const IMPLIED = "sequenceDiagram\n  A->>B: one\n  C->>A: two\n  B->>C: three\n";
	const DECLARED = "  participant A\n  participant B\n  participant C\n";

	it.each([
		[
			"moves a row to the top",
			(model: SequenceModel): DiagramEdit => ({ kind: "move-row", model, from: 2, to: 0 }),
			`sequenceDiagram\n${DECLARED}  B->>C: three\n  A->>B: one\n  C->>A: two\n`,
		],
		[
			"deletes the first row",
			(model: SequenceModel): DiagramEdit => ({ kind: "delete-row", model, row: 0 }),
			`sequenceDiagram\n${DECLARED}  C->>A: two\n  B->>C: three\n`,
		],
		[
			"adds a message at the top",
			(model: SequenceModel): DiagramEdit => ({
				kind: "add-message",
				model,
				at: 0,
				message: { from: "C", to: "B", text: "first", arrow: "->>" },
			}),
			`sequenceDiagram\n${DECLARED}  C->>B: first\n  A->>B: one\n  C->>A: two\n  B->>C: three\n`,
		],
		[
			"changes the first row's ends",
			(model: SequenceModel): DiagramEdit => ({
				kind: "retarget",
				model,
				row: 0,
				from: "C",
				to: "B",
			}),
			`sequenceDiagram\n${DECLARED}  C->>B: one\n  C->>A: two\n  B->>C: three\n`,
		],
		[
			"adds a note at the top",
			(model: SequenceModel): DiagramEdit => ({
				kind: "add-note",
				model,
				at: 0,
				note: { over: ["C"], placement: "right of", text: "n" },
			}),
			`sequenceDiagram\n${DECLARED}  Note right of C: n\n  A->>B: one\n  C->>A: two\n  B->>C: three\n`,
		],
	])(
		"%s: the participants are declared in their order before the first row",
		async (_name, make, expected) => {
			const done = await check(IMPLIED, (model) => make(sequence(model)));

			expect(done.after).toBe(expected);
		},
		30_000,
	);

	it("declares nothing where the edit keeps the order", async () => {
		const done = await check(IMPLIED, (model) => ({
			kind: "move-row",
			model: sequence(model),
			from: 2,
			to: 1,
		}));

		expect(done.after).toBe("sequenceDiagram\n  A->>B: one\n  B->>C: three\n  C->>A: two\n");
	});

	it("declares only those no line declares before the first row", async () => {
		const done = await check(
			"sequenceDiagram\n  participant A\n  A->>B: one\n  A->>C: two\n",
			(model) => ({ kind: "move-row", model: sequence(model), from: 1, to: 0 }),
		);

		expect(done.after).toBe(
			"sequenceDiagram\n  participant A\n  participant B\n  participant C\n  A->>C: two\n  A->>B: one\n",
		);
	});

	it("keeps the order when a row moves out of a loop to the top", async () => {
		const done = await check(
			"sequenceDiagram\n  A->>B: one\n  loop Every minute\n    B->>A: two\n  end\n  A->>B: three\n",
			(model) => ({ kind: "move-row", model: sequence(model), from: 2, to: 0 }),
		);

		expect(done.after).toContain("  participant A\n  participant B\n  B->>A: two\n");
	});

	it("keeps the order when a participant goes with its rows", async () => {
		const done = await check(
			"sequenceDiagram\n  A->>B: one\n  C->>D: two\n  B->>C: three\n",
			(model) => ({ kind: "delete-participant", model: sequence(model), id: "A" }),
		);

		expect(done.after).toBe(
			"sequenceDiagram\n  participant B\n  participant C\n  participant D\n  C->>D: two\n  B->>C: three\n",
		);
	});
});

describe("a sequence edit beside a block's end (I2)", () => {
	const PLAIN = corpus("sequence.mmd");

	it("adds a message just after the end", async () => {
		const done = await check(PLAIN, (model) => ({
			kind: "add-message",
			model: sequence(model),
			at: 5,
			message: { from: "W", to: "S", text: "202", arrow: "-->>" },
		}));

		expect(done.after).toContain("  end\n  W-->>S: 202\n  Note over W,L");
	});

	it("adds a note just after the end", async () => {
		const done = await check(PLAIN, (model) => ({
			kind: "add-note",
			model: sequence(model),
			at: 5,
			note: { over: ["S"], placement: "left of", text: "done" },
		}));

		expect(done.after).toContain("  end\n  Note left of S: done\n");
	});

	it("moves a row to just after the end", async () => {
		const done = await check(PLAIN, (model) => ({
			kind: "move-row",
			model: sequence(model),
			from: 0,
			to: 4,
		}));

		expect(done.after).toContain("  end\n  S->>W: POST /webhook\n  Note over W,L");
	});

	it("deletes the block by its end, what was in it kept", async () => {
		const done = await check(PLAIN, (model) => ({
			kind: "delete-row",
			model: sequence(model),
			row: 4,
		}));

		expect(done.touched).toEqual(["alt failed", "end"]);
	});
});

describe("an arrow's end moved (I3, ruling U6-R2)", () => {
	it("moves board 1's last arrow in its statement", async () => {
		const done = await check(BOARD_1, (model) => ({
			kind: "reconnect",
			model: canvas(model),
			arrow: { from: "retrier", to: "dead_letters", nth: 0 },
			from: "retrier",
			to: "ledger",
		}));

		expect(done.touched).toEqual(["retrier -->|after 6 attempts| dead_letters"]);
		expect(done.after).toContain("  retrier -->|after 6 attempts| ledger\n");
	});

	it("keeps the arrow's own linkStyle, and its number", async () => {
		const done = await check(
			"flowchart LR\n  a -.->|retry| b\n  b --> c\n  linkStyle 0 stroke:#f00\n",
			(model) => ({
				kind: "reconnect",
				model: canvas(model),
				arrow: { from: "a", to: "b", nth: 0 },
				from: "a",
				to: "c",
			}),
		);

		expect(done.after).toBe(
			"flowchart LR\n  a -.->|retry| c\n  b --> c\n  linkStyle 0 stroke:#f00\n",
		);
	});

	it("keeps the box it leaves, from its own text, where nothing else declares it", async () => {
		const done = await check("flowchart LR\n  a --> b[B]:::hot\n  c\n", (model) => ({
			kind: "reconnect",
			model: canvas(model),
			arrow: { from: "a", to: "b", nth: 0 },
			from: "a",
			to: "c",
		}));

		expect(done.after).toBe("flowchart LR\n  a --> c\n  b[B]:::hot\n  c\n");
	});

	it("keeps an edge's id, and its own properties", async () => {
		const done = await check(
			"flowchart LR\n  c[C]\n  a e1@--> b\n  e1@{ animate: true }\n",
			(model) => ({
				kind: "reconnect",
				model: canvas(model),
				arrow: { from: "a", to: "b", nth: 0 },
				from: "a",
				to: "c",
			}),
		);

		expect(done.after).toBe("flowchart LR\n  c[C]\n  a e1@--> c\n  b\n  e1@{ animate: true }\n");
	});

	it.each([
		[
			"a class diagram's relation, its cardinalities and label kept",
			'classDiagram\n  A "1" --> "*" B : has\n  class C\n',
			{ from: "A", to: "B" },
			{ from: "A", to: "C" },
			'classDiagram\n  A "1" --> "*" C : has\n  class B\n  class C\n',
		],
		[
			"a state diagram's transition, its label kept",
			"stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy : go\n  Done\n",
			{ from: "Idle", to: "Busy" },
			{ from: "Idle", to: "Done" },
			"stateDiagram-v2\n  [*] --> Idle\n  Idle --> Done : go\n  Busy\n  Done\n",
		],
		[
			"an er diagram's last relationship",
			"erDiagram\n  A ||--o{ B : has\n  C {\n    string id\n  }\n  B ||--|{ C : holds\n",
			{ from: "B", to: "C" },
			{ from: "B", to: "A" },
			"erDiagram\n  A ||--o{ B : has\n  C {\n    string id\n  }\n  B ||--|{ A : holds\n",
		],
		[
			"an architecture diagram's last edge, its sides kept",
			"architecture-beta\n  service a(server)[A]\n  service b(server)[B]\n  service c(server)[C]\n  a:R --> L:b\n",
			{ from: "a", to: "b" },
			{ from: "a", to: "c" },
			"architecture-beta\n  service a(server)[A]\n  service b(server)[B]\n  service c(server)[C]\n  a:R --> L:c\n",
		],
		[
			"a c4 relation, its technology kept, and its style following it",
			'C4Context\n  Person(a, "A")\n  System(b, "B")\n  System(c, "C")\n  Rel(a, b, "Uses", "HTTPS")\n  UpdateRelStyle(a, b, $textColor="red")\n',
			{ from: "a", to: "b" },
			{ from: "a", to: "c" },
			'C4Context\n  Person(a, "A")\n  System(b, "B")\n  System(c, "C")\n  Rel(a, c, "Uses", "HTTPS")\n  UpdateRelStyle(a, c, $textColor="red")\n',
		],
	])("moves %s in place", async (_name, source, was, now, expected) => {
		const done = await check(source, (model) => ({
			kind: "reconnect",
			model: canvas(model),
			arrow: { ...was, nth: 0 },
			...now,
		}));

		expect(done.after).toBe(expected);
	});
});

describe("an edge's id and a participant's lines, which name what an edit takes away (I4)", () => {
	const EDGE = "flowchart LR\n  a --> c\n  a e1@--> b\n  e1@{ animate: true }\n";

	it("takes an edge's own properties away with the edge", async () => {
		const done = await check(EDGE, (model) => ({
			kind: "delete-arrow",
			model: canvas(model),
			arrow: { from: "a", to: "b", nth: 0 },
		}));

		expect(done.after).toBe("flowchart LR\n  a --> c\n  b\n");
	});

	it("takes an edge's own properties away with the box it ends at", async () => {
		const done = await check(EDGE, (model) => ({
			kind: "delete-box",
			model: canvas(model),
			id: "b",
		}));

		expect(done.after).toBe("flowchart LR\n  a --> c\n");
	});

	it("keeps an edge's id where its chain is printed again", async () => {
		const done = await check(
			"flowchart LR\n  a e1@--> b --> c\n  e1@{ animate: true }\n",
			(model) => ({
				kind: "delete-arrow",
				model: canvas(model),
				arrow: { from: "b", to: "c", nth: 0 },
			}),
		);

		expect(done.after).toBe("flowchart LR\n  a e1@--> b\n  c\n  e1@{ animate: true }\n");
	});

	it("takes a participant's link, links and properties lines away with it", async () => {
		const done = await check(
			'sequenceDiagram\n  participant A as Alice\n  participant B\n  link A: Home @ https://x.test\n  links A: {"Docs": "https://y.test"}\n  properties A: {"class": "x"}\n  A->>B: hi\n  B->>B: self\n',
			(model) => ({ kind: "delete-participant", model: sequence(model), id: "A" }),
		);

		expect(done.after).toBe("sequenceDiagram\n  participant B\n  B->>B: self\n");
	});
});

describe("linkStyle once an arrow's statement moves (I6, ruling U6-R4)", () => {
	it("numbers the arrows again by their new order when a box moves out of its group", async () => {
		const done = await check(
			"flowchart LR\n  subgraph s [S]\n    a --> b\n    b --> e\n  end\n  linkStyle 0 stroke:#f00\n",
			(model) => ({ kind: "regroup", model: canvas(model), id: "a" }),
		);

		expect(done.after).toBe(
			"flowchart LR\n  subgraph s [S]\n    b --> e\n  end\n  a --> b\n  linkStyle 1 stroke:#f00\n",
		);
	});
});

describe("a state's lines (I7)", () => {
	it("refuses a line with a line break, in the state writer's words", async () => {
		expect(
			await refusal("stateDiagram-v2\n  Idle --> Busy\n  Busy : working\n", (model) => ({
				kind: "edit-lines",
				model: canvas(model),
				id: "Busy",
				lines: ["one\nTwo --> Three"],
			})),
		).toMatch(/stateDiagram label can't hold a line break/);
	});
});

describe("what an edit says (M2, N4)", () => {
	it("is cut at 140 characters, however long the names", async () => {
		const [a, b, c] = ["A", "B", "C"].map((letter) => letter.repeat(60));

		const done = await check(`flowchart LR\n  a[${a}] --> b[${b}]\n  c[${c}]\n`, (model) => ({
			kind: "reconnect",
			model: canvas(model),
			arrow: { from: "a", to: "b", nth: 0 },
			from: "c",
			to: "b",
		}));

		const whole = `moved the arrow from ${"A".repeat(48)} to join ${"C".repeat(48)} to ${"B".repeat(48)}`;

		expect(whole.length).toBeGreaterThan(140);
		expect(done.says).toBe(whole.slice(0, 140));
	});

	it("names participants as the drawing shows them", async () => {
		const done = await check(corpus("sequence.mmd"), (model) => ({
			kind: "retarget",
			model: sequence(model),
			row: 1,
			from: "L",
			to: "S",
		}));

		expect(done.says).toBe("changed row 2 to go from LEDGER to Stripe");
	});
});

describe("a click line names a class a delete takes away (M3)", () => {
	it("goes with the class", async () => {
		const done = await check(
			"classDiagram\n  class A\n  class B\n  A --> B\n  click A call cb()\n",
			(model) => ({ kind: "delete-box", model: canvas(model), id: "A" }),
		);

		expect(done.touched).toEqual(["class A", "A --> B", "click A call cb()"]);
	});
});

describe("a group as an arrow's end, where Mermaid takes one (M4, ruling U6-R7)", () => {
	const STATE_GROUP =
		"stateDiagram-v2\n  [*] --> Idle\n  Idle --> Done\n  state Busy {\n    [*] --> Working\n  }\n  Done\n";

	const FLOW_GROUP = "flowchart LR\n  subgraph s [S]\n    a\n  end\n  b --> c\n  c\n";

	it.each([
		["a composite state", STATE_GROUP, "Idle", "Busy", "transition"],
		["a subgraph", FLOW_GROUP, "b", "s", "arrow_point"],
	])("connects to %s", async (_name, source, from, to, kind) => {
		const done = await check(source, (model) => ({
			kind: "connect",
			model: canvas(model),
			arrow: { from, to, stroke: "normal", kind },
		}));

		expect(done.after).toContain(`  ${from} --> ${to}\n`);
	});

	it.each([
		["a composite state", STATE_GROUP, { from: "Idle", to: "Done" }, "Busy"],
		["a subgraph", FLOW_GROUP, { from: "b", to: "c" }, "s"],
	])("moves an arrow's end to %s", async (_name, source, arrow, to) => {
		const done = await check(source, (model) => ({
			kind: "reconnect",
			model: canvas(model),
			arrow: { ...arrow, nth: 0 },
			from: arrow.from,
			to,
		}));

		expect(done.after).toContain(`  ${arrow.from} --> ${to}\n`);
	});
});

describe("an xychart's series and range (M5, ruling U6-R8)", () => {
	const BARE = "xychart\n  x-axis [a, b]\n  bar [1, 2]\n";

	it("refuses a series that is neither bars nor a line, saying so", async () => {
		expect(
			await refusal("xychart\n  x-axis [a, b]\n  y-axis 0 --> 10\n  bar [1, 2]\n", (model) => ({
				kind: "set-cell",
				model: chart(model),
				row: 0,
				column: 0,
				value: 7,
			})),
		).toBe("A series is drawn as bars or as a line: bar or line, not 7.");
	});

	it("draws a series as a line", async () => {
		const done = await check(BARE, (model) => ({
			kind: "set-cell",
			model: chart(model),
			row: 0,
			column: 0,
			value: "line",
		}));

		expect(done.after).toBe("xychart\n  x-axis [a, b]\n  line [1, 2]\n");
	});

	it("changes a value of a chart that gives no range, Mermaid's range following its numbers", async () => {
		const done = await check(BARE, (model) => ({
			kind: "set-cell",
			model: chart(model),
			row: 0,
			column: 1,
			value: 500,
		}));

		expect(chart(done.model).range).toEqual({ min: 2, max: 500 });
	});

	it("adds a series to a chart that gives no range", async () => {
		const done = await check(BARE, (model) => ({
			kind: "add-row",
			model: chart(model),
			row: { label: "", values: ["line", 0, 7] },
		}));

		expect(chart(done.model).range).toEqual({ min: 0, max: 7 });
	});
});

describe("ungroup (M6, ruling U6-R9)", () => {
	it("refuses where a box in the group is named in another group's block too, saying so", async () => {
		expect(
			await refusal(
				"flowchart LR\n  subgraph A [GA]\n    x\n  end\n  subgraph B [GB]\n    x\n    y\n  end\n",
				(model) => ({ kind: "ungroup", model: canvas(model), id: "A" }),
			),
		).toBe("Ungrouping GA would put x in GB: move x out of GA first.");
	});

	it("takes the subgraph's own direction away with its block", async () => {
		const done = await check(
			"flowchart LR\n  subgraph s [S]\n    direction TB\n    a --> b\n  end\n  b --> c\n",
			(model) => ({ kind: "ungroup", model: canvas(model), id: "s" }),
		);

		expect(done.touched).toEqual(["subgraph s [S]", "direction TB", "end"]);
	});
});

describe("a sequence row's line break (M7, ruling U6-R10)", () => {
	it("is written as <br/> and read back as a line break", async () => {
		const done = await check("sequenceDiagram\n  A->>B: hi\n", (model) => ({
			kind: "edit-row",
			model: sequence(model),
			row: 0,
			text: "one\nB->>A: injected",
		}));

		expect(done.after).toBe("sequenceDiagram\n  A->>B: one<br/>B->>A: injected\n");
	});
});

describe("flowchart-elk and swimlane, every other row of §4.3", () => {
	describe("flowchart-elk", () => {
		runCases(corpus("flowchart-elk.mmd"), [
			{
				name: "duplicates a box from its own text",
				edit: (model) => ({ kind: "duplicate-box", model, id: "d" }),
				touches: [],
				holds: ["  b -->|no| d[Dead letters]\n  dead_letters[Dead letters]\n"],
			},
			{
				name: "relabels an arrow",
				edit: (model) => ({
					kind: "relabel-arrow",
					model,
					arrow: { from: "a", to: "b", nth: 0 },
					label: "go",
				}),
				touches: ["a[Start] --> b{Retry?}"],
				holds: ["  a[Start] -->|go| b{Retry?}\n"],
			},
			{
				name: "deletes an arrow, the box it labelled kept",
				edit: (model) => ({
					kind: "delete-arrow",
					model,
					arrow: { from: "b", to: "c", nth: 0 },
				}),
				touches: ["b -->|yes| c[Queue]"],
				holds: ["  c[Queue]\n"],
			},
		]);

		runCases(
			"flowchart-elk TD\n  subgraph g [Group]\n    a[Start] --> b{Retry?}\n  end\n  b -->|yes| c[Queue]\n",
			[
				{
					name: "ungroups",
					edit: (model) => ({ kind: "ungroup", model, id: "g" }),
					touches: ["subgraph g [Group]", "end"],
				},
				{
					name: "moves a box into a group",
					edit: (model) => ({ kind: "regroup", model, id: "c", group: "g" }),
					touches: [],
					holds: ["    a[Start] --> b{Retry?}\n    c\n  end"],
				},
			],
		);
	});

	describe("swimlane", () => {
		runCases(corpus("swimlane.mmd"), [
			{
				name: "renames a box",
				edit: (model) => ({ kind: "rename-box", model, id: "a", name: "Sign it" }),
				touches: ["a[Send webhook]"],
				holds: ["    a[Sign it]\n"],
			},
			{
				name: "duplicates a box",
				edit: (model) => ({ kind: "duplicate-box", model, id: "a" }),
				touches: [],
				holds: ["    a[Send webhook]\n    send_webhook[Send webhook]\n"],
			},
			{
				name: "deletes a box, the arrow's other box kept from its own text",
				edit: (model) => ({ kind: "delete-box", model, id: "c" }),
				touches: ["b[Apply] --> c[Retry]"],
				holds: ["    b[Apply]\n"],
			},
			{
				name: "groups boxes in a lane",
				edit: (model) => ({ kind: "group", model, ids: ["b", "c"], name: "Retry loop" }),
				touches: [],
			},
			{
				name: "ungroups a lane",
				edit: (model) => ({ kind: "ungroup", model, id: "Stripe" }),
				touches: ["subgraph Stripe", "end"],
			},
			{
				name: "connects two boxes",
				edit: (model) => ({
					kind: "connect",
					model,
					arrow: { from: "c", to: "a", stroke: "dotted", kind: "arrow_point" },
				}),
				touches: [],
				holds: ["  a --> b\n  c -.-> a\n"],
			},
		]);
	});
});

// ---------------------------------------------------------------------------------------------
// What the model doesn't hold, kept where an edit prints a statement again (I5, M8, ruling U6-R3):
// each construct under a delete of the box beside it, a delete of a chain's other link, and a
// relabel of an `&` list.
// ---------------------------------------------------------------------------------------------

const deleteBox =
	(id: string) =>
	(model: DiagramModel): DiagramEdit => ({ kind: "delete-box", model: canvas(model), id });

const deleteArrow =
	(from: string, to: string) =>
	(model: DiagramModel): DiagramEdit => ({
		kind: "delete-arrow",
		model: canvas(model),
		arrow: { from, to, nth: 0 },
	});

const IMAGE = 'a@{ img: "https://x.test/a.png", label: "A", pos: "b", h: 60, constraint: "on" }';

const ICON = 'a@{ icon: "fa:user", form: "square", label: "A", pos: "b" }';

const SIZED = 'a@{ shape: rect, label: "A", w: 80, h: 40 }';

const REPRINTED: ReadonlyArray<Kept> = [
	{
		name: "a :::name, the box beside deleted",
		source: "flowchart LR\n  a[A]:::hot --> b[B]\n  c --> a\n  classDef hot fill:#f96\n",
		edit: deleteBox("b"),
		kept: ["  a[A]:::hot\n  c --> a\n"],
	},
	{
		name: "a :::name, a chain's other link deleted",
		source: "flowchart LR\n  a[A]:::hot --> b --> c\n  classDef hot fill:#f96\n",
		edit: deleteArrow("a", "b"),
		kept: ["  a[A]:::hot\n  b --> c\n"],
	},
	{
		name: "a :::name, an & list relabelled",
		source: "flowchart LR\n  a[A]:::hot --> b & c\n  classDef hot fill:#f96\n",
		edit: relabel("a", "b", "go"),
		kept: ["  a[A]:::hot -->|go| b\n  a --> c\n"],
	},
	{
		name: "a box's w and h, the box beside deleted",
		source: `flowchart LR\n  ${SIZED} --> b\n  c --> a\n`,
		edit: deleteBox("b"),
		kept: [`  ${SIZED}\n`],
	},
	{
		name: "an icon box's pos, the box beside deleted",
		source: `flowchart LR\n  ${ICON} --> b[B]\n`,
		edit: deleteBox("b"),
		kept: [`  ${ICON}\n`],
	},
	{
		name: "an edge's length, a chain's other link deleted",
		source: "flowchart LR\n  a --->|go| b --> c\n",
		edit: deleteArrow("b", "c"),
		kept: ["  a --->|go| b\n  c\n"],
	},
	{
		name: "an edge's length, an & list relabelled",
		source: "flowchart LR\n  a --->|go| b & c\n",
		edit: relabel("a", "b", "stop"),
		kept: ["  a --->|stop| b\n  a --->|go| c\n"],
	},
	{
		name: "a markdown label, a chain's other link deleted",
		source: 'flowchart LR\n  a["`**A**`"] --> b --> c\n',
		edit: deleteArrow("b", "c"),
		kept: ['  a["`**A**`"] --> b\n  c\n'],
	},
	{
		name: "an image box, the box beside deleted (M8)",
		source: `flowchart LR\n  ${IMAGE} --> b[B]\n  b --> c\n`,
		edit: deleteBox("b"),
		kept: [`  ${IMAGE}\n`],
	},
	{
		name: "an image box, its arrow deleted (M8)",
		source: `flowchart LR\n  ${IMAGE} --> b[B]\n  b --> c\n`,
		edit: deleteArrow("a", "b"),
		kept: [`  ${IMAGE}\n  b[B]\n`],
	},
	{
		name: "an image box, its arrow moved to another box (M8)",
		source: `flowchart LR\n  ${IMAGE} --> b[B]\n  b --> c\n`,
		edit: (model) => ({
			kind: "reconnect",
			model: canvas(model),
			arrow: { from: "a", to: "b", nth: 0 },
			from: "a",
			to: "c",
		}),
		kept: [`  ${IMAGE} --> c\n  b[B]\n`],
	},
	{
		name: "an image box, duplicated from its own text (M8)",
		source: `flowchart LR\n  ${IMAGE} --> b[B]\n  b --> c\n`,
		edit: (model) => ({ kind: "duplicate-box", model: canvas(model), id: "a" }),
		kept: [IMAGE.replace("a@", "a_2@")],
	},
	{
		name: "a class's generics, the class beside deleted",
		source: "classDiagram\n  Gen~T~ --> Other\n",
		edit: deleteBox("Other"),
		kept: ["  class Gen~T~\n"],
	},
	{
		name: "a state's :::name, the state beside deleted, as a class line Mermaid applies",
		source: "stateDiagram-v2\n  A:::hot --> B\n  classDef hot fill:#f00\n",
		edit: deleteBox("B"),
		kept: ["  A\n  class A hot\n"],
	},
	{
		name: "an entity's :::name, the entity beside deleted",
		source: "erDiagram\n  A:::hot ||--o{ B : has\n  classDef hot fill:#f00\n",
		edit: deleteBox("B"),
		kept: ["  A:::hot\n"],
	},
];

describe("what the model doesn't hold, kept where an edit prints a statement again", () => {
	it.each(REPRINTED.map((each) => [each.name, each] as const))(
		"%s",
		async (_name, each) => {
			const done = await check(each.source, each.edit);

			for (const text of each.kept) {
				expect(done.after, text).toContain(text);
			}
		},
		30_000,
	);
});

describe("a group inside a group Mermaid reads", () => {
	it("groups states in a region as a composite state at the region's end", async () => {
		const done = await check(
			"stateDiagram-v2\n  state S {\n    a --> b\n    --\n    c\n  }\n",
			(model) => ({ kind: "group", model: canvas(model), ids: ["a", "b"], name: "Inner" }),
		);

		expect(done.after).toBe(
			'stateDiagram-v2\n  state S {\n    a --> b\n    state "Inner" as inner {\n      a\n      b\n    }\n    --\n    c\n  }\n',
		);
	});

	it("groups classes in a namespace as a namespace named by its path, at the top", async () => {
		const done = await check(
			"classDiagram\n  namespace Billing {\n    class Retrier\n    class Ledger\n  }\n",
			(model) => ({ kind: "group", model: canvas(model), ids: ["Retrier"], name: "Retries" }),
		);

		expect(done.after).toBe(
			"classDiagram\n  namespace Billing {\n    class Retrier\n    class Ledger\n  }\n  namespace Billing.Retries {\n    class Retrier\n  }\n",
		);
	});

	it("refuses to ungroup a namespace that holds one, which Mermaid names by its path through it", async () => {
		expect(
			await refusal(
				"classDiagram\n  namespace Billing {\n    class Ledger\n  }\n  namespace Billing.Retries {\n    class Retrier\n  }\n",
				(model) => ({ kind: "ungroup", model: canvas(model), id: "Billing" }),
			),
		).toBe("Billing holds Retries, which can't leave it: ungroup Retries first.");
	});
});

describe("a duplicate that looks like the box it copies (U6-R12)", () => {
	const HOT = "  classDef hot fill:#f96\n";

	it.each([
		[
			"an icon labelled in its outline, its class on a later line (N8)",
			`flowchart LR\n  a@{ icon: "fa:user", form: "circle", label: "U" } --> b\n  a:::hot\n${HOT}`,
			"a",
			'  u@{ icon: "fa:user", form: "circle", label: "U" }\n  u:::hot\n',
		],
		[
			"an outline with no brackets, its class on a later line (N8)",
			`flowchart LR\n  a@{ shape: doc, label: "D" } --> b\n  a:::hot\n${HOT}`,
			"a",
			'  d@{ shape: doc, label: "D" }\n  d:::hot\n',
		],
		[
			"an image box, its class on a later line (N9)",
			`flowchart LR\n  a@{ img: "https://example.com/x.png", label: "Pic", w: 60, h: 60 } --> b\n  a:::hot\n${HOT}`,
			"a",
			'  pic@{ img: "https://example.com/x.png", label: "Pic", w: 60, h: 60 }\n  pic:::hot\n',
		],
		[
			"a box a class line lists",
			`flowchart LR\n  a[A] --> b\n  class a hot\n${HOT}`,
			"a",
			"  class a,a_2 hot\n",
		],
		[
			"a box a style line styles",
			"flowchart LR\n  a[A] --> b\n  style a fill:#f00,stroke:#333\n",
			"a",
			"  style a fill:#f00,stroke:#333\n  style a_2 fill:#f00,stroke:#333\n",
		],
		[
			"a box with two classes",
			`flowchart LR\n  a[A]:::hot --> b\n  a:::cold\n${HOT}  classDef cold stroke:#00f\n`,
			"a",
			"  a_2[A]:::hot\n  a_2:::cold\n",
		],
	])("copies %s", async (_name, source, id, copy) => {
		const done = await check(source, (model) => ({
			kind: "duplicate-box",
			model: canvas(model),
			id,
		}));

		expect(done.after).toContain(copy);
	});

	it("copies the board's ledger with the class its class line gives it", async () => {
		const done = await check(corpus("flowchart-v2.mmd"), (model) => ({
			kind: "duplicate-box",
			model: canvas(model),
			id: "ledger",
		}));

		expect(done.after).toContain("  class ledger,ledger_2,dead_letters store\n");
	});
});

describe("a duplicate of a box whose own text gives no label (N5)", () => {
	it.each([
		[
			"a class alone",
			"flowchart LR\n  a:::hot --> b\n  classDef hot fill:#f96\n",
			"a",
			'  a_2["a"]:::hot\n',
		],
		[
			"a class alone, an agent's way",
			"flowchart LR\n  Stripe --> Ledger:::db\n  classDef db fill:#9cf\n",
			"Ledger",
			'  ledger["Ledger"]:::db\n',
		],
		[
			"a class alone, the label in an earlier line",
			"flowchart LR\n  a[A] --> b\n  a:::hot\n  classDef hot fill:#f96\n",
			"a",
			"  a_2[A]\n  a_2:::hot\n",
		],
		[
			"a shape alone",
			"flowchart LR\n  a@{ shape: circle } --> b\n",
			"a",
			'  a_2@{ shape: circle, label: "a" }\n',
		],
		[
			"a shape alone, the label in an earlier line",
			"flowchart LR\n  a[A]:::hot --> b\n  a@{ shape: circle }\n  classDef hot fill:#f96\n",
			"a",
			"  a_2[A]:::hot\n  a_2@{ shape: circle }\n",
		],
	])("copies %s, with the name the box shows", async (_name, source, id, copy) => {
		const done = await check(source, (model) => ({
			kind: "duplicate-box",
			model: canvas(model),
			id,
		}));

		expect(done.after).toContain(copy);
	});
});

describe("a duplicate's classes and styles in every type (N13, N14, N17, N18)", () => {
	const HOT = "  classDef hot fill:#f96\n";

	it.each([
		[
			"a flowchart box a class line before the copy's place classes (departure (a), FA2)",
			`flowchart LR\n  a[A]\n  class a hot\n  b[B]\n  a --> b\n${HOT}`,
			"a",
			["  b[B]\n  a_2[A]\n  class a_2 hot\n"],
		],
		[
			"a flowchart box a class line before it never classed (N17, FA3)",
			`flowchart LR\n${HOT}  class a hot\n  a[A] --> b\n`,
			"a",
			["  a[A] --> b\n  a_2[A]\n"],
		],
		[
			"a c4 element an UpdateElementStyle colours (C4A1)",
			'C4Context\n  Person(a, "A")\n  System(b, "B")\n  Rel(a, b, "uses")\n  UpdateElementStyle(a, $bgColor="red", $fontColor="white")\n',
			"a",
			[
				'  UpdateElementStyle(a, $bgColor="red", $fontColor="white")\n  UpdateElementStyle(a_2, $bgColor="red", $fontColor="white")\n',
			],
		],
		[
			"a class a style line styles (CA2)",
			"classDiagram\n  class Webhook\n  class Ledger\n  Webhook --> Ledger\n  style Webhook fill:#f00\n",
			"Webhook",
			["  style Webhook fill:#f00\n  style webhook fill:#f00\n"],
		],
		[
			"a class its own statement classes (N14, CA3)",
			`classDiagram\n  class Webhook:::hot\n  class Ledger\n  Webhook --> Ledger\n${HOT}`,
			"Webhook",
			['  class webhook["Webhook"]\n  cssClass "webhook" hot\n'],
		],
		[
			"a class whose style line comes before its namespace (N13, CB1)",
			"classDiagram\n  class Webhook {\n    +String id\n  }\n  style Webhook fill:#f00\n  namespace Billing {\n    class Webhook\n    class Ledger\n  }\n",
			"Webhook",
			["  }\n  style webhook fill:#f00\n"],
		],
		[
			"a class whose css class line comes before its namespace (N13, CB2)",
			`classDiagram\n  class Webhook {\n    +String id\n  }\n  cssClass "Webhook" hot\n  namespace Billing {\n    class Webhook\n    class Ledger\n  }\n${HOT}`,
			"Webhook",
			['  }\n  cssClass "webhook" hot\n'],
		],
		[
			"a state a class line after it classes (SA1)",
			`stateDiagram-v2\n  [*] --> a\n  a --> b\n${HOT}  class a hot\n`,
			"a",
			["  class a,a_2 hot\n"],
		],
		[
			"a state its transition classes (N14, SA2)",
			`stateDiagram-v2\n  [*] --> a:::hot\n  a --> b\n${HOT}`,
			"a",
			['  state "a" as a_2\n  class a_2 hot\n'],
		],
		[
			"a state in a composite, its class line before it (N13, SB3)",
			`stateDiagram-v2\n${HOT}  class a hot\n  state Outer {\n    a\n    b\n  }\n`,
			"a",
			["  }\n  class a_2 hot\n"],
		],
		[
			"a state the docs' spaced class list classes (N14, SC1)",
			"stateDiagram-v2\n  classDef movement font-style:italic\n  [*] --> Still\n  Still --> Moving\n  Moving --> Crash\n  Crash --> [*]\n  class Moving, Crash movement\n",
			"Crash",
			["  class Moving, Crash, crash movement\n"],
		],
		[
			"an entity a class line after it classes (EA1)",
			`erDiagram\n  CUSTOMER ||--o{ ORDER : places\n${HOT}  class CUSTOMER hot\n`,
			"CUSTOMER",
			["  class CUSTOMER,customer hot\n"],
		],
		[
			"an entity its own statement classes (N14, EA3)",
			`erDiagram\n  CUSTOMER:::hot {\n    string name\n  }\n  CUSTOMER ||--o{ ORDER : places\n${HOT}`,
			"CUSTOMER",
			["  class customer hot\n"],
		],
	])("copies %s", async (_name, source, id, holds) => {
		const done = await check(source, (model) => ({
			kind: "duplicate-box",
			model: canvas(model),
			id,
		}));

		for (const text of holds) {
			expect(done.after, text).toContain(text);
		}
	});
});

describe("the check of each box's classes and styles, in each type that has them", () => {
	it.each([
		[
			"flowchart",
			`flowchart LR\n  a[A]\n  class a hot\n  b[B]\n  a --> b\n  classDef hot fill:#f96\n`,
			"a",
			"  class a_2 hot\n",
			"",
		],
		[
			"state",
			"stateDiagram-v2\n  [*] --> a\n  a --> b\n  classDef hot fill:#f96\n  class a hot\n",
			"a",
			"class a,a_2 hot",
			"class a hot",
		],
		[
			"class",
			"classDiagram\n  class Webhook\n  class Ledger\n  Webhook --> Ledger\n  style Webhook fill:#f00\n",
			"Webhook",
			"  style webhook fill:#f00\n",
			"",
		],
		[
			"er",
			"erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  classDef hot fill:#f96\n  class CUSTOMER hot\n",
			"CUSTOMER",
			"class CUSTOMER,customer hot",
			"class CUSTOMER hot",
		],
		[
			"c4",
			'C4Context\n  Person(a, "A")\n  System(b, "B")\n  Rel(a, b, "uses")\n  UpdateElementStyle(a, $bgColor="red", $fontColor="white")\n',
			"a",
			'  UpdateElementStyle(a_2, $bgColor="red", $fontColor="white")\n',
			"",
		],
	])("sees a %s copy that lost its look", async (_type, source, id, styling, without) => {
		const before = await beforeOf(source);
		const edit: DiagramEdit = { kind: "duplicate-box", model: canvas(before.model), id };
		const result = patch(source, before.map, edit);

		if ("refused" in result) {
			throw new Error(result.refused);
		}

		const after = applyChanges(source, result.changes);

		expect(await looksLost(before, edit, after)).toEqual([]);
		expect(after).toContain(styling);

		// The copy's styling taken away: the check sees it.
		const broken = after.replace(styling, without);

		expect(broken).not.toBe(after);
		expect(await looksLost(before, edit, broken)).not.toEqual([]);
	});
});

describe("a class's look where its classDef comes before the line that gives its copy or its move the class", () => {
	it("copies a class in a namespace after the classDef: the copy gets the classDef's styles as a style line", async () => {
		const done = await check(
			'classDiagram\n  class Queue\n  cssClass "Queue" cold\n  classDef cold fill:#9cf\n  namespace Billing {\n    class Queue\n  }\n',
			(model) => ({ kind: "duplicate-box", model: canvas(model), id: "Queue" }),
		);

		expect(done.after).toContain('  }\n  cssClass "queue" cold\n  style queue fill:#9cf\n');
	});

	it("moves a class into a namespace after its css class line, its class and styles written again for it", async () => {
		const done = await check(
			'classDiagram\n  namespace Billing {\n    class Retrier\n    class Queue\n  }\n  cssClass "Retrier" cold\n  classDef cold fill:#9cf\n  namespace Archive {\n    class Old\n  }\n',
			(model) => ({ kind: "regroup", model: canvas(model), id: "Retrier", group: "Archive" }),
		);

		expect(done.after).toContain(
			'    class Retrier\n  }\n  cssClass "Retrier" cold\n  style Retrier fill:#9cf\n',
		);
	});
});

describe("a moved box's styling that still styles it", () => {
	it("writes no flowchart style line again where the box's first mention moves past it, since a style makes its box", async () => {
		const done = await check(
			"flowchart LR\n  subgraph s [S]\n    a[A]\n    style a fill:#f96\n    c\n  end\n  b --> a\n",
			(model) => ({ kind: "regroup", model: canvas(model), id: "a" }),
		);

		expect(done.after.match(/style a fill/g)).toHaveLength(1);
	});
});

describe("a participant added, pointed at and renamed (N21)", () => {
	it("moves a participant's later line up to keep the order, so a rename edits the line Mermaid reads", async () => {
		const added = await check(
			"sequenceDiagram\n  Client->>Gateway: POST /orders\n  Gateway->>Orders: create\n  Orders-->>Gateway: 201\n",
			(model) => ({ kind: "add-participant", model: sequence(model), name: "Ops team" }),
		);

		const pointed = await check(added.after, (model) => ({
			kind: "retarget",
			model: sequence(model),
			row: 1,
			from: "Gateway",
			to: "ops_team",
		}));

		expect(pointed.after).toBe(
			"sequenceDiagram\n  participant Client\n  participant Gateway\n  participant Orders\n  participant ops_team as Ops team\n  Client->>Gateway: POST /orders\n  Gateway->>ops_team: create\n  Orders-->>Gateway: 201\n",
		);

		const renamed = await check(pointed.after, (model) => ({
			kind: "rename-participant",
			model: sequence(model),
			id: "ops_team",
			alias: "Ops",
		}));

		expect(renamed.touched).toEqual(["participant ops_team as Ops team"]);
	});

	it("leaves a participant a box declares further down in its box, and refuses where it would then be out of order", async () => {
		const kept = await check(
			"sequenceDiagram\n  A->>B: one\n  C->>A: two\n  box Team\n    participant C as Cee\n  end\n",
			(model) => ({ kind: "move-row", model: sequence(model), from: 1, to: 0 }),
		);

		expect(kept.after).toBe(
			"sequenceDiagram\n  participant A\n  participant B\n  C->>A: two\n  A->>B: one\n  box Team\n    participant C as Cee\n  end\n",
		);

		expect(
			await refusal(
				"sequenceDiagram\n  A->>C: one\n  B->>A: two\n  box Team\n    participant C as Cee\n  end\n",
				(model) => ({ kind: "move-row", model: sequence(model), from: 1, to: 0 }),
			),
		).toBe(
			"The edit would reorder the participants, and Cee is in a box partway down, where it must stay.",
		);
	});

	it("renames a participant declared twice where Mermaid takes its name: the last line that gives one", async () => {
		const done = await check(
			"sequenceDiagram\n  participant A as One\n  A->>B: hi\n  participant A as Two\n  participant A\n",
			(model) => ({ kind: "rename-participant", model: sequence(model), id: "A", alias: "Three" }),
		);

		expect(done.touched).toEqual(["participant A as Two"]);
	});
});

describe("a moved box's styling line, moved with it (N19)", () => {
	it("moves a flowchart class line there and back without a second one", async () => {
		const there = await check(
			"flowchart LR\n  subgraph s [S]\n    a[A]\n    b[B]\n  end\n  class a hot\n  subgraph t [T]\n    c[C]\n  end\n  classDef hot fill:#f96\n",
			(model) => ({ kind: "regroup", model: canvas(model), id: "a", group: "t" }),
		);

		expect(there.after.match(/class a hot/g)).toHaveLength(1);

		const back = await check(there.after, (model) => ({
			kind: "regroup",
			model: canvas(model),
			id: "a",
			group: "s",
		}));

		expect(back.after.match(/class a hot/g)).toHaveLength(1);
	});

	it("takes a moved class out of a css class list, so an arrow drawn above the list later gives it no class twice", async () => {
		const moved = await check(
			'classDiagram\n  class Webhook\n  namespace Billing {\n    class Retrier\n    class Queue\n  }\n  Webhook --> Retrier\n  cssClass "Retrier,Queue" cold\n  classDef cold fill:#9cf\n  namespace Later {\n    class Ledger\n  }\n',
			(model) => ({ kind: "regroup", model: canvas(model), id: "Queue", group: "Later" }),
		);

		expect(moved.after).toContain('  Webhook --> Retrier\n  cssClass "Retrier" cold\n');

		await check(moved.after, (model) => ({
			kind: "connect",
			model: canvas(model),
			arrow: { from: "Queue", to: "Webhook", stroke: "normal", kind: "-->" },
		}));
	});

	it("changes a class line once where a move carries two of the boxes it lists past it", async () => {
		const done = await check(
			"flowchart LR\n  subgraph s [S]\n    a --> b\n    class a,b hot\n  end\n  subgraph t [T]\n    c\n  end\n  classDef hot fill:#f96\n",
			(model) => ({ kind: "regroup", model: canvas(model), id: "a", group: "t" }),
		);

		expect(done.after).not.toContain("class a,b hot");
		expect(done.after.match(/class a hot/g)).toHaveLength(1);
		expect(done.after.match(/class b hot/g)).toHaveLength(1);
	});

	it("moves a c4 element's style line with it, leaving none behind", async () => {
		const done = await check(
			'C4Context\n  System_Boundary(s, "S") {\n    System(a, "A")\n    System(b, "B")\n  }\n  UpdateElementStyle(a, $bgColor="red")\n  System_Boundary(t, "T") {\n    System(c, "C")\n  }\n',
			(model) => ({ kind: "regroup", model: canvas(model), id: "a", group: "t" }),
		);

		expect(done.after.match(/UpdateElementStyle\(a,/g)).toHaveLength(1);
		expect(done.after.indexOf("UpdateElementStyle(a,")).toBeGreaterThan(
			done.after.indexOf('System(a, "A")'),
		);
	});
});

/** A source with the box `id` moved out to the top. */
const moved = async (source: string, id: string) =>
	check(source, (model) => ({ kind: "regroup", model: canvas(model), id }));

describe("a group a box leaves empty", () => {
	it("goes with the last box moved out of a flowchart's subgraph, its direction with it", async () => {
		const done = await moved(
			"flowchart LR\n  subgraph inbox[Loopback]\n    direction TB\n    B{Waiting}\n  end\n  A --> B\n",
			"B",
		);

		expect(done.after).not.toMatch(/subgraph|^\s*end\s*$|direction/m);
		expect(done.after).toContain("\n  B{Waiting}\n");
	});

	it("takes the group around it too, where that holds nothing else", async () => {
		const done = await moved(
			"flowchart LR\n  subgraph outer[Outer]\n    subgraph inner[Inner]\n      B{Waiting}\n    end\n  end\n  A --> B\n",
			"B",
		);

		expect(done.after).not.toMatch(/subgraph/);
	});

	it.each([
		["another box", "flowchart LR\n  subgraph g[G]\n    B\n    C\n  end\n  A --> B\n"],
		[
			"a group in it",
			"flowchart LR\n  subgraph g[G]\n    B\n    subgraph h[H]\n      C\n    end\n  end\n",
		],
		["an arrow to it", "flowchart LR\n  subgraph g[G]\n    B\n  end\n  A --> g\n"],
		[
			"a style of its own",
			"flowchart LR\n  subgraph g[G]\n    B\n  end\n  style g fill:#333\n  A --> B\n",
		],
		[
			"a note in it",
			"flowchart LR\n  subgraph g[G]\n    %% kept for later\n    B\n  end\n  A --> B\n",
		],
	])("stays where it still has %s", async (_what, source) => {
		const done = await moved(source, "B");
		expect(done.after).toContain("subgraph g[G]");
	});
});

describe("a crafted `@{ … }`", () => {
	it("is renamed in time linear in its length: 40,000 spaces after a key with no colon take well under a second", async () => {
		// The slow case: every length of the key was tried again with each space after it.
		const source = `flowchart LR\n  a@{ shape: rect, w${" ".repeat(40_000)}, label: "A" }\n`;
		const before = await beforeOf(source);
		const started = performance.now();
		const result = patch(source, before.map, renameFirst("a", "Start")(before.model));

		expect(performance.now() - started).toBeLessThan(1000);
		expect("refused" in result ? result.refused : applyChanges(source, result.changes)).toBe(
			source.replace('"A"', '"Start"'),
		);
	});
});
