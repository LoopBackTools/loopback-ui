import { isSnoozed } from "@loopbacktools/client";
import type { Ask, AskRef, InboxState } from "@loopbacktools/client";
import { Predicate } from "effect";
import {
	useCallback,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type { RefObject } from "react";
import { askKey, needsMe, refOf } from "./asks.ts";

const WIDE = "(min-width: 768px)";

const wideQuery = (): MediaQueryList | null =>
	typeof window === "undefined" || !Predicate.isFunction(window.matchMedia)
		? null
		: window.matchMedia(WIDE);

/**
 * Whether there is room for the list and an ask side by side. A phone answers with its own controls
 * at the bottom of the screen, within reach of a thumb; without a way to tell, it is a wide screen.
 */
export const useWide = (): boolean =>
	useSyncExternalStore(
		(changed) => {
			const query = wideQuery();
			query?.addEventListener("change", changed);

			return () => query?.removeEventListener("change", changed);
		},
		() => wideQuery()?.matches ?? true,
		() => true,
	);

/**
 * How long the page waits once it is back before it does anything of it, in milliseconds: the signs of
 * its coming back come together (in view, focused, online), and each one starts the wait afresh, so a
 * burst counts once.
 */
const BACK_AFTER = 300;

/**
 * Runs `returned` as the person comes back to the page: into view, its window focused again, or online
 * again. Once for each burst of those, a moment after the last, and never while the page is out of view.
 */
export const useOnReturn = (returned: () => void): void => {
	const settled = useEffectEvent(returned);

	useEffect(() => {
		let waiting: ReturnType<typeof setTimeout> | undefined;

		// Going out of view lets go of the wait too: the page is back once it is in view again.
		const back = () => {
			clearTimeout(waiting);
			waiting =
				document.visibilityState === "hidden"
					? undefined
					: setTimeout(() => {
							settled();
						}, BACK_AFTER);
		};

		document.addEventListener("visibilitychange", back);
		window.addEventListener("focus", back);
		window.addEventListener("online", back);

		return () => {
			clearTimeout(waiting);
			document.removeEventListener("visibilitychange", back);
			window.removeEventListener("focus", back);
			window.removeEventListener("online", back);
		};
	}, []);
};

/** The least time between two tries the page makes by itself, in milliseconds. */
const TRY_AT_MOST_EVERY = 10_000;

/**
 * Runs `attempt` as the person comes back to the page (`useOnReturn`) where one is `due`, and not
 * again for ten seconds: someone going back and forth between two windows doesn't ask a server that is
 * down over and over.
 */
export const useTryOnReturn = (due: boolean, attempt: () => void): void => {
	const tried = useRef(Number.NEGATIVE_INFINITY);

	useOnReturn(() => {
		const now = Date.now();

		if (due && now - tried.current >= TRY_AT_MOST_EVERY) {
			tried.current = now;
			attempt();
		}
	});
};

/**
 * The ask to open once `current` has been answered: the next one awaiting the person, below it in
 * the list, or above it if it was last. `null` when nothing else awaits them.
 */
export const nextAfter = (queue: ReadonlyArray<Ask>, current: AskRef): AskRef | null => {
	const key = askKey(current);
	const position = queue.findIndex((ask) => askKey(ask) === key);
	const rest = queue.filter((ask) => askKey(ask) !== key);
	const next = rest[Math.max(position, 0)] ?? rest.at(-1);

	return next === undefined ? null : refOf(next);
};

/**
 * The ask the inbox shows: the one the person picked, or else the top one that needs them, so
 * something that needs them is never hidden behind a "pick one" screen. A snoozed ask doesn't open
 * by itself.
 */
export const focusOf = (inbox: InboxState, picked: AskRef | null, now: number): AskRef | null => {
	if (picked !== null) {
		return picked;
	}

	const top = inbox.open.find((ask) => needsMe(ask, now));

	return top === undefined ? null : refOf(top);
};

/** Which side of whose asks an ask is on: the person's own agents', or other people's agents'. */
export const sideOf = (ask: Pick<Ask, "owner">, me: string): Filter =>
	ask.owner === me ? "mine" : "others";

/**
 * The asks the person's own agents raised, which their store holds (`owner`), for "My agents"; the
 * rest, other people's agents', for "Team agents".
 */
export const whose = (inbox: InboxState, me: string, filter: Filter): InboxState => {
	const shown = (ask: Ask) => sideOf(ask, me) === filter;

	return { ...inbox, open: inbox.open.filter(shown), recent: inbox.recent.filter(shown) };
};

/** Whether anyone else's agents have asked here; only then is there a choice of whose asks to show. */
export const shared = (inbox: InboxState, me: string | undefined): boolean =>
	me !== undefined && [...inbox.open, ...inbox.recent].some((ask) => ask.owner !== me);

/** Which asks the list shows: the person's own agents', or other people's agents'. */
export type Filter = "mine" | "others";

const FILTER_KEY = "loopback.filter";

/**
 * Whose asks the list shows, as the person last left it in this browser: their own agents' unless
 * they left it on other people's (a browser that remembers the old "all" starts on their own).
 */
export const useFilter = () => {
	const [filter, setFilter] = useState<Filter>(() => {
		try {
			return localStorage.getItem(FILTER_KEY) === "others" ? "others" : "mine";
		} catch {
			return "mine";
		}
	});

	const choose = useCallback((next: Filter) => {
		setFilter(next);

		try {
			localStorage.setItem(FILTER_KEY, next);
		} catch {
			// Remembered for this tab only.
		}
	}, []);

	return [filter, choose] as const;
};

/**
 * The narrowest an ask's card is drawn on a wide screen, beside the list or a review's comments: room
 * for a plan's dock, the widest, to keep its moves to two rows (`fitMoves`). What is beside it gives
 * way first, down to its own narrowest.
 */
export const ASK_MIN = 360;

/** An element's width as it is laid out, followed as it changes: `null` until it has one. */
export const useWidthOf = (ref: RefObject<HTMLElement | null>): number | null => {
	const [width, setWidth] = useState<number | null>(null);

	useLayoutEffect(() => {
		const element = ref.current;

		if (element === null) {
			return undefined;
		}

		const measure = () => setWidth(element.clientWidth > 0 ? element.clientWidth : null);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);

		return () => observer.disconnect();
	}, [ref]);

	return width;
};

