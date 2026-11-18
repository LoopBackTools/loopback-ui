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
	if (days === 0) return clock(date);
	if (days > 0 && days <= 6) return `${DAYS[date.getDay()] ?? ""} ${clock(date)}`;
	return `${dayOfMonth(date)} ${clock(date)}`;
};

/** The day something happened: "today", or the date ("12 Nov"), with the year when not this one. */
export const dayLabel = (iso: string, now: Date): string => {
	const date = new Date(iso);
	if (daysAfter(date, now) === 0) return "today";
	return date.getFullYear() === now.getFullYear()
		? dayOfMonth(date)
		: `${dayOfMonth(date)} ${date.getFullYear()}`;
};
