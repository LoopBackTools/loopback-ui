import type { ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { useWorkings } from "../src/diagram/working.ts";
import { hasCovered } from "../src/diagram/covered.ts";
import { DOCK, OURS, SAID, STAGED } from "../src/marks.ts";
import { Host, READER, readBy, stamped } from "./host.tsx";
import { common } from "./kinds.ts";

/*
 * A drawing the person has changed so that something lies on a word of it: it stays a drawing, for them to
 * move that off again, and nothing holds back their yes. Its text is there in the source, by the keys alone.
 */

/** Whether every word of the drawing is in the same place. Its lines as text are always apart. */
let onEachOther = false;

let sent: Array<unknown> = [];
let lines = new Map<Node, number>();

/** Where a word is laid out: on a line of its own, in the middle of the window. */
const placeOf = (text: Node): DOMRect => {
	const line = lines.get(text) ?? lines.size;
	lines.set(text, line);
	const inDrawing = text.parentElement?.closest(".react-flow") !== null;
	const apart = 300 + 24 * (line % 12);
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
	onEachOther = false;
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
	const stage = document.querySelector(`[${STAGED}]`);
	expect(stage !== null && hasCovered(stage)).toBe(true);
};

const approve = () => screen.getByRole("button", { name: /^Approve/ });

it("stays a drawing, and one press on the yes sends it", async () => {
	const user = userEvent.setup();
	await openCovered();
	// Longer than a drawing of the agent's takes to give way to its source.
	await act(async () => {
		await new Promise<void>((resolve) => {
			setTimeout(resolve, 1500);
		});
	});
	expect(screen.queryByText(/could not be drawn/)).toBeNull();
	expect(reportError).not.toHaveBeenCalled();
	expect(approve()).not.toHaveAccessibleDescription();
	await user.click(approve());
	await waitFor(() => expect(sent).toHaveLength(1), { timeout: 10_000 });
}, 60_000);

it("has its text in the source, by the keys alone", async () => {
	const user = userEvent.setup();
	await openCovered();
	act(() => screen.getByRole("button", { name: "Source" }).focus());
	await user.keyboard("{Enter}");
	const source = await screen.findByRole("textbox", { name: "Mermaid source" });
	expect(source).toHaveTextContent("b[Payouts]");
}, 60_000);
