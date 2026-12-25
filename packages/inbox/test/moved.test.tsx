import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMoving } from "../src/moved.ts";

/** Where each button stands, by its words: jsdom lays nothing out. All are 40 pixels high and wide. */
let tops: ReadonlyMap<string, number> = new Map();
let pressed: Array<string> = [];

const topOf = (element: Element): number => tops.get(element.textContent) ?? -1000;

/** Where the buttons stand from now on. */
const stand = (to: Readonly<Record<string, number>>) => {
	tops = new Map(Object.entries(to));
};

beforeEach(() => {
	vi.useFakeTimers();
	stand({});
	pressed = [];

	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function box(
		this: Element,
	) {
		return new DOMRect(0, topOf(this), 40, 40);
	});

	document.elementFromPoint = (_, y) =>
		[...document.querySelectorAll("button")].find(
			(each) => y >= topOf(each) && y <= topOf(each) + 40,
		) ?? null;
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

let change = () => {};

/** Two buttons, and a third once something other than the person has changed the page (`change`). */
function Page() {
	const [changed, setChanged] = useState(false);
	const moving = useMoving();

	useEffect(() => {
		change = () => {
			moving();
			setChanged(true);
		};
	}, [moving]);

	return ["Approve", "Dismiss", ...(changed ? ["Allow"] : [])].map((words) => (
		<button key={words} type="button" onClick={() => pressed.push(words)}>
			{words}
		</button>
	));
}

/** Changes the page, whose buttons stand at `to` then. */
const changes = (to: Readonly<Record<string, number>>) => {
	act(() => {
		change();
		stand(to);
	});
};

/** A press with a pointer, or by a key. */
const press = (words: string, detail = 1) =>
	fireEvent.click(screen.getByRole("button", { name: words }), { detail });

describe("a button that something other than the person moved", () => {
	it("takes no press for 700 ms, whether they saw it before or it came into sight", () => {
		stand({ Approve: 300, Dismiss: 900 });
		render(<Page />);
		changes({ Approve: 200, Dismiss: 400 });
		press("Approve");
		vi.advanceTimersByTime(690);
		press("Approve");
		press("Dismiss");
		expect(pressed).toEqual([]);
		vi.advanceTimersByTime(20);
		press("Approve");
		press("Dismiss");
		expect(pressed).toEqual(["Approve", "Dismiss"]);
	});

	it("takes none either where it is new there", () => {
		stand({ Approve: 300, Dismiss: 400 });
		render(<Page />);
		changes({ Approve: 300, Dismiss: 400, Allow: 500 });
		press("Allow");
		press("Approve");
		expect(pressed).toEqual(["Approve"]);
	});

	it("takes one by a key, which goes to what has the focus", () => {
		stand({ Approve: 300, Dismiss: 400 });
		render(<Page />);
		changes({ Approve: 200, Dismiss: 400 });
		press("Approve", 0);
		press("Dismiss");
		expect(pressed).toEqual(["Approve", "Dismiss"]);
	});

	it("takes one where the person scrolled it there, before the change or after it", () => {
		stand({ Approve: 300, Dismiss: 400 });
		render(<Page />);
		stand({ Approve: 100, Dismiss: 200 });
		press("Approve");
		changes({ Approve: 100, Dismiss: 200, Allow: 900 });
		stand({ Approve: -300, Dismiss: -200, Allow: 500 });
		press("Allow");
		expect(pressed).toEqual(["Approve", "Allow"]);
	});
});
