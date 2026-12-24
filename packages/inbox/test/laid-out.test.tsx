import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DOCK, SightContext, TOGETHER, useLaidOut, useSight } from "../src/sight.ts";
import type { Sight } from "../src/sight.ts";
import { watching } from "./watching.ts";

/*
 * What has the focus as an ask goes over to another layout, as where a phone's keyboard comes up and the
 * dock comes to rest after the ask. The page is laid out by hand, as jsdom lays nothing out: 400 high,
 * under a phone's bar of 44, with 1000 of the ask and a dock of 150, that stands over the foot of the
 * page or rests after the ask. `data-at` says how far down the ask something is, and how high.
 */

// The real rule, which the setup has every other test go without.
vi.unmock("../src/sight.ts");

/** How high the window is: a phone's keyboard and its address bar take of it as they come. */
let windowHigh = 400;
const BAR = 44;
const ASK = 1000;
const DOCK_HIGH = 150;

let sight: Sight;
let browser: ReturnType<typeof watching>;
let left: ReturnType<typeof vi.fn<() => void>>;

interface Layout {
	/** The window's height that the page was drawn for: the window's own, unless a test says otherwise. */
	readonly drawnFor?: number;
	readonly rests?: boolean;
	readonly wide?: boolean;
	readonly theirs?: boolean;
}

function Laid({
	rests,
	wide,
	drawnFor,
	children,
}: Required<Omit<Layout, "theirs">> & { children: ReactNode }) {
	useLaidOut(`${rests} ${wide} ${drawnFor}`);

	return children;
}

function Page({ rests = false, wide = false, theirs = true, drawnFor = windowHigh }: Layout) {
	const box = useRef<HTMLDivElement>(null);
	const followed = useSight(box, { askAt: "k", turn: "1", theirs }, left);

	useLayoutEffect(() => {
		sight = followed;
	}, [followed]);

	return (
		<SightContext value={followed}>
			<button type="button">Elsewhere</button>
			<div ref={box}>
				<main style={{ overflowY: "auto" }}>
					<div data-phone-bar="" />
					<Laid rests={rests} wide={wide} drawnFor={drawnFor}>
						<p data-at="0 300">First part of it.</p>
						<p data-at="300 400">Second part of it.</p>
						<button type="button" data-at="700 40">
							Comment
						</button>
						<section {...{ [TOGETHER]: "" }} data-at="750 200">
							<div
								role="textbox"
								aria-label="Source"
								contentEditable
								suppressContentEditableWarning
								tabIndex={0}
								data-at="750 600"
							>
								<div data-at="900 20">a line of it</div>
							</div>
						</section>
						<div {...{ [DOCK]: "" }} style={rests ? undefined : { position: "sticky" }}>
							<textarea aria-label="Reply" data-in-dock="20 40" />
							<button type="button" data-in-dock="100 40">
								Approve
							</button>
						</div>
					</Laid>
				</main>
			</div>
		</SightContext>
	);
}

const main = () => screen.getByRole("main");

const numbers = (element: Element, name: string) =>
	(element.getAttribute(name) ?? "").split(" ").map(Number);

const placed = (element: Element): DOMRect => {
	const page = main();

	if (element.matches("[data-phone-bar]")) {
		return new DOMRect(0, 0, 360, BAR);
	}

	const dock = element.closest<HTMLElement>(`[${DOCK}]`);

	if (dock !== null) {
		const top = dock.style.position === "sticky" ? windowHigh - DOCK_HIGH : ASK - page.scrollTop;
		const [within = 0, high = DOCK_HIGH] = element === dock ? [] : numbers(element, "data-in-dock");

		return new DOMRect(0, top + within, 360, high);
	}

	const at = element.closest("[data-at]");
	const [top = 0, high = 0] = at === null ? [] : numbers(at, "data-at");

	return at === null
		? new DOMRect(0, 0, 360, windowHigh)
		: new DOMRect(0, top - page.scrollTop, 360, high);
};

const wait = async (ms: number) => {
	for (let gone = 0; gone < ms; gone += 100) {
		browser.tell((element) => {
			const { top, bottom } = placed(element);

			return bottom > 0 && top < windowHigh;
		});

		await act(async () => vi.advanceTimersByTimeAsync(100));
	}
};

