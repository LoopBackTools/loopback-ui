/*
 * The page's clock as the person has it: when something was on the glass for them to see, and when they
 * pressed. A page that is busy comes to both later.
 */

/** How long to wait for a frame, in milliseconds: a window that is covered or hidden may never get one. */
const DRAWN_MS = 2000;

/**
 * Calls `then` once what is written into the page now has been drawn, or after `DRAWN_MS` where no frame
 * comes. Answers what calls it off.
 */
export const onceDrawn = (then: () => void): (() => void) => {
	let frame = 0;

	const is = () => {
		off();
		then();
	};

	const timer = setTimeout(is, DRAWN_MS);

	const off = () => {
		cancelAnimationFrame(frame);
		clearTimeout(timer);
	};

	// A frame is drawn once what is asked for it has run, so before the next one.
	frame = requestAnimationFrame(() => {
		frame = requestAnimationFrame(is);
	});

	return off;
};

/**
 * When an event happened, on the clock of `performance.now()`, and not when the page came to it. A time
 * that can't be on that clock, as some places count theirs from 1970, is taken as now.
 */
export const timeOf = ({ timeStamp }: Event): number => {
	const now = performance.now();

	return timeStamp > 0 && timeStamp <= now ? timeStamp : now;
};
