import { Check } from "@phosphor-icons/react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WalledContext } from "../src/context.tsx";
import type { Walled } from "../src/context.tsx";
import { foldNotes } from "@loopbacktools/client";
import type { ReactNode } from "react";
import { AskBackButton, DismissButton, Dock, DockButton } from "../src/dock.tsx";
import { dockAside } from "../src/review/commenting.tsx";

/**
 * A review's moves as Chrome lays them out, by how the dock draws them: as they are, keycaps and
 * all; compact, without the keycaps and at a tighter padding; and bare, without the icons beside
 * their words too. Measured in the playground at 15px (the UX-9 report).
 */
const WIDTHS = {
	full: { Approve: 174, "Request changes": 151, "Ask back": 118, Dismiss: 103 },
	compact: { Approve: 108, "Request changes": 147, "Ask back": 114, Dismiss: 99 },
	bare: { Approve: 80, "Request changes": 143, "Ask back": 86, Dismiss: 99 },
} as const;

/** The gap between two moves: 8 as they are, 6 in a dock that draws them closer. */
const gapOf = (fit: keyof typeof WIDTHS) => (fit === "full" ? 8 : 6);

/** Dismiss as its × alone and Ask back as its icon alone, in a squeezed dock. */
const ALONE = { Dismiss: 40, "Ask back": 42 } as const;

/** A count of edits beside the moves, "✎ 7 edits", or in a short dock "✎ 7", and the gap after it. */
const CHIP = { full: 118, short: 54, gap: 8 } as const;

/** How wide the dock's moves may run, as the window gives it room. */
let room = 800;

/** A move's name, its keycaps' words left out. */
const nameOf = (move: Element) => {
	const keys = move.querySelector("kbd")?.parentElement?.textContent ?? "";

	return (move.textContent ?? "").replace(keys, "").trim();
};

/**
 * Where a move sits as a browser's flex row would wrap the dock's moves `room` wide: jsdom lays
 * nothing out, so the moves are laid out here from their widths in the dock's fit, row by row.
 */
function layOut(this: Element): DOMRect {
	const row = this.parentElement;
	const dock = this.closest<HTMLElement>(".surface-dock");

	if (row === null || dock === null || this.tagName !== "BUTTON") {
		return new DOMRect();
	}

	const drawn = dock.dataset.fit;

	const fit =
		drawn === "bare" ? "bare" : drawn === "compact" || drawn === "short" ? "compact" : "full";

	// A count of edits keeps its own width at the row's left: the moves have what is left.
	const chip =
		dock.querySelector("[data-edits]") === null
			? 0
			: (drawn === "short" || drawn === "bare" ? CHIP.short : CHIP.full) + CHIP.gap;

	const { squeeze } = dock.dataset;
	const widths: Readonly<Record<string, number>> = WIDTHS[fit];

	// A squeezed dock draws Dismiss, then Ask back too, by its icon alone.
	const widthOf = (name: string): number => {
		if (squeeze !== undefined && name === "Dismiss") {
			return ALONE.Dismiss;
		}

		if (squeeze === "ask" && name === "Ask back") {
			return ALONE["Ask back"];
		}

		return widths[name] ?? 100;
	};

	let line = 0;
	let used = 0;

	for (const move of row.children) {
		const width = widthOf(nameOf(move));

		if (used > 0 && used + gapOf(fit) + width > room - chip) {
			line += 1;
			used = 0;
		}

		used += (used > 0 ? gapOf(fit) : 0) + width;

		if (move === this) {
			return new DOMRect(0, line * 46, width, 38);
		}
	}

	return new DOMRect();
}

/** What the window's resizes would tell the dock, as a browser's ResizeObserver does. */
let resized: Array<() => void> = [];