/** Draws the ask with the page `from` down it, and gives how to draw it in another layout. */
const open = (layout: Layout, from: number) => {
	const drawn = render(<Page {...layout} />);
	const page = main();
	let at = 0;

	Object.defineProperties(page, {
		clientHeight: { get: () => windowHigh },
		scrollHeight: { get: () => ASK + DOCK_HIGH },
		scrollTop: {
			get: () => at,
			set: (to: number) => (at = Math.min(ASK + DOCK_HIGH - windowHigh, Math.max(0, to))),
		},
	});

	page.scrollTop = from;

	return (next: Layout) => drawn.rerender(<Page {...next} />);
};

const focus = (element: HTMLElement) => act(() => element.focus());

/** Scrolls the page `to` there, as the person does by a key, a scrollbar or a screen reader. */
const scroll = (to: number) => {
	main().scrollTop = to;
	fireEvent.scroll(main());
};

/** Gives the window another height, before the page is drawn for it. */
const resize = (to: number) => {
	windowHigh = to;
	vi.stubGlobal("innerHeight", to);
	// The page's end may lie higher now.
	main().scrollTop += 0;
	fireEvent(window, new Event("resize"));
};

const field = () => screen.getByRole("textbox", { name: "Reply" });

beforeEach(() => {
	windowHigh = 400;
	left = vi.fn<() => void>();
	browser = watching();
	vi.useFakeTimers({
		toFake: ["performance", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
	});
	vi.stubGlobal("innerWidth", 360);
	vi.stubGlobal("innerHeight", windowHigh);
	vi.stubGlobal("reportError", vi.fn<(error: Error) => void>());
	vi.spyOn(document.documentElement, "scrollTop", "set").mockImplementation(() => {});
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function at(
		this: Element,
	) {
		return placed(this);
	});
	// A caret is as high as its line.
	Object.defineProperty(Range.prototype, "getBoundingClientRect", {
		configurable: true,
		value(this: Range) {
			const { startContainer: node } = this;

			return placed(node.parentElement ?? document.body);
		},
	});
});

