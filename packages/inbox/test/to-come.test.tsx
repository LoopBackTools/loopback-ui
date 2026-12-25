import type { ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mermaid from "mermaid";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import type { Sight } from "../src/sight.ts";
import { Host, READER, stamped } from "./host.tsx";
import { common } from "./kinds.ts";

/*
 * What the dock says while a drawing takes several presses to go through. How many it takes is worked
 * out in sight-box.test.ts, from where everything stands; here it is given.
 */

const holds = vi.hoisted(() => ({
	toCome: { presses: 0, isFinal: true },
	isAllSeen: false,
	isMoved: false,
	next: vi.fn(() => "shown" as const),
	back: vi.fn(() => true),
	tells: new Set<() => void>(),
}));

// oxlint-disable-next-line anti-slop/no-module-mocking -- a seam in the inbox to hand it another rule would be a way around the rule
vi.mock("../src/sight.ts", async (original) => {
	const sight: Sight = {
		ask: () => "shown",
		next: holds.next,
		back: holds.back,
		onStage: () => {},
		undrawn: () => {},
		onSaid: () => {},
		isMoved: () => holds.isMoved,
		waits: () => (holds.isAllSeen ? null : "Diagram"),
		outOfSight: () => false,
		toCome: () => holds.toCome,
		follow: (tell) => {
			holds.tells.add(tell);

			return () => holds.tells.delete(tell);
		},
		forget: () => {},
		onLaidOut: () => {},
	};

	return { ...(await original<object>()), useSight: () => sight };
});

// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out.
vi.spyOn(mermaid, "render").mockImplementation(async () => ({
	svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><text>drawn</text></svg>',
	diagramType: "pie",
}));

const tellAll = () => {
	for (const tell of holds.tells) {
		tell();
	}
};

const comes = (presses: number, isFinal = true) =>
	act(() => {
		holds.toCome = { presses, isFinal };
		tellAll();
	});

/** All of it has been on screen. */
const isAllSeen = () =>
	act(() => {
		holds.isAllSeen = true;
		tellAll();
	});

const ask = {
	...common,
	...stamped("person-1"),
	id: "to-come",
	kind: "review",
	status: "awaiting_human",
	waiting: true,
	plan: false,
	prompt: {
		title: "A diagram",
		content: [{ type: "diagram", syntax: "mermaid", source: "flowchart LR\n  a[One] --> b[Two]" }],
	},
} satisfies ReviewAsk;

const review = (
	<Host reader={READER}>
		<main>
			<AskDetail ask={ask} />
		</main>
	</Host>
);

const MORE = "There's more to see in the diagram.";

/** The dock's own line under the note, once a yes has waited long enough for it. */
const line = () => screen.findByText(new RegExp(`^${MORE}`), { selector: "p" }, { timeout: 5000 });

beforeEach(async () => {
	holds.toCome = { presses: 0, isFinal: true };
	holds.isAllSeen = false;
	holds.isMoved = false;
	vi.clearAllMocks();

	render(review);

	await screen.findAllByText(/One/, undefined, { timeout: 10_000 });
});

afterEach(() => {
	cleanup();
	document.head.querySelector("style:last-of-type")?.remove();
	vi.mocked(Element.prototype.getBoundingClientRect).mockRestore?.();
	Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
});

it("says with each press how many more are to come, and nothing of it with the last", async () => {
	const user = userEvent.setup();
	comes(3);
	await user.click(await screen.findByRole("button", { name: /^Approve/ }));

	const note = screen.getByRole("alert");
	expect(note).toHaveTextContent(
		"Not sent yet. Here's what you hadn't seen. 3 more parts after this.",
	);
	comes(1);
	expect(note).toHaveTextContent("Here's what you hadn't seen. 1 more part after this.");
	comes(0);
	expect(note).toHaveTextContent(/^Not sent yet\. Here's what you hadn't seen\.$/);
	// Nor where nobody can say how many.
	comes(Number.POSITIVE_INFINITY);
	expect(note).toHaveTextContent(/^Not sent yet\. Here's what you hadn't seen\.$/);
}, 30_000);

it("is read out once, when the count stays so, and is there to see before", async () => {
	const user = userEvent.setup();
	comes(0, false);
	await user.click(await screen.findByRole("button", { name: /^Approve/ }));
	expect(screen.getByText(/Here's what you hadn't seen/)).toBeVisible();
	expect(screen.queryByRole("alert")).toBeNull();
	comes(3, false);
	expect(screen.getByText(/3 more parts/)).toBeVisible();
	expect(screen.queryByRole("alert")).toBeNull();
	comes(2);
	expect(screen.getByRole("alert")).toHaveTextContent("2 more parts after this.");
}, 30_000);

it("offers the drawing's text where many are to come, and not for a few", async () => {
	const user = userEvent.setup();
	comes(2);
	expect((await line()).textContent).toBe(MORE);
	comes(3);
	expect((await line()).textContent).toBe(`${MORE} You can also show it as text.`);
	// One Tab from the move the person has just pressed, which keeps the focus.
	const approve = screen.getByRole("button", { name: /^Approve/ });
	await user.click(approve);
	expect(approve).toHaveFocus();
	await user.tab({ shift: true });
	expect(screen.getByRole("button", { name: "show it as text" })).toHaveFocus();
	await user.keyboard("{Enter}");
	expect(await screen.findByRole("region", { name: "The diagram as text" })).toBeVisible();
}, 30_000);

/** Puts the dock below the window's foot, or its yes back into sight, with the browser's top layer. */
const scrollAway = (isYesInSight = false) => {
	Object.assign(HTMLElement.prototype, { showPopover: () => {} });
	// jsdom takes what is in the top layer for hidden, and gives it no focus.
	const shows = document.createElement("style");
	shows.textContent = "[popover] { display: block !important }";
	document.head.append(shows);

	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function at(
		this: Element,
	) {
		return new DOMRect(0, isYesInSight && this.matches("[data-yes]") ? 100 : 5000, 300, 40);
	});
};