beforeEach(() => {
	room = 800;
	resized = [];
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(layOut);
	// The dock's own width: its moves' room and its padding and edge.
	vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function (this: Element) {
		return this.classList.contains("surface-dock") ? room + 26 : 0;
	});
	vi.stubGlobal(
		"ResizeObserver",
		class {
			readonly #changed: () => void;
			constructor(changed: () => void) {
				this.#changed = changed;
			}
			observe() {
				resized.push(this.#changed);
			}
			unobserve() {}
			disconnect() {
				resized = resized.filter((each) => each !== this.#changed);
			}
		},
	);
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

/** A count of edits beside a review's moves: "✎ 7 edits". */
const edits = () =>
	dockAside({
		mode: "inline",
		tree: foldNotes([]),
		comments: 0,
		onComments: () => {},
		count: 0,
		edits: 7,
	}).aside;

/** A review's dock, as a wide screen draws it, or a phone's; beside its moves a hint, or a count of edits. */
const reviewDock = (phone = false, aside: ReactNode = "1 open comment") => (
	<Dock phone={phone} error={null} aside={aside}>
		<DockButton tone="primary" icon={<Check size={16} />} keys onClick={() => {}}>
			Approve
		</DockButton>
		<DockButton tone="secondary" onClick={() => {}}>
			Request changes
		</DockButton>
		<AskBackButton loading={false} disabled={false} onClick={() => {}} />
		<DismissButton loading={false} disabled={false} onClick={() => {}} />
	</Dock>
);

/** The review's dock behind `walled`, or with no wall. */
const behind = (walled: Walled | null) => (
	<WalledContext value={walled}>{reviewDock()}</WalledContext>
);

const dock = (): HTMLElement => {
	const found = document.querySelector<HTMLElement>(".surface-dock");

	if (found === null) {
		throw new Error("There is no dock.");
	}

	return found;
};

/** Resizes the window: the dock's room changes, and its observer hears it. */
const resize = (to: number) => {
	room = to;
	act(() => {
		for (const changed of resized) {
			changed();
		}
	});
};

describe("a wide dock's moves in the room it has", () => {
	it("draws them as they are, keycaps and all, where they fit on one row", () => {
		render(reviewDock());
		expect(dock().dataset.fit).toBeUndefined();
	});

	it("leaves the keycaps out where they would wrap the moves onto a second row", () => {
		room = 520;
		render(reviewDock());
		expect(dock().dataset.fit).toBe("compact");
		// The keys still press the main move, and assistive technology is still told.
		expect(screen.getByRole("button", { name: /Approve/ })).toHaveAttribute(
			"aria-keyshortcuts",
			"Meta+Enter Control+Enter",
		);
	});

	it("leaves the icons beside the words out too where one row needs it, as in UX-9's 458-wide dock", () => {
		room = 432;
		render(reviewDock());
		expect(dock().dataset.fit).toBe("bare");
	});

	it("draws Dismiss as its × alone before they wrap, still named Dismiss", () => {
		room = 400;
		render(reviewDock());
		expect(dock().dataset).toMatchObject({ fit: "bare", squeeze: "dismiss" });
		const dismiss = screen.getByRole("button", { name: "Dismiss" });
		expect(dismiss).toHaveAttribute("title", "Dismiss");
		expect(screen.getByText("Dismiss")).toHaveClass("group-data-squeeze/dock:sr-only");
	});

	it("then Ask back as its icon alone, Approve and Request changes keeping their words", () => {
		room = 340;
		render(reviewDock());
		expect(dock().dataset).toMatchObject({ fit: "bare", squeeze: "ask" });
		expect(screen.getByRole("button", { name: "Ask back" })).toHaveAttribute("title", "Ask back");
		expect(screen.getByRole("button", { name: /Approve/ })).not.toHaveAttribute("title");
	});

	it("wraps onto two rows only where no way of drawing them fits one, keeping the icons where that takes no more rows", () => {
		room = 300;
		render(reviewDock());
		// Short draws the moves as compact does: only a count of edits beside them is shorter.
		expect(dock().dataset.fit).toBe("short");
	});

	describe("with a count of edits beside them, which never wraps", () => {
		it("leaves the keycaps out first", () => {
			room = 640;
			render(reviewDock(false, edits()));
			expect(dock().dataset.fit).toBe("compact");
		});

		it("then shortens the count to its pencil and its number, before the icons go", () => {
			room = 590;
			render(reviewDock(false, edits()));
			expect(dock().dataset.fit).toBe("short");
			expect(screen.getByText("7 edits")).toHaveClass("group-data-[fit=short]/dock:sr-only");
			expect(screen.getByText("7")).toHaveAttribute("aria-hidden", "true");
		});

		it("then leaves the icons out", () => {
			room = 500;
			render(reviewDock(false, edits()));
			expect(dock().dataset.fit).toBe("bare");
		});

		it("keeps the count on the moves' row, never above them", () => {
			render(reviewDock(false, edits()));

			const row = dock()
				.querySelector("[data-edits]")
				?.closest(String.raw`.has-\[\[data-edits\]\]\:flex-nowrap`);

			expect(row).not.toBeNull();
		});
	});

	it("wraps them bare where the icons would take another row", () => {
		room = 240;
		render(reviewDock());
		expect(dock().dataset.fit).toBe("bare");
	});

	it.each<[string, Walled]>([
		["an owner's", { line: "Back on Monday.", onSubscribe: () => {} }],
		["a member's", { line: "Back on Monday." }],
	])("fits them as the window is resized once %s wall has lifted", (_, wall) => {
		// Walled as the ask opens, then again over moves already fitted.
		const { rerender } = render(behind(wall));
		rerender(behind(null));
		expect(dock().dataset.fit).toBeUndefined();
		resize(520);
		expect(dock().dataset.fit).toBe("compact");
		rerender(behind(wall));
		resize(432);
		rerender(behind(null));
		expect(dock().dataset.fit).toBe("bare");
		resize(520);
		expect(dock().dataset.fit).toBe("compact");
		resize(800);
		expect(dock().dataset.fit).toBeUndefined();
	});

	it("fits them again as the window is resized, either way", () => {
		render(reviewDock());
		resize(432);
		expect(dock().dataset.fit).toBe("bare");
		resize(520);
		expect(dock().dataset.fit).toBe("compact");
		resize(900);
		expect(dock().dataset.fit).toBeUndefined();
	});

	it("marks the keycaps and the icons beside words to go where the dock is fitted, Dismiss's × kept", () => {
		room = 432;
		render(reviewDock());
		const keys = document.querySelector("kbd")?.parentElement;
		expect(keys).toHaveClass("group-data-fit/dock:hidden");
		const approveIcon = screen.getByRole("button", { name: /Approve/ }).querySelector("svg");
		expect(approveIcon?.parentElement).toHaveClass("group-data-[fit=bare]/dock:hidden");
		const dismissIcon = screen.getByRole("button", { name: "Dismiss" }).querySelector("svg");
		expect(dismissIcon?.parentElement).not.toHaveClass("group-data-[fit=bare]/dock:hidden");
	});

	it("never fits a phone's dock, which has no keycaps and shares its rows", () => {
		room = 300;
		render(reviewDock(true));
		expect(dock().dataset.fit).toBeUndefined();
		expect(document.querySelector("kbd")).toBeNull();
	});
});
