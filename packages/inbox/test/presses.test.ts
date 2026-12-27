import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWERS, newPresses } from "../src/presses.ts";
import type { Held, Presses } from "../src/presses.ts";

let presses: Presses;

beforeEach(() => {
	vi.useFakeTimers();
	presses = newPresses();
	presses.shows("plan, version 1", "as it began");
});

afterEach(() => {
	vi.useRealTimers();
});

/** Presses a yes, or sends the person's own words, after each of `waits` in milliseconds: which went. */
const pressed = (waits: ReadonlyArray<number>, isTheirWords = false) =>
	waits.map((wait) => {
		vi.advanceTimersByTime(wait);

		return presses.answers(isTheirWords) === null;
	});

describe("an answer pressed", () => {
	it("goes at once, and again and again, where nothing new has come", () => {
		presses.shows("plan, version 1", "as it began");
		expect(pressed([0, 50, 50])).toEqual([true, true, true]);
	});

	it.each([
		["a yes", false],
		["what they wrote", true],
	])("is held within 700 ms of a new version, and goes after that: %s", (_, isTheirWords) => {
		presses.shows("plan, version 2", "as it is now");
		expect(pressed([690], isTheirWords)).toEqual([false]);
		expect(pressed([710], isTheirWords)).toEqual([true]);

		presses.shows("another ask", "as it began");
		expect(pressed([750], isTheirWords)).toEqual([true]);
	});

	it.each([
		["a yes", false],
		["what they wrote", true],
	])(
		"is held for 2 s after the page went on by itself, and goes after that: %s",
		(_, isTheirWords) => {
			presses.wentOn();
			presses.shows("another ask", "as it began");
			expect(pressed([1950], isTheirWords)).toEqual([false]);
			expect(pressed([710], isTheirWords)).toEqual([true]);
		},
	);

	it("is held by a word in the thread where it is a yes, and not where they wrote it", () => {
		presses.shows("plan, version 1", "with a word more");
		expect(pressed([100], true)).toEqual([true]);
		presses.shows("plan, version 1", "with two words more");
		expect(pressed([100], false)).toEqual([false]);
	});

	it("is held for as long as the presses go on that began before it, until a pause", () => {
		expect(pressed([0])).toEqual([true]);
		vi.advanceTimersByTime(100);
		presses.shows("plan, version 2", "as it is now");
		expect(pressed([150, 250, 250, 250, 250])).toEqual([false, false, false, false, false]);
		expect(pressed([710, 50])).toEqual([true, true]);
	});

	it("is held where what it is on has just moved, and so are those that follow it at once", () => {
		vi.advanceTimersByTime(1000);
		presses.moved();
		expect(presses.answers(false)).toEqual({ why: "moved", inARow: 1 });
		expect(pressed([650, 650, 710])).toEqual([false, false, true]);
	});

	it("goes where what moved was pressed, and sent nothing", () => {
		vi.advanceTimersByTime(1000);
		presses.moved();
		expect(pressed([10])).toEqual([true]);
	});

	it("says how many in a row have been held, however often something new comes", () => {
		const held = [2, 3, 4].map((version) => {
			vi.advanceTimersByTime(1000);
			presses.shows(`plan, version ${version}`, `as version ${version} came`);

			return presses.answers(false);
		});

		expect(held).toEqual([1, 2, 3].map((inARow) => ({ why: "new", inARow })));
		vi.advanceTimersByTime(750);
		expect(presses.answers(false)).toBeNull();
	});
});

/** An event on `target` that happened `ago` milliseconds before the page came to it. */
const happens = (
	target: EventTarget,
	type: string,
	of: KeyboardEventInit & MouseEventInit = {},
	ago = 0,
) => {
	const { key = "", detail = 0 } = of;
	const init = { bubbles: true, cancelable: true, ...of };

	const event = type.startsWith("key")
		? new KeyboardEvent(type, { ...init, key })
		: new MouseEvent(type, { ...init, detail });

	Object.defineProperty(event, "timeStamp", { value: performance.now() - ago });

	return target.dispatchEvent(event);
};

const newVersion = () => presses.shows("plan, version 2", "as it is now");

