const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
] as const;

const twoDigits = (value: number) => String(value).padStart(2, "0");

/** "09:00", on the 24-hour clock. */
const clock = (date: Date) => `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;

/** "12 Nov". */
const dayOfMonth = (date: Date) => `${date.getDate()} ${MONTHS[date.getMonth()] ?? ""}`;

/** How many calendar days `date` is after `now`'s, in the person's own time zone. */
const daysAfter = (date: Date, now: Date): number =>
	Math.round(
		(new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() -
			new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
			86_400_000,
	);

/**
 * When something later wakes, as the person reads it: the time today ("18:00"), the day and time
 * within the week ahead ("Thu 09:00"), or else the date and time ("24 Nov 09:00").
 */
export const untilLabel = (iso: string, now: Date): string => {
	const date = new Date(iso);
	const days = daysAfter(date, now);

	if (days === 0) {
		return clock(date);
	}

	if (days > 0 && days <= 6) {
		return `${DAYS[date.getDay()] ?? ""} ${clock(date)}`;
	}

	return `${dayOfMonth(date)} ${clock(date)}`;
};

/** The day something happened: "today", or the date ("12 Nov"), with the year when not this one. */
export const dayLabel = (iso: string, now: Date): string => {
	const date = new Date(iso);

	if (daysAfter(date, now) === 0) {
		return "today";
	}

	return date.getFullYear() === now.getFullYear()
		? dayOfMonth(date)
		: `${dayOfMonth(date)} ${date.getFullYear()}`;
};

/** "14:02" today, "yesterday", or the date ("12 Nov"), with the year when not this one. */
const dayOrTime = (iso: string, now: Date): string => {
	const date = new Date(iso);
	const days = daysAfter(date, now);

	if (days === 0) {
		return clock(date);
	}

	if (days === -1) {
		return "yesterday";
	}

	return dayLabel(iso, now);
};

/**
 * When something on a closed ask happened, as its header says it, DXI-0 and E40-0: "at 14:02"
 * today, "yesterday", or "on 12 Nov".
 */
export const whenLabel = (iso: string, now: Date): string => {
	const said = dayOrTime(iso, now);

	if (said === "yesterday") {
		return said;
	}

	return daysAfter(new Date(iso), now) === 0 ? `at ${said}` : `on ${said}`;
};

/** When someone wrote what a closed ask shows of theirs, beside their name: "14:10", or "12 Nov". */
export const stampLabel = (iso: string, now: Date): string => dayOrTime(iso, now);

/**
 * The times the snooze menu offers from `now`, as E8Q-0 lists them: in an hour; this evening at
 * 18:00, while it is before 18:00; tomorrow at 09:00; and next Monday at 09:00, a week on when today
 * is Monday, and left out on a Sunday, when it is tomorrow morning. Each by the board's word for it; the menu shows its time beside it (`untilLabel`).
 */
export const snoozeChoices = (
	now: Date,
): ReadonlyArray<{ readonly label: string; readonly until: Date }> => {
	/** `hours` o'clock, `days` after today, in the person's own time zone. */
	const at = (days: number, hours: number) =>
		new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hours);

	const evening = at(0, 18);
	const tomorrow = at(1, 9);
	const monday = at((8 - now.getDay()) % 7 || 7, 9);

	return [
		{ label: "In an hour", until: new Date(now.getTime() + 3_600_000) },
		...(now < evening ? [{ label: "This evening", until: evening }] : []),
		{ label: "Tomorrow morning", until: tomorrow },
		// On a Sunday, next week's Monday morning is tomorrow morning: offered once, as tomorrow.
		...(monday.getTime() === tomorrow.getTime() ? [] : [{ label: "Next week", until: monday }]),
	];
};
