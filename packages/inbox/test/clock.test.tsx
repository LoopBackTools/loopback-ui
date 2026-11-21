import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useNow } from "../src/index.ts";

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

/** Something drawn with the time, as each comment's age is. */
function Age() {
	return <span>{useNow()}</span>;
}

it("keeps one clock for the page, however many draw with it", () => {
	const intervals = vi.spyOn(globalThis, "setInterval");

	const view = render(
		<>
			<Age />
			<Age />
			<Age />
			<Age />
			<Age />
		</>,
	);

	expect(intervals).toHaveBeenCalledTimes(1);
	view.unmount();
	render(<Age />);
	expect(intervals).toHaveBeenCalledTimes(2);
});

it("ticks every caller at once, each reading the same time", async () => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date(2026, 10, 19, 9, 0, 0));

	const { container } = render(
		<>
			<Age />
			<Age />
		</>,
	);

	await act(() => vi.advanceTimersByTimeAsync(30_000));
	const times = [...container.querySelectorAll("span")].map((each) => Number(each.textContent));
	expect(times).toEqual([Date.now(), Date.now()]);
});

it("gives something mounted between ticks the time it mounts, not the last tick's", () => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date(2026, 10, 19, 9, 0, 0));
	const { container, rerender } = render(<Age />);
	act(() => {
		vi.advanceTimersByTime(29_000);
	});
	rerender(
		<>
			<Age />
			<Age />
		</>,
	);
	const times = [...container.querySelectorAll("span")].map((each) => Number(each.textContent));
	// Both read the same time, the one it was when the second mounted.
	expect(times).toEqual([Date.now(), Date.now()]);
});