/** The window's width in CSS pixels, followed as it is resized or zoomed. */
export const useWindowWidth = (): number =>
	useSyncExternalStore(
		(changed) => {
			window.addEventListener("resize", changed);

			return () => window.removeEventListener("resize", changed);
		},
		() => window.innerWidth,
		() => 1280,
	);

/**
 * A review's comments column, in pixels, beside the card on a wide screen: as UX-7 set it, 36% of the
 * window held between 280 and A48-0's 360 by default (`commentsDefault`). The person can drag it as
 * the list is dragged, from 280 to the larger of 360 and half the window (`commentsWidest`).
 */
export const COMMENTS = { min: 280, max: 360 } as const;

/** The comments column's width where the person hasn't set one, in a window `window` wide. */
export const commentsDefault = (window: number): number =>
	Math.round(Math.min(COMMENTS.max, Math.max(COMMENTS.min, 0.36 * window)));

/** The widest the person can set the comments column in a window `window` wide. */
export const commentsWidest = (window: number): number =>
	Math.max(COMMENTS.max, Math.round(window / 2));

/** The gap between an ask's card and its comments column (`Frame`). */
export const COLUMN_GAP = 12;

/**
 * The widest the comments column can be drawn beside an ask's card in `room` (the width beside the
 * list): never so wide that the card is narrower than its narrowest (`ASK_MIN`), which its dock
 * needs for its moves on two rows. `room` is `null` before it is laid out, when nothing holds it in.
 * Under the column's own narrowest, there is no room for the column at all.
 */
export const commentsRoomIn = (room: number | null): number =>
	room === null ? Number.POSITIVE_INFINITY : room - COLUMN_GAP - ASK_MIN;

const COMMENTS_KEY = "loopback.comments";

const keptComments = (): number | null => {
	try {
		const saved = Number(localStorage.getItem(COMMENTS_KEY));

		return Number.isFinite(saved) && saved > 0 ? Math.round(Math.max(COMMENTS.min, saved)) : null;
	} catch {
		return null;
	}
};

/**
 * The comments column's width as the person last set it in this browser, by dragging its edge or
 * with the arrow keys: `null` until they have, or since they set it back, when it follows the window
 * (`commentsDefault`). Never under its narrowest; a window narrower than the one it was set in draws
 * it narrower (`commentsRoomIn`), keeping it for a wider one.
 */
export const useCommentsWidth = () => {
	const [width, setWidth] = useState(keptComments);

	const resize = (next: number | null) => {
		const kept = next === null ? null : Math.round(Math.max(COMMENTS.min, next));

		setWidth(kept);

		try {
			if (kept === null) {
				localStorage.removeItem(COMMENTS_KEY);
			} else {
				localStorage.setItem(COMMENTS_KEY, String(kept));
			}
		} catch {
			// Remembered for this tab only.
		}
	};

	return [width, resize] as const;
};

