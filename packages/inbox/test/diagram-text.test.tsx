import type { ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { useWorkings } from "../src/diagram/working.ts";
import { DOCK, hasCovered, OURS, SAID, STAGED } from "../src/sight.ts";
import { Host, READER, readBy, stamped } from "./host.tsx";
import { common } from "./kinds.ts";
import { watching } from "./watching.ts";

/*
 * A drawing the person has changed so that something lies on a word of it that they haven't seen: it stays,
 * the yes waits and says why, and there are two ways on. They move that off the word, or they have the
 * drawing as its text, which the keys alone can do. A word they have seen stays seen, whatever they put on it.
 */

// The real rule, which the setup has every other test go without.
vi.unmock("../src/sight.ts");

const COVERED = /^Some words in the diagram are covered\./;

/** The dock's line for it, with the way out in it. */
const findLine = () => screen.findByText(COVERED, { selector: "p" }, { timeout: 10_000 });

/** Whether every word of the drawing is in the same place. Its lines as text are always apart. */
let onEachOther = false;

/** A word of the drawing that is laid out below the window, for as long as the words aren't on each other. */
let below: string | undefined;
let sent: Array<unknown> = [];
let telling: ReturnType<typeof setInterval> | undefined;
let lines = new Map<Node, number>();

/** Where a word is laid out: on a line of its own, in the middle of the window. */
const placeOf = (text: Node): DOMRect => {
	const line = lines.get(text) ?? lines.size;
	lines.set(text, line);
	const inDrawing = text.parentElement?.closest(".react-flow") !== null;
	const isBelow = inDrawing && below !== undefined && text.textContent === below;
	const apart = isBelow ? 1000 : 300 + 24 * (line % 12);
	const top = onEachOther && inDrawing ? 300 : apart;

	return new DOMRect(400, top, 8 * (text.textContent?.length ?? 0), 20);
};

const wordsIn = (element: Element): ReadonlyArray<Node> => {
	const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	const words: Array<Node> = [];

	while (walk.nextNode() !== null) {
		if ((walk.currentNode.textContent ?? "").trim() !== "") {
			words.push(walk.currentNode);
		}
	}

	return words;
};

beforeEach(() => {
	const browser = watching();
	// All of the page is on screen, as the browser tells it again and again.
	telling = setInterval(() => browser.tell(() => true), 50);
	onEachOther = false;
	below = undefined;
	sent = [];
	lines = new Map();
	vi.stubGlobal("innerWidth", 1200);
	vi.stubGlobal("innerHeight", 900);
	vi.stubGlobal("reportError", vi.fn<(error: Error) => void>());
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (new URL(url).pathname.endsWith("/reply")) {
			sent.push(JSON.parse(String(init?.body)));
		}

		return new Response(null, { status: 404 });
	});

	Object.defineProperty(Range.prototype, "getClientRects", {
		configurable: true,
		value(this: Range) {
			const text = this.startContainer;

			if (text.nodeType !== Node.TEXT_NODE) {
				return wordsIn(text.parentElement ?? document.body).map(placeOf);
			}

			const { x, y, height } = placeOf(text);

			return [
				new DOMRect(x + 8 * this.startOffset, y, 8 * (this.endOffset - this.startOffset), height),
			];
		},
	});

	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function laidOut(
		this: Element,
	) {
		const words = wordsIn(this);
		const isLine = words.some((word) => word.parentElement === this);

		if (
			!isLine &&
			this.matches(`html, body, main, article, [${STAGED}], [${STAGED}] > *, .react-flow`)
		) {
			return new DOMRect(0, 0, 1200, 900);
		}

		// The dock is at the window's foot, and so is whatever else is the inbox's own.
		if (this.closest(`[${DOCK}], .surface-dock, [${SAID}], [${OURS}]`) !== null) {
			return new DOMRect(0, 840, 1200, 60);
		}

		// What holds no word, as a box's dots, is somewhere small.
		if (words.length === 0) {
			return new DOMRect(400, 700, 40, 20);
		}

		const places = words.map(placeOf);
		const top = Math.min(...places.map((place) => place.top));

		return new DOMRect(
			400,
			top,
			Math.max(...places.map((place) => place.width)),
			Math.max(...places.map((place) => place.bottom)) - top,
		);
	});
});

afterEach(() => {
	clearInterval(telling);
	cleanup();
	localStorage.clear();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(Range.prototype, "getClientRects");
});

/** Each its own ask: the page keeps how the person left a drawing. */
let asks = 0;

/** Opens a drawing whose words are apart. */
const open = async (): Promise<ReviewAsk> => {
	asks += 1;

	const ask = {
		...common,
		...stamped("person-1"),
		id: `as-text-${asks}`,
		kind: "review",
		status: "awaiting_human",
		waiting: true,
		plan: false,
		prompt: {
			title: "What moves",
			content: [
				{
					type: "diagram",
					syntax: "mermaid",
					source: "flowchart LR\n  a[Webhooks] -->|retried| b[Ledger]",
				},
			],
		},
	} satisfies ReviewAsk;

	render(
		<Host reader={READER}>
			<main>
				<AskDetail ask={ask} />
			</main>
		</Host>,
	);

	await screen.findAllByText("Ledger", undefined, { timeout: 15_000 });

	return ask;
};

