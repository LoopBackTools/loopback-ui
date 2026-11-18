import { describe, expect, it } from "vitest";
import { dayLabel, untilLabel } from "../src/time.ts";

// Dates built in local time, so the zone the tests run in doesn't matter.
const now = new Date(2026, 10, 18, 14, 30); // Wed 18 Nov

describe("when a snoozed ask wakes", () => {
	it("says a time today as the time", () =>
		expect(untilLabel(new Date(2026, 10, 18, 18, 0).toISOString(), now)).toBe("18:00"));

	it("says this week's as the day and time", () =>
		expect(untilLabel(new Date(2026, 10, 19, 9, 0).toISOString(), now)).toBe("Thu 09:00"));

	it("says a later one as the date and time", () =>
		expect(untilLabel(new Date(2026, 10, 30, 9, 0).toISOString(), now)).toBe("30 Nov 09:00"));
});

describe("the day something happened", () => {
	it("says today, or the date", () => {
		expect(dayLabel(new Date(2026, 10, 18, 8).toISOString(), now)).toBe("today");
		expect(dayLabel(new Date(2026, 10, 12, 8).toISOString(), now)).toBe("12 Nov");
		expect(dayLabel(new Date(2025, 10, 12, 8).toISOString(), now)).toBe("12 Nov 2025");
	});
});
