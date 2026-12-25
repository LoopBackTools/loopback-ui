import type { ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import mermaid from "mermaid";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import type { Sight, Stage, ToCome } from "../src/sight.ts";
import { Host, READER, stamped } from "./host.tsx";
import { common } from "./kinds.ts";

/*
 * What a press for yes has a diagram's stage do, as the real one does it: it says that it is there once
 * that is drawn, and not before. What a press makes of that is tested in sight-box.test.ts, on a stage
 * made up for it.
 */

const holds = vi.hoisted((): Partial<Record<"stage", Stage | null>> => ({}));

// The stage gives itself to the sight of the ask around it, which is held here in place of the rule.
// oxlint-disable-next-line anti-slop/no-module-mocking -- a seam in the inbox to hand it another rule would be a way around the rule
vi.mock("../src/sight.ts", async (original) => {
	const real = await original<{ readonly NOTHING_TO_COME: ToCome }>();

	const sight: Sight = {
		ask: () => "yes",
		next: () => "held",
		back: () => true,
		onStage: (next) => {
			holds.stage = next;
		},
		undrawn: () => {},
		onSaid: () => {},
		isMoved: () => null,
		waits: () => null,
		outOfSight: () => false,
		toCome: () => real.NOTHING_TO_COME,
		follow: () => () => {},
		forget: () => {},
		onLaidOut: () => {},
	};

	return { ...real, useSight: () => sight };
});

// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out.
vi.spyOn(mermaid, "render").mockImplementation(async () => ({
	svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><text>drawn</text></svg>',
	diagramType: "pie",
}));

const SOURCES = [
	["a sequence", "sequenceDiagram\n  One->>Two: Three"],
	["a flowchart, on the canvas", "flowchart LR\n  a[One] --> b[Two]"],
	["a Gantt chart", "gantt\n  dateFormat YYYY-MM-DD\n  One :a, 2026-12-01, 3d"],
] as const;

afterEach(cleanup);

const staged = (): Stage => {
	if (holds.stage === null || holds.stage === undefined) {
		throw new Error("No stage.");
	}

	return holds.stage;
};

const level = () => screen.getByRole("button", { name: "Zoom to 100%" }).textContent;

/** Each its own ask: the page keeps how the person left a drawing. */
let asks = 0;

/** Opens a review of `source` alone on its stage, zoomed in past what Fit ever leaves; gives that zoom. */
const open = async (source: string) => {
	asks += 1;

	const ask = {
		...common,
		...stamped("person-1"),
		id: `fit-${asks}`,
		kind: "review",
		status: "awaiting_human",
		waiting: true,
		plan: false,
		prompt: { title: "A diagram", content: [{ type: "diagram", syntax: "mermaid", source }] },
	} satisfies ReviewAsk;

	render(
		<Host reader={READER}>
			<main>
				<AskDetail ask={ask} />
			</main>
		</Host>,
	);

	await screen.findAllByText(/One/, undefined, { timeout: 10_000 });
	const zoomIn = await screen.findByRole("button", { name: "Zoom in" });

	// Its first view may be at less than 100%.
	await waitFor(() => {
		fireEvent.click(zoomIn);
		expect(Number.parseInt(level() ?? "", 10)).toBeGreaterThan(100);
	});

	return level();
};

/** Asks the stage to fit, and gives what its zoom was as it said that it is there. */
const fit = async () => {
	const said: Array<string | null> = [];
	act(() => staged().fit(() => said.push(level())));
	expect(said).toEqual([]);
	await waitFor(() => expect(said).toHaveLength(1));

	return said[0];
};

/** As many frames as a Fit takes, and more. */
const frames = async () => {
	for (let frame = 0; frame < 6; frame += 1) {
		await act(
			async () =>
				new Promise<void>((resolve) => {
					requestAnimationFrame(() => resolve());
				}),
		);
	}
};

describe.each(SOURCES)("the stage of %s", (_name, source) => {
	it("says that it is there once Fit is drawn, and where it fitted already", async () => {
		const zoomed = await open(source);
		const fitted = await fit();
		expect(fitted).not.toBe(zoomed);
		await frames();
		expect(level()).toBe(fitted);
		expect(await fit()).toBe(fitted);
	}, 20_000);

	it("stays as it is where Fit is called off, and says nothing", async () => {
		const zoomed = await open(source);
		const there = vi.fn<() => void>();
		act(() => staged().fit(there));
		let calledOff = false;

		act(() => {
			calledOff = staged().stay();
		});

		await frames();
		expect(calledOff).toBe(true);
		expect(there).not.toHaveBeenCalled();
		expect(level()).toBe(zoomed);
		await fit();
		expect(staged().stay()).toBe(false);
	}, 20_000);
});

describe("a drawing that is too large for its room at a size one can read", () => {
	const LONG = Array.from(
		{ length: 13 },
		(_, n) => `  p${n}[Part ${n}] --> p${n + 1}[Part ${n + 1}]`,
	);

	it.each([
		["a sequence", SOURCES[0][1]],
		["a flowchart, on the canvas", ["flowchart TD", "  a[One] --> p0", ...LONG].join("\n")],
	])(
		"goes down to 70% for a press, and further only by the person's own Fit: %s",
		async (_name, source) => {
			const sizes = (["clientWidth", "clientHeight"] as const).map((side) =>
				vi.spyOn(HTMLElement.prototype, side, "get").mockReturnValue(320),
			);

			try {
				await open(source);
				expect(await fit()).toBe("70%");
				fireEvent.click(screen.getByRole("button", { name: "Fit" }));
				await waitFor(() => expect(Number.parseInt(level() ?? "", 10)).toBeLessThan(70));

				// The next press makes it large again.
				expect(await fit()).toBe("70%");
			} finally {
				for (const size of sizes) {
					size.mockRestore();
				}
			}
		},
		20_000,
	);
});

describe("the room a stage fits its drawing in", () => {
	it("is what the dock leaves as it is then, whenever the browser tells of its new size", async () => {
		let dockHigh = 100;

		const heights = vi
			.spyOn(HTMLElement.prototype, "offsetHeight", "get")
			.mockImplementation(function high(this: HTMLElement) {
				return this.querySelector(":scope > .surface-dock, :scope .surface-dock") === null
					? 0
					: dockHigh;
			});

		try {
			await open(SOURCES[0][1]);
			const before = staged().room()?.bottom ?? 0;
			dockHigh = 160;
			expect(staged().room()?.bottom).toBe(before);
			await fit();
			expect(staged().room()?.bottom).toBe(before - 60);
		} finally {
			heights.mockRestore();
		}
	}, 20_000);
});

/** Where the canvas has its drawing. */
const viewport = () =>
	document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform;

describe("a stage that moves by itself", () => {
	it("stands there at once, and says so", async () => {
		await open(SOURCES[1][1]);
		const before = viewport();
		const said: Array<string | undefined> = [];
		let moves = false;

		act(() => {
			moves = staged().move(-30, -40, () => said.push(viewport()));
		});

		expect(moves).toBe(true);
		expect(said).toHaveLength(1);
		expect(said[0]).not.toBe(before);
		await frames();
		expect(viewport()).toBe(said[0]);
	}, 20_000);

	it("isn't one that something else scrolls", async () => {
		await open(SOURCES[0][1]);
		const there = vi.fn<() => void>();
		expect(staged().move(-30, -40, there)).toBe(false);
		await frames();
		expect(there).not.toHaveBeenCalled();
	}, 20_000);
});