/** Opens a drawing, and has the person change a word of it, which then lies on another. */
const openCovered = async () => {
	const ask = await open();
	const { result } = renderHook(() => useWorkings(ask), { wrapper: readBy(READER) });
	await waitFor(() => expect(result.current.get(1)).toBeDefined(), { timeout: 15_000 });
	const working = result.current.get(1);

	if (working === undefined) {
		throw new Error("No working document.");
	}

	const from = working.state().doc.toString().indexOf("Ledger");

	act(() => {
		working.dispatch(
			working
				.state()
				.update({ changes: { from, to: from + 6, insert: "Payouts" }, userEvent: "input.type" }),
		);
	});

	await screen.findAllByText("Payouts", undefined, { timeout: 15_000 });
	onEachOther = true;
	await findLine();
};

const approve = () => screen.getByRole("button", { name: /^Approve/ });

/** Waits until the yes would go. */
const isFree = () =>
	waitFor(() => expect(approve()).not.toHaveAccessibleDescription(), { timeout: 10_000 });

/** Waits until the yes has gone. */
const isSent = () => waitFor(() => expect(sent).toHaveLength(1), { timeout: 10_000 });

/** What a press on the yes says while words are covered, over the dock's own line. */
const NOTE = "Not sent yet. Some words in the diagram are covered.";

/** The note a press left, where there is one. */
const note = () =>
	screen.queryByText(
		(_, element) => element?.matches("p") === true && element.textContent === NOTE,
	);

it("stays a drawing, and a yes says why it doesn't go", async () => {
	const user = userEvent.setup();
	await openCovered();
	expect(screen.queryByText(/could not be drawn/)).toBeNull();
	expect(approve()).toHaveAccessibleDescription(COVERED);
	await user.click(approve());

	await waitFor(() => expect(note()).not.toBeNull());

	// The way out stays in sight under it, and says why: to the eye that isn't said twice.
	expect(screen.getByText(COVERED, { selector: "p" })).not.toHaveClass("sr-only");
	expect(screen.getByText(COVERED, { selector: "[role=alert] *" })).toHaveClass("sr-only");
	expect(sent).toEqual([]);
	expect(reportError).not.toHaveBeenCalled();
}, 60_000);

/** Has the person drag the drawing's parts, so that its words lie on each other: none of them is new. */
const dragOnEachOther = () => {
	onEachOther = true;

	const stage = document.querySelector(`[${STAGED}]`);
	expect(stage).not.toBeNull();
	expect(stage !== null && hasCovered(stage)).toBe(true);
};

/** What is on screen counts as seen after a second: this is longer, in which the browser tells it 50 times. */
const aWhile = () =>
	act(async () => {
		await new Promise<void>((resolve) => {
			setTimeout(resolve, 2500);
		});
	});

it("lets the yes go where the person has seen the words that they then put something on", async () => {
	const user = userEvent.setup();
	await open();
	// The button says that it waits only a second after the ask came, so that alone would say nothing.
	await aWhile();
	expect(approve()).not.toHaveAccessibleDescription();
	dragOnEachOther();
	await aWhile();

	expect(approve()).not.toHaveAccessibleDescription();
	expect(screen.queryByText(COVERED)).toBeNull();
	await user.click(approve());
	await isSent();
}, 60_000);

it("has the yes wait where one of those words was still below the window", async () => {
	const user = userEvent.setup();
	below = "Ledger";
	await open();
	await aWhile();
	expect(approve()).toHaveAccessibleDescription("There's more to see in the diagram.");
	dragOnEachOther();
	await findLine();

	expect(approve()).toHaveAccessibleDescription(COVERED);
	await user.click(approve());
	await aWhile();
	expect(sent).toEqual([]);
}, 60_000);

it("takes back what a press said once nothing lies on a word any more", async () => {
	const user = userEvent.setup();
	await openCovered();
	await user.click(approve());
	await waitFor(() => expect(note()).not.toBeNull());
	await aWhile();
	expect(note()).not.toBeNull();
	onEachOther = false;
	await isFree();
	await waitFor(() => expect(note()).toBeNull());
}, 60_000);

it("takes back what a press said once the drawing is shown as text", async () => {
	const user = userEvent.setup();
	await openCovered();
	await user.click(approve());
	await waitFor(() => expect(note()).not.toBeNull());
	await user.click(screen.getByRole("button", { name: "show it as text" }));
	await waitFor(() => expect(note()).toBeNull());
}, 60_000);

it("lets the yes go once nothing lies on a word any more", async () => {
	const user = userEvent.setup();
	await openCovered();
	onEachOther = false;
	await isFree();
	await user.click(approve());
	await isSent();
}, 60_000);

it("lets the yes go once all of its text has been seen, by the keys alone", async () => {
	const user = userEvent.setup();
	await openCovered();

	// Back from the yes that waits, to the line before it.
	act(() => approve().focus());

	for (let tabs = 0; document.activeElement?.textContent !== "show it as text"; tabs += 1) {
		expect(tabs).toBeLessThan(4);
		await user.tab({ shift: true });
	}

	await user.keyboard("{Enter}");
	const text = await screen.findByRole("region", { name: "The diagram as text" });
	expect(text).toHaveFocus();
	expect(text).toHaveTextContent("b[Payouts]");
	expect(screen.queryByText(/could not be drawn/)).toBeNull();

	await isFree();
	await user.keyboard("{Meta>}{Enter}{/Meta}");
	await isSent();
}, 60_000);

it("goes back to the drawing, whose words still are covered", async () => {
	const user = userEvent.setup();
	await openCovered();
	await user.click(screen.getByRole("button", { name: "show it as text" }));
	await user.click(await screen.findByRole("button", { name: "Show the drawing" }));
	expect(screen.queryByRole("region", { name: "The diagram as text" })).toBeNull();
	expect(document.body).not.toHaveFocus();
	await findLine();
}, 60_000);