describe("a press that takes a while", () => {
	let button: HTMLButtonElement;
	let unfollow: () => void;
	let lost: Array<Held>;
	/** Whether each click on the button, or a key on it, sent an answer. */
	let went: Array<boolean>;

	beforeEach(() => {
		button = document.createElement("button");
		button.setAttribute(ANSWERS, "");
		button.addEventListener("click", () => went.push(presses.answers(false) === null));
		document.body.append(button);
		went = [];
		lost = [];
		unfollow = presses.follow();
		presses.onHeld((held) => lost.push(held));
		vi.advanceTimersByTime(5000);
	});

	afterEach(() => {
		vi.restoreAllMocks();
		unfollow();
		button.remove();
	});

	const click = () => happens(button, "click", { detail: 1 });

	it("counts from when a pointer went down, however long it is held", () => {
		happens(button, "pointerdown");
		vi.advanceTimersByTime(100);
		newVersion();
		vi.advanceTimersByTime(900);
		happens(button, "pointerup");
		click();
		expect(went).toEqual([false]);

		vi.advanceTimersByTime(900);
		happens(button, "pointerdown");
		happens(button, "pointerup");
		click();
		expect(went).toEqual([false, true]);
		vi.runAllTimers();
		expect(lost).toEqual([]);
	});

	it("counts from when Space went down, and not from when it repeats", () => {
		happens(button, "keydown", { key: " " });
		vi.advanceTimersByTime(100);
		newVersion();
		vi.advanceTimersByTime(900);
		happens(button, "keydown", { key: " ", repeat: true });
		happens(button, "keyup", { key: " " });
		happens(button, "click");
		expect(went).toEqual([false]);
	});

	it("counts from its own time where nothing went down before it, as a screen reader's", () => {
		happens(document.body, "pointerdown");
		vi.advanceTimersByTime(100);
		newVersion();
		happens(document.body, "pointerup");
		vi.advanceTimersByTime(900);
		happens(button, "click");
		expect(went).toEqual([true]);
	});

	it.each([
		["Space", "keydown", { key: " " }],
		["a pointer", "pointerdown", { detail: 1 }],
	])("forgets %s that was down as they left the window", (_, down, of) => {
		happens(button, down, of);
		vi.spyOn(document, "hasFocus").mockReturnValue(false);
		window.dispatchEvent(new Event("blur"));
		vi.advanceTimersByTime(20_000);
		newVersion();
		vi.advanceTimersByTime(20_000);
		happens(button, "click", of);
		expect(went).toEqual([true]);
	});

	it("counts from its beginning where a frame of the page takes the focus meanwhile", () => {
		happens(button, "pointerdown");
		newVersion();
		vi.spyOn(document, "hasFocus").mockReturnValue(true);
		window.dispatchEvent(new Event("blur"));
		vi.advanceTimersByTime(1000);
		happens(button, "pointerup");
		happens(button, "click", { detail: 1 });
		expect(went).toEqual([false]);
	});

	it.each([["Control", "Alt"], ["Meta"]])(
		"begins with no other key that is down, as a screen reader's own are: %s",
		(...keys) => {
			for (const key of keys) {
				happens(document.body, "keydown", { key });
			}

			newVersion();
			vi.advanceTimersByTime(1000);
			happens(button, "click");
			expect(went).toEqual([true]);
		},
	);

	it("keeps the beginning of Space as another key comes up", () => {
		happens(document.body, "keydown", { key: "Tab", code: "Tab" });
		happens(button, "keydown", { key: " ", code: "Space" });
		vi.advanceTimersByTime(50);
		happens(button, "keyup", { key: "Tab", code: "Tab" });
		vi.advanceTimersByTime(50);
		newVersion();
		vi.advanceTimersByTime(1000);
		happens(button, "keyup", { key: " ", code: "Space" });
		happens(button, "click");
		expect(went).toEqual([false]);
	});

	it("counts from the first of two keys that are down", () => {
		happens(button, "keydown", { key: " ", code: "Space" });
		vi.advanceTimersByTime(50);
		newVersion();
		vi.advanceTimersByTime(1000);
		happens(button, "keydown", { key: "Enter", code: "Enter" });
		happens(button, "click");
		vi.advanceTimersByTime(1000);
		happens(button, "keyup", { key: " ", code: "Space" });
		happens(button, "click");
		expect(went).toEqual([false, false]);
	});

	it("forgets a key whose coming up a Mac kept back, as ⌘ comes up", () => {
		happens(button, "keydown", { key: " ", code: "Space" });
		happens(button, "keydown", { key: "Meta", code: "MetaLeft" });
		happens(button, "keyup", { key: "Meta", code: "MetaLeft" });
		vi.advanceTimersByTime(20_000);
		newVersion();
		vi.advanceTimersByTime(1000);
		happens(button, "click");
		expect(went).toEqual([true]);
	});

	it("begins anew after a click that Enter made, though Enter is still down", () => {
		happens(button, "keydown", { key: "Enter" });
		happens(button, "click");
		vi.advanceTimersByTime(100);
		newVersion();
		vi.advanceTimersByTime(1000);
		happens(button, "click");
		expect(went).toEqual([true, true]);
	});

	it("is one press of Enter for as long as that is down, on a button that answers alone", () => {
		const elsewhere = document.createElement("button");
		document.body.append(elsewhere);
		const enter = { key: "Enter" };
		// What the browser does with a key it may act on is click the button that has the focus.
		expect(happens(button, "keydown", enter)).toBe(true);
		expect(happens(button, "keydown", { ...enter, repeat: true })).toBe(false);
		expect(happens(elsewhere, "keydown", { ...enter, repeat: true })).toBe(true);
		expect(happens(button, "keydown", { key: "Tab", repeat: true })).toBe(true);
		elsewhere.remove();
	});

	it("counts from when it happened, where the page comes to it late", () => {
		newVersion();
		vi.advanceTimersByTime(900);
		happens(button, "pointerdown", {}, 650);
		happens(button, "pointerup", {}, 600);
		happens(button, "click", { detail: 1 }, 600);
		expect(went).toEqual([false]);
	});

	it.each([
		["a pointer", ["pointerdown", "pointerup"], {}],
		["Space", ["keydown", "keyup"], { key: " " }],
	] as const)(
		"is told of where something new takes the button from under %s",
		(_, [down, up], of) => {
			happens(button, down, of);
			vi.advanceTimersByTime(100);
			newVersion();
			button.remove();
			vi.advanceTimersByTime(900);
			happens(document.body, up, of);
			vi.runAllTimers();
			expect(lost).toEqual([{ why: "new", inARow: 1 }]);
		},
	);

	it.each([
		["dragged away", () => happens(document.body, "pointerup", { clientX: 40 })],
		["cancelled", () => happens(document.body, "pointercancel")],
	])("isn't told of where it was %s", (_, end) => {
		happens(button, "pointerdown");
		newVersion();
		button.remove();
		end();
		vi.runAllTimers();
		expect(lost).toEqual([]);
	});

	it("isn't told of on a button that answers nothing, nor where nothing new has come", () => {
		button.removeAttribute(ANSWERS);
		happens(button, "pointerdown");
		newVersion();
		button.remove();
		happens(document.body, "pointerup");
		vi.runAllTimers();

		document.body.append(button);
		button.setAttribute(ANSWERS, "");
		vi.advanceTimersByTime(1000);
		happens(button, "pointerdown");
		button.remove();
		happens(document.body, "pointerup");
		vi.runAllTimers();
		expect(lost).toEqual([]);
	});
});

describe("what waits for the pointer to come up", () => {
	it("goes at once where none is down, and as soon as one is up", () => {
		const unfollow = presses.follow();
		const then = vi.fn<() => void>();
		presses.onceUp(then);
		expect(then).toHaveBeenCalledTimes(1);

		happens(document.body, "pointerdown");
		presses.onceUp(then);
		vi.advanceTimersByTime(2000);
		expect(then).toHaveBeenCalledTimes(1);
		happens(document.body, "pointerup");
		vi.runAllTimers();
		expect(then).toHaveBeenCalledTimes(2);
		unfollow();
	});
});