const named = (name: RegExp) => screen.getByRole("button", { name });
const way = () => document.querySelector("[data-said] [hidden]");
const said = () => document.querySelector("[data-said]");
const approve = () => screen.getByRole("button", { name: /^Approve/ });

describe("where the line stands by itself", () => {
	it("has the way on in it, which keeps the focus till it leads back to the yes", async () => {
		const user = userEvent.setup();
		comes(3);
		scrollAway();
		approve().focus();
		await user.keyboard("{Enter}");
		const next = named(/^Next part, 3 left$/);
		expect(next).toHaveFocus();
		expect(way()).toBeNull();

		comes(1);
		await user.keyboard("{Enter}");
		expect(holds.next).toHaveBeenCalledOnce();
		expect(named(/^Next part, 1 left$/)).toBe(next);
		expect(next).toHaveFocus();
		expect(said()).toHaveTextContent("1 more part after this.");

		comes(0);
		isAllSeen();
		expect(within(screen.getByRole("alert")).getByText(/./).textContent).toBe(
			"That was all of it.",
		);
		expect(named(/^Back to Approve$/)).toBe(next);
		expect(next).toHaveFocus();

		holds.back.mockReturnValueOnce(false);
		await user.keyboard("{Enter}");
		expect(next).toHaveFocus();
		await user.keyboard("{Enter}");
		expect(said()).toBeNull();
		expect(screen.queryByText("That was all of it.")).toBeNull();
		expect(approve()).toHaveFocus();
	}, 30_000);

	it("is read out once where the last part was the end of it", async () => {
		const user = userEvent.setup();
		scrollAway();
		await user.click(approve());
		expect(said()).toHaveTextContent("Not sent yet. Here's what you hadn't seen.");
		expect(screen.queryByRole("alert")).toBeNull();
		isAllSeen();
		expect(screen.getByRole("alert")).toHaveTextContent(/^That was all of it\.$/);
	}, 30_000);

	it("is read out where more is to come, though nobody can say how much", async () => {
		const user = userEvent.setup();
		scrollAway();
		await user.click(approve());

		expect(await screen.findByRole("alert")).toHaveTextContent(
			/^Not sent yet\. Here's what you hadn't seen\.$/,
		);
		expect(named(/^Next part$/)).toBeVisible();
	}, 30_000);

	it("has the focus also where React draws all of it twice, as in development", async () => {
		cleanup();
		render(<StrictMode>{review}</StrictMode>);
		await screen.findAllByText(/One/, undefined, { timeout: 10_000 });
		const user = userEvent.setup();
		scrollAway();
		approve().focus();
		await user.keyboard("{Enter}");
		expect(named(/^Next part$/)).toHaveFocus();
	}, 30_000);

	it("lets no other move be pressed by a second tap on the way back", async () => {
		const user = userEvent.setup();
		scrollAway();
		await user.click(approve());
		isAllSeen();
		await user.click(named(/^Back to Approve$/));
		const since = performance.now();
		const clicked = vi.fn();
		const dismiss = screen.getByRole("button", { name: "Dismiss" });
		dismiss.addEventListener("click", clicked);
		await user.click(dismiss);
		expect(clicked).not.toHaveBeenCalled();
		await act(() => vi.waitFor(() => expect(performance.now()).toBeGreaterThan(since + 600)));
		dismiss.addEventListener("click", (event) => event.stopPropagation());
		await user.click(dismiss);
		expect(clicked).toHaveBeenCalledOnce();
	}, 30_000);

	it("has none where the yes is in sight, nor where it stands in the dock", async () => {
		const user = userEvent.setup();
		comes(3);
		await user.click(approve());
		expect(screen.queryByRole("button", { name: /^Next part/ })).toBeNull();
		expect(approve()).toHaveFocus();
		scrollAway(true);
		await user.click(approve());
		expect(said()).toHaveTextContent("3 more parts after this.");
		expect(way()).not.toBeNull();
		expect(approve()).toHaveFocus();
		isAllSeen();
		expect(screen.queryByText("That was all of it.")).toBeNull();
	}, 30_000);

	it("goes as the person moves the page, and no key presses anything then", async () => {
		const user = userEvent.setup();
		scrollAway();
		approve().focus();
		await user.keyboard("{Enter}");
		isAllSeen();
		expect(named(/^Back to Approve$/)).toHaveFocus();
		holds.isMoved = true;
		act(() => void window.dispatchEvent(new Event("scroll")));
		expect(said()).toBeNull();
		expect(screen.queryByText(/Not sent yet|all of it/)).toBeNull();
		expect(document.activeElement).toBe(document.querySelector(".surface-dock"));
		await user.keyboard("{Enter}");
		expect(holds.back).not.toHaveBeenCalled();
	}, 30_000);
});