afterEach(() => {
	cleanup();
	Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("what has the focus, as the page goes over to another layout", () => {
	it("comes into view with all of the dock, as that comes to rest after the ask", () => {
		const draw = open({}, 0);
		focus(field());
		draw({ rests: true });
		// The ask's end: the dock's 150 are the last of the page.
		expect(main().scrollTop).toBe(ASK + DOCK_HIGH - windowHigh);
		expect(field()).toHaveFocus();
		expect(left).toHaveBeenCalledOnce();
	});

	it("comes out from under the dock, as that goes back over the page", () => {
		const draw = open({ rests: true }, 400);
		focus(screen.getByRole("button", { name: "Comment" }));
		draw({ rests: false });
		expect(placed(screen.getByRole("button", { name: "Comment" })).bottom).toBe(
			windowHigh - DOCK_HIGH,
		);
	});

	it("comes into view as a wide screen's layout becomes a phone's", () => {
		const draw = open({ wide: true }, 0);
		focus(field());
		draw({ rests: true, wide: false });
		expect(main().scrollTop).toBe(ASK + DOCK_HIGH - windowHigh);
	});

	it("moves nothing where it can be seen already", () => {
		const draw = open({ rests: true }, 500);
		focus(screen.getByRole("button", { name: "Comment" }));
		draw({ rests: false });
		draw({ rests: true });
		expect(main().scrollTop).toBe(500);
		// Nor where the dock around it can't be seen whole: it stands at 1020 to 1060 of the page.
		main().scrollTop = 680;
		focus(field());
		draw({ rests: true, wide: true });
		expect(main().scrollTop).toBe(680);
		expect(left).not.toHaveBeenCalled();
	});

	it("is brought there once: whoever scrolls on is never taken back", () => {
		const draw = open({}, 0);
		focus(field());
		draw({ rests: true });
		main().scrollTop = 100;
		fireEvent.scroll(main());
		draw({ rests: true });
		expect(main().scrollTop).toBe(100);
	});

	it("moves nothing where nothing of the ask has it", () => {
		const draw = open({}, 0);
		draw({ rests: true });
		expect(main().scrollTop).toBe(0);
		focus(screen.getByRole("button", { name: "Elsewhere" }));
		draw({ rests: false });
		draw({ rests: true });
		expect(main().scrollTop).toBe(0);
		expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();
	});

	it("comes into view where the move isn't theirs too", () => {
		const draw = open({ theirs: false }, 0);
		focus(field());
		draw({ theirs: false, rests: true });
		expect(main().scrollTop).toBe(ASK + DOCK_HIGH - windowHigh);
	});

	it.each([
		["with all of its panel where there's room", 200, 950 - 300],
		["alone where the panel is taller than that", 600, 920 - 300],
	])("is the caret's line in an editor taller than the window, %s", (_name, high, to) => {
		const draw = open({ rests: true }, 600);
		const source = screen.getByRole("textbox", { name: "Source" });
		source.closest("section")?.setAttribute("data-at", `750 ${high}`);
		focus(source);
		window.getSelection()?.setPosition(screen.getByText("a line of it").firstChild, 3);
		scroll(600);
		resize(300);
		draw({ rests: true });
		expect(main().scrollTop).toBe(to);
		expect(source).toHaveFocus();
	});
});

describe("what the person scrolled away from themselves", () => {
	it.each([
		["a button of the dock", () => screen.getByRole("button", { name: "Approve" })],
		["the field, with what was typed", field],
	])("stays where it is as the window's height changes: %s", (_name, find) => {
		const draw = open({ rests: true }, ASK);
		const focused = find();
		focus(focused);

		if (focused === field()) {
			fireEvent.change(field(), { target: { value: "typed" } });
		}

		scroll(200);

		// A phone's address bar goes and comes, and its keyboard goes.
		for (const to of [460, 400, 660]) {
			resize(to);
			draw({ rests: true });
			fireEvent.scroll(main());
			expect(main().scrollTop).toBe(200);
		}

		expect(focused).toHaveFocus();
		expect(left).not.toHaveBeenCalled();
	});

	it("is kept in sight again once they've come back to it", () => {
		const draw = open({ rests: true }, ASK);
		focus(field());
		scroll(200);
		scroll(ASK);
		resize(200);
		draw({ rests: true });
		const { top, bottom } = placed(field());
		expect(top).toBeGreaterThanOrEqual(BAR);
		expect(bottom).toBeLessThanOrEqual(200);
	});

	it("stays where it is where the address bar goes under their finger as they scroll", () => {
		const draw = open({ rests: true }, ASK);
		focus(field());
		fireEvent.touchMove(main());
		resize(460);
		scroll(200);
		draw({ rests: true });
		expect(main().scrollTop).toBe(200);
	});

	it("isn't told by a scroll of the browser's own, between the window's change and the page's", () => {
		const draw = open({ rests: true }, ASK);
		focus(field());
		resize(150);
		fireEvent.scroll(main());
		draw({ rests: true });
		expect(placed(field()).bottom).toBeLessThanOrEqual(150);
	});
});

describe("what has been seen, as the page goes over to another layout", () => {
	it("holds back a yes to what the page only went past", async () => {
		const draw = open({}, 0);
		await wait(700);
		focus(field());
		draw({ rests: true });
		await wait(700);
		fireEvent.click(screen.getByRole("button", { name: "Approve" }));
		expect(sight.ask(() => {})).toBe("shown");
		// To what hadn't been on screen, right under the dock at first.
		expect(main().scrollTop).toBeLessThan(ASK + DOCK_HIGH - windowHigh);
	});

	it("leaves the page where a press for yes has just taken it", async () => {
		const draw = open({}, 0);
		await wait(700);
		const approve = screen.getByRole("button", { name: "Approve" });
		focus(approve);
		fireEvent.click(approve);
		expect(sight.ask(() => {})).toBe("shown");
		const went = main().scrollTop;
		draw({ rests: true });
		await wait(700);
		expect(main().scrollTop).toBe(went);
		expect(sight.isMoved()).toBe(false);
	});

	it("isn't the person's scroll, after a press for yes", async () => {
		const draw = open({}, 0);
		await wait(700);
		fireEvent.click(screen.getByRole("button", { name: "Approve" }));
		expect(sight.ask(() => {})).toBe("shown");
		// Then they go into the field, and the keyboard comes up.
		fireEvent.click(field());
		focus(field());
		draw({ rests: true });
		fireEvent.scroll(main());
		expect(main().scrollTop).toBe(ASK + DOCK_HIGH - windowHigh);
		expect(sight.isMoved()).toBe(false);
		main().scrollTop -= 100;
		fireEvent.scroll(main());
		expect(sight.isMoved()).toBe(true);
	});
});
