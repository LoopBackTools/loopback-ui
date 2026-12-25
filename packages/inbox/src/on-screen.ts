/**
 * How much of a part of an ask has been on screen: the part's height in strips, each seen once it has
 * stood on screen for `LONG_ENOUGH`. Nothing here reads the page: `sight.ts` measures it.
 */

/** How long a strip stands on screen before it has been seen, in milliseconds. */
export const LONG_ENOUGH = 500;

/** What rounding may leave unseen at a part's edges, or between two strips, in pixels. */
const EDGE = 1.5;

/** A run of a part's height, in pixels from its top. */
export interface Strip {
	readonly from: number;
	readonly to: number;
}

/** A strip on screen now, and since when without a break. */
interface Standing extends Strip {
	readonly since: number;
}

/** A part as it is laid out now, and what of it is on screen. */
export interface Measured {
	readonly width: number;
	readonly height: number;
	/** Whether it holds a picture, whose height says how much of it had loaded. */
	readonly picture: boolean;
	/** What of its height is on screen now: `null` where none is. */
	readonly visible: Strip | null;
}

/** What is known of a part: how it was laid out when last measured, and what of it has been seen. */
export interface Looked {
	readonly width: number;
	readonly height: number;
	readonly seen: ReadonlyArray<Strip>;
	readonly standing: ReadonlyArray<Standing>;
	/** When the last of it had been seen: `null` while some hasn't. */
	readonly whole: number | null;
}

/** Strips as few as they can be, in order: those that touch, but for rounding, are one. */
const joined = (strips: ReadonlyArray<Strip>): ReadonlyArray<Strip> => {
	const out: Array<Strip> = [];

	for (const strip of strips.toSorted((one, other) => one.from - other.from)) {
		const last = out.at(-1);

		if (last !== undefined && strip.from <= last.to + EDGE) {
			out[out.length - 1] = { from: last.from, to: Math.max(last.to, strip.to) };
		} else {
			out.push(strip);
		}
	}

	return out;
};

/** The first strip of a part `height` high that isn't among `seen`: `null` where all of it is. */
const gapIn = (seen: ReadonlyArray<Strip>, height: number): Strip | null => {
	let at = 0;

	for (const strip of joined(seen)) {
		if (strip.from > at + EDGE) {
			return { from: at, to: strip.from };
		}

		at = Math.max(at, strip.to);
	}

	return at < height - EDGE ? { from: at, to: height } : null;
};

/** The first strip of a part that hasn't been seen: `null` where all of it has. */
export const unseenOf = (looked: Looked): Strip | null =>
	looked.whole === null
		? (gapIn(looked.seen, looked.height) ?? { from: 0, to: looked.height })
		: null;

/** Whether some of a part that hasn't been seen isn't on screen now either, by `visible`, what of it is. */
export const isBeyond = ({ seen, height }: Looked, visible: Strip | null): boolean =>
	gapIn(visible === null ? seen : [...seen, visible], height) !== null;

/**
 * Whether the first `line` pixels of what hasn't been seen are on screen, and only need to stay there:
 * then a press needn't go anywhere. What may be missing of them is less than any strip still unseen, so
 * where this is so, standing there always leaves less unseen.
 */
export const isShowing = (visible: Strip | null, unseen: Strip, line: number): boolean =>
	visible !== null &&
	visible.from <= unseen.from + EDGE / 3 &&
	visible.to >= Math.min(unseen.from + line, unseen.to) - EDGE / 3;

/** What stands on screen now: what stood and still shows, since when it did, and the rest from now. */
const standingNow = (
	was: ReadonlyArray<Standing>,
	visible: Strip | null,
	now: number,
): ReadonlyArray<Standing> => {
	if (visible === null || visible.to <= visible.from) {
		return [];
	}

	const kept = was
		.flatMap((strip): ReadonlyArray<Standing> => {
			const from = Math.max(strip.from, visible.from);
			const to = Math.min(strip.to, visible.to);

			return to > from ? [{ from, to, since: strip.since }] : [];
		})
		.toSorted((one, other) => one.from - other.from);

	const out: Array<Standing> = [];
	let at = visible.from;

	for (const strip of kept) {
		if (strip.from > at) {
			out.push({ from: at, to: strip.from, since: now });
		}

		out.push(strip);
		at = strip.to;
	}

	if (at < visible.to) {
		out.push({ from: at, to: visible.to, since: now });
	}

	return out;
};

/**
 * What is known of a part once it is measured at `now`. A part laid out at another size than it was is
 * the same part where all of it had been seen, as another width or text size leaves it; where only some
 * had, it starts again, as its strips are no longer the same words. A picture that changed its height at
 * the same width has loaded, or shows something else, and starts again however much of it was seen.
 */
export const look = (was: Looked | undefined, measured: Measured, now: number): Looked => {
	const { width, height, picture, visible } = measured;
	const sameWidth = was !== undefined && Math.abs(was.width - width) <= 1;
	const same = sameWidth && Math.abs(was.height - height) <= 1;

	if (was !== undefined && was.whole !== null && (same || !(picture && sameWidth))) {
		return { ...was, width, height };
	}

	const known = same ? was : undefined;
	const standing = standingNow(known?.standing ?? [], visible, now);
	const long = standing.filter(({ since }) => now - since >= LONG_ENOUGH);
	const seen = joined([...(known?.seen ?? []), ...long.map(({ from, to }) => ({ from, to }))]);
	// Something drawn with no height leaves nothing unseen of it, and hasn't been seen for all that.
	const all = seen.length > 0 && gapIn(seen, height) === null;

	return {
		width,
		height,
		seen,
		standing,
		whole: all ? Math.max(0, ...long.map(({ since }) => since + LONG_ENOUGH)) : null,
	};
};
