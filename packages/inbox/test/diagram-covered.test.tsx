import type { ReviewAsk } from "@loopbacktools/client";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, READER, stamped } from "./host.tsx";
import { common } from "./kinds.ts";
import { watching } from "./watching.ts";

/*
 * What becomes of a drawing the inbox lays out itself where a word of it can't be read: its source
 * shows. Which words those are is tested in covered.test.ts; jsdom lays nothing out, so here either all
 * of a drawing's words are in one place, or each has a line to itself.
 */

// The rule that reports it, which the setup has other tests go without.
vi.unmock("../src/sight.ts");

const NOTICE = "This diagram could not be drawn. Here is its source.";

/** Whether every word is drawn in the same place. */
let onEachOther = false;
let reported: Array<string> = [];

beforeEach(() => {
	watching();
	reported = [];
	vi.stubGlobal("reportError", (error: Error) => reported.push(error.name));
	const lines = new Map<Node, number>();

	Object.defineProperty(Range.prototype, "getClientRects", {
		configurable: true,
		value(this: Range) {
			const text = this.startContainer;
			lines.set(text, lines.get(text) ?? lines.size);
			const isText = text.nodeType === Node.TEXT_NODE;

			const [from, to] = isText
				? [this.startOffset, this.endOffset]
				: [0, text.textContent?.length ?? 0];

			return [
				new DOMRect(from * 10, onEachOther ? 0 : 30 * (lines.get(text) ?? 0), (to - from) * 10, 20),
			];
		},
	});
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(Range.prototype, "getClientRects");
});

/** Each its own ask: the page keeps how the person left a drawing. */
let asks = 0;

const open = (source: string) => {
	asks += 1;

	const ask = {
		...common,
		...stamped("person-1"),
		id: `covered-${asks}`,
		kind: "review",
		status: "awaiting_human",
		waiting: true,
		plan: false,
		prompt: { title: "What moves", content: [{ type: "diagram", syntax: "mermaid", source }] },
	} satisfies ReviewAsk;

	render(
		<Host reader={READER}>
			<main>
				<AskDetail ask={ask} />
			</main>
		</Host>,
	);
};

const SOURCES = [
	[
		"a flowchart",
		"flowchart LR\n  a[Webhooks] -->|retried| b[Ledger]",
		"a[Webhooks] -->|retried| b[Ledger]",
	],
	["a sequence", "sequenceDiagram\n  Webhooks->>Ledger: retried", "Webhooks->>Ledger: retried"],
	[
		"a gantt chart",
		"gantt\n  dateFormat YYYY-MM-DD\n  Webhooks :a, 2026-12-01, 3d\n  Ledger :b, 2026-12-04, 2d",
		"Webhooks :a, 2026-12-01, 3d",
	],
] as const;

it.each(SOURCES)(
	"shows the source of %s whose words lie on each other, and says why",
	async (_name, source, line) => {
		onEachOther = true;
		open(source);
		await screen.findByText(NOTICE, {}, { timeout: 10_000 });
		await waitFor(() => expect(document.body.textContent).toContain(line));
		expect(reported).toEqual(["DiagramNotDrawn"]);
	},
	20_000,
);

it.each(SOURCES)(
	"keeps the drawing of %s whose words can all be read",
	async (_name, source) => {
		onEachOther = false;
		open(source);
		await screen.findAllByText(/Webhooks/, undefined, { timeout: 10_000 });

		// Longer than its drawing takes to settle.
		await new Promise((done) => {
			setTimeout(done, 1500);
		});

		expect(screen.queryByText(NOTICE)).toBeNull();
		expect(reported).toEqual([]);
	},
	20_000,
);
