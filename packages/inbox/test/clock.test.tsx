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