const SIDEBAR_KEY = "loopback.sidebar";

/** The inbox list's width in pixels: wide enough that titles wrap to two lines, not five. */
export const SIDEBAR = { min: 280, max: 560, initial: 400 } as const;

/**
 * What a wide screen's canvas takes from its width besides the list (`Inbox`): 12 at its left, as
 * above and below the list, 16 from the list to what is open, and 16 from that to the right edge. The
 * card open beside the list has no margins of its own to add (`Frame`).
 */
export const CANVAS_AROUND = 12 + 16 + 16;

/**
 * The widest the list is drawn in a canvas `room` wide: as the person set it (`width`), unless that
 * would leave the ask beside it narrower than its narrowest (`ASK_MIN`), and never narrower than the
 * list's own narrowest. `room` is `null` before the canvas is laid out.
 */
export const listWidthIn = (width: number, room: number | null): number =>
	room === null ? width : Math.max(SIDEBAR.min, Math.min(width, room - CANVAS_AROUND - ASK_MIN));

/**
 * The width to remember as the person moves an edge to `next`, where the window lets it be drawn no
 * wider than `widest`: past that, the width they had (`chosen`) unless they went wider still, so
 * reaching for more room than the window has never narrows what they chose for a wider one.
 */
export const resizedTo = (chosen: number, next: number, widest: number): number =>
	next > widest ? Math.max(chosen, next) : next;

const clampWidth = (width: number) =>
	Math.round(Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, width)));

/** The inbox list's width, as the person last left it in this browser. */
export const useSidebarWidth = () => {
	const [width, setWidth] = useState(() => {
		try {
			const saved = Number(localStorage.getItem(SIDEBAR_KEY));

			return Number.isFinite(saved) && saved > 0 ? clampWidth(saved) : SIDEBAR.initial;
		} catch {
			return SIDEBAR.initial;
		}
	});

	const resize = (next: number) => {
		const clamped = clampWidth(next);
		setWidth(clamped);

		try {
			localStorage.setItem(SIDEBAR_KEY, String(clamped));
		} catch {
			// Remembered for this tab only.
		}
	};

	return [width, resize] as const;
};

const COLLAPSED_KEY = "loopback.sidebar.collapsed";

/**
 * Whether the list is folded to a rail of icons on a wide screen, as the person last left it in this
 * browser: more of the canvas for the ask, and every waiting ask still a click away.
 */
export const useSidebarCollapsed = () => {
	const [collapsed, setCollapsed] = useState(() => {
		try {
			return localStorage.getItem(COLLAPSED_KEY) === "yes";
		} catch {
			return false;
		}
	});

	const toggle = () => {
		setCollapsed((was) => {
			try {
				if (was) {
					localStorage.removeItem(COLLAPSED_KEY);
				} else {
					localStorage.setItem(COLLAPSED_KEY, "yes");
				}
			} catch {
				// Remembered for this tab only.
			}

			return !was;
		});
	};

	return [collapsed, toggle] as const;
};

/** Whether a foldable section of the list is open, as the person last left it in this browser. */
const useFold = (key: string, initially: boolean) => {
	const [open, setOpen] = useState(() => {
		try {
			const kept = localStorage.getItem(key);

			return kept === null ? initially : kept === "open";
		} catch {
			return initially;
		}
	});

	const toggle = () => {
		setOpen((was) => {
			try {
				localStorage.setItem(key, was ? "closed" : "open");
			} catch {
				// Remembered for this tab only.
			}

			return !was;
		});
	};

	return [open, toggle] as const;
};

/**
 * Whether the Recent section is open. Closed by default: what has been answered stays a click
 * away without competing with what still needs the person.
 */
export const useRecentOpen = () => useFold("loopback.recent", false);

/**
 * Whether the Waiting on the agent section is open. Closed on every visit, however it was left on the
 * last, and through one as the person leaves it, whatever takes the list's place meanwhile, so the inbox
 * holds it: those asks are the agent's move, not the person's, so they stay a click away and the list
 * holds only what needs them.
 */
export const useTheirsOpen = () => {
	const [open, setOpen] = useState(false);

	return [open, () => setOpen((was) => !was)] as const;
};

/** Whether the Snoozed section is open. Open by default: a snoozed ask is still the person's. */
export const useSnoozedOpen = () => useFold("loopback.snoozed", true);

