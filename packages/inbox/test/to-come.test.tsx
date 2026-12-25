import type { ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mermaid from "mermaid";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
	tells: new Set<() => void>(),
}));

// oxlint-disable-next-line anti-slop/no-module-mocking -- a seam in the inbox to hand it another rule would be a way around the rule
vi.mock("../src/sight.ts", async (original) => {
	const sight: Sight = {
		ask: () => "shown",
		onStage: () => {},
		undrawn: () => {},
		onSaid: () => {},
		isMoved: () => null,
		waits: () => "Diagram",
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

const comes = (presses: number, isFinal = true) =>
	act(() => {
		holds.toCome = { presses, isFinal };

		for (const tell of holds.tells) {
			tell();
		}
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

const MORE = "There's more to see in the diagram.";

/** The dock's own line under the note, once a yes has waited long enough for it. */
const line = () => screen.findByText(new RegExp(`^${MORE}`), { selector: "p" }, { timeout: 5000 });

beforeEach(async () => {
	holds.toCome = { presses: 0, isFinal: true };

	render(
		<Host reader={READER}>
			<main>
				<AskDetail ask={ask} />
			</main>
		</Host>,
	);

	await screen.findAllByText(/One/, undefined, { timeout: 10_000 });
});

afterEach(cleanup);

it("says with each press how many more are to come, and nothing of it with the last", async () => {
	const user = userEvent.setup();
	comes(3);
	await user.click(await screen.findByRole("button", { name: /^Approve/ }));

	const note = screen.getByRole("alert");
	expect(note).toHaveTextContent(
		"Not sent yet. Here's what you hadn't seen. 3 more parts after this.",
	);
	comes(1);
	expect(note).toHaveTextContent("Here's what you hadn't seen. One more part after this.");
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
	expect(screen.getByText(/3 more parts after this/)).toBeVisible();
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