/** "now", "5 min", "3 hr", "2 d". */
export const age = (iso: string, now: number): string => {
	const minutes = Math.floor((now - Date.parse(iso)) / 60_000);

	if (minutes < 1) {
		return "now";
	}

	if (minutes < 60) {
		return `${minutes} min`;
	}

	const hours = Math.floor(minutes / 60);

	if (hours < 24) {
		return `${hours} hr`;
	}

	return `${Math.floor(hours / 24)} d`;
};

/** How long ago something was, in a sentence: "just now", "2 min ago". */
export const ago = (iso: string, now: number): string => {
	const when = age(iso, now);

	return when === "now" ? "just now" : `${when} ago`;
};

/** The longest a browser's timer waits: past it, the timer fires at once. */
const LONGEST_WAIT = 2_147_483_647;

/** When the first of `asks` the person snoozed wakes, or of `times` comes, after `now`, if any does. */
const nextWake = (
	asks: ReadonlyArray<Ask>,
	times: ReadonlyArray<string>,
	now: number,
): number | undefined => {
	let soonest: number | undefined;

	const wakes = asks.flatMap(({ status, snoozedUntil }) =>
		snoozedUntil !== undefined && isSnoozed({ status, snoozedUntil }, now) ? [snoozedUntil] : [],
	);

	for (const time of [...wakes, ...times]) {
		const at = Date.parse(time);

		if (at > now && (soonest === undefined || at < soonest)) {
			soonest = at;
		}
	}

	return soonest;
};

/**
 * The page's one clock, which every `useNow` reads: the time it last ticked, those drawing with it,
 * the half-minute tick that runs while any do, and each caller's soonest wake from a snooze.
 */
interface Clock {
	now: number;
	readonly listeners: Set<() => void>;
	ticking: ReturnType<typeof setInterval> | undefined;
	readonly wakes: Map<object, number>;
	waking: ReturnType<typeof setTimeout> | undefined;
}

const clock: Clock = {
	now: Date.now(),
	listeners: new Set<() => void>(),
	ticking: undefined,
	wakes: new Map<object, number>(),
	waking: undefined,
};

/** Moves the clock to now, and everything drawn with it. */
const tick = () => {
	clock.now = Date.now();

	for (const listener of clock.listeners) {
		listener();
	}
};

/**
 * Draws with the clock: the half-minute tick runs while anything does. The first to draw with it, as
 * nothing kept it current before, and anything that starts drawing with it while it is more than a
 * second behind, move it, and everything drawn with it, to now: a card opened between ticks shows
 * its ages and snooze times from when it opened, not from the last tick, and every reader still
 * reads the same time.
 */
const subscribe = (listener: () => void) => {
	clock.listeners.add(listener);

	if (clock.ticking === undefined || Math.abs(Date.now() - clock.now) > 1000) {
		tick();
	}

	if (clock.ticking === undefined) {
		clock.ticking = setInterval(tick, 30_000);
	}

	return () => {
		clock.listeners.delete(listener);

		if (clock.listeners.size > 0) {
			return;
		}

		clearInterval(clock.ticking);
		clock.ticking = undefined;
	};
};

/**
 * Sets the clock to tick the moment the soonest wake comes, waiting in turns: a timer can fire early,
 * and can't wait longer than LONGEST_WAIT in one go.
 */
const scheduleWake = () => {
	clearTimeout(clock.waking);
	clock.waking = undefined;

	if (clock.wakes.size === 0) {
		return;
	}

	const soonest = Math.min(...clock.wakes.values());

	const wait = () => {
		clock.waking = setTimeout(
			() => {
				if (Date.now() < soonest) {
					wait();
				} else {
					clock.waking = undefined;
					tick();
				}
			},
			Math.min(Math.max(soonest - Date.now(), 0), LONGEST_WAIT),
		);
	};

	wait();
};

/**
 * The current time, from the page's one clock: it ticks every half minute so ages stay true, and
 * again the moment the first of `asks` the person snoozed wakes, or of `times` comes, as a pause's end
 * does, so an ask is back where it belongs then, not up to half a minute late. Every caller reads the same time, so one caller's `asks` move every
 * other's: the inbox passes its open asks, and whatever is drawn in it follows.
 */
export const useNow = (
	asks: ReadonlyArray<Ask> = [],
	times: ReadonlyArray<string> = [],
): number => {
	const now = useSyncExternalStore(
		subscribe,
		() => clock.now,
		() => clock.now,
	);

	const wakes = nextWake(asks, times, now);
	useEffect(() => {
		if (wakes === undefined) {
			return undefined;
		}

		const caller = {};
		clock.wakes.set(caller, wakes);
		scheduleWake();

		return () => {
			clock.wakes.delete(caller);
			scheduleWake();
		};
	}, [wakes]);

	return now;
};
