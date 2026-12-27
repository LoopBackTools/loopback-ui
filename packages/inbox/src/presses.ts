import { onceDrawn, timeOf } from "./glass.ts";

/** How long what moved takes no press, and no answer goes after something new, in milliseconds. */
export const MOVED_MS = 700;

/**
 * How long no answer goes after the page went on by itself, in milliseconds, as the ask on screen was
 * answered elsewhere: nobody waits for that, so whoever was about to press needs longer to see it.
 */
export const WENT_ON_MS = 2000;

/**
 * What has come: another ask or another version of it, which any answer waits for; or a word in the
 * thread, which changes nothing about what the person wrote or picked, and holds a yes or a no alone.
 */
type News = "ask" | "word";

/** Why an answer doesn't go, and how many in a row haven't. */
export interface Held {
	readonly why: "new" | "moved";
	readonly inARow: number;
}

/**
 * How long after a pointer has let go its click may still come, in milliseconds: a finger's comes once
 * the browser has made a tap of it.
 */
const CLICK_MS = 100;

/** What a button carries that answers an ask, or may. */
export const ANSWERS = "data-answers";

/** How far a pointer may slip between going down and letting go and still press what it is on, in pixels. */
const SLIP = 10;

/** A press that has begun: when, where, and on which button that answers. */
interface Begun {
	readonly at: number;
	readonly x: number;
	readonly y: number;
	readonly on: Element | null;
}

const answerAt = ({ target }: Event): Element | null =>
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	target instanceof Element ? target.closest(`[${ANSWERS}]:enabled:not([aria-busy=true])`) : null;

type Hear = (held: Held) => void;

/** The presses of whoever is on the page, and what has come under their finger that they hadn't asked for. */
export interface Presses {
	readonly arrived: (what: News) => void;
	/** `ask` is on screen, a version of one, as it was `changedAt`: what wasn't there before is something new. */
	readonly shows: (ask: string, changedAt: string) => void;
	/** The page goes on to another ask by itself: no answer goes for `WENT_ON_MS`. */
	readonly wentOn: () => void;
	/** The press going on now is on something that has only just moved (`holdOff`). */
	readonly moved: () => void;
	/**
	 * An answer is pressed, by a pointer or a key: why it doesn't go, or `null` where it does. It is held
	 * where the press began within `MOVED_MS` of something new (`WENT_ON_MS` where the page went on by
	 * itself), or before it, and from then on so is each
	 * that follows another by less than that: a run of presses begun on what stood there never answers
	 * what stands there now. After one short pause the next one goes. `isTheirWords` is whether they
	 * wrote it, or picked it.
	 */
	readonly answers: (isTheirWords: boolean) => Held | null;
	/** Calls `then` once no pointer is down: at once, or as the press going on now has come to its end. */
	readonly onceUp: (then: () => void) => void;
	/**
	 * Hears of a press that was held, to say so on screen: one of a dock's own (`tell`), and one on a button
	 * that answers which something new took from under it, so that no click came.
	 */
	readonly onHeld: (hear: Hear) => () => void;
	/**
	 * Says that a press was held where `own` does, the dock's that heard it. If that has gone, as an answered
	 * ask's keys are heard for a moment longer than it is seen, the one on screen now says it.
	 */
	readonly tell: (held: Held, own: Hear | null) => void;
	/**
	 * Follows when each press on the page begins, until what it answers is called. A slow press is meant
	 * for what stood there as it began, however long it is held.
	 */
	readonly follow: () => () => void;
}

export const newPresses = (): Presses => {
	const cameAt = { ask: Number.NEGATIVE_INFINITY, word: Number.NEGATIVE_INFINITY };
	// What has come since an answer last went.
	const news = new Set<News>();
	// What calls off waiting for the last of each to be drawn.
	const undrawn = { ask: () => {}, word: () => {} };
	let wentOnAt = Number.NEGATIVE_INFINITY;
	let pressedAt = Number.NEGATIVE_INFINITY;
	let inARow = 0;
	let isMoved = false;
	// When the pointer that is down went down, and each key that presses, by its place on the keyboard.
	let pointer: Begun | null = null;
	const keys = new Map<string, Begun>();
	// The press that is being handled now: when it began, and when it pressed.
	let going: { readonly beganAt: number; readonly at: number } | null = null;
	const hearing = new Set<Hear>();
	// Who waits for the pointer to come up (`onceUp`).
	const waiting = new Set<() => void>();
	let shown: { readonly ask: string; readonly changedAt: string } | undefined;

	/** Something new is written into the page. It counts from when it is drawn: until then nobody has seen it. */
	const arrived = (what: News) => {
		// Until it is drawn nobody has seen it.
		cameAt[what] = Number.POSITIVE_INFINITY;
		news.add(what);
		undrawn[what]();

		undrawn[what] = onceDrawn(() => {
			cameAt[what] = performance.now();
		});
	};

	/** `event` presses now, in a press that began at `beganAt`: what it calls hears of both (`answers`). */
	const presses = (event: Event, beganAt: number | undefined) => {
		const at = timeOf(event);
		going = { beganAt: beganAt ?? at, at };

		setTimeout(() => {
			going = null;
		}, 0);
	};

	const hold = (why: Held["why"]): Held => {
		inARow += 1;

		return { why, inARow };
	};

	const isUp = () => {
		pointer = null;

		for (const then of waiting) {
			then();
		}

		waiting.clear();
	};

	/** Whether something new has come since `begun` and taken its button away, so that no click comes. */
	const isLost = ({ at, on }: Begun): boolean =>
		on !== null && !on.isConnected && Math.max(cameAt.ask, cameAt.word) > at;

	const tell = (held: Held, own: Hear | null) => {
		const hear = own !== null && hearing.has(own) ? own : [...hearing].at(-1);
		hear?.(held);
	};

	const lose = () => {
		pressedAt = performance.now();
		tell(hold("new"), null);
	};

	return {
		arrived,
		shows: (ask, changedAt) => {
			if (shown !== undefined && shown.ask !== ask) {
				arrived("ask");
			} else if (shown !== undefined && shown.changedAt !== changedAt) {
				arrived("word");
			}

			shown = { ask, changedAt };
		},
		wentOn: () => {
			wentOnAt = performance.now();
			news.add("ask");
		},
		moved: () => {
			isMoved = true;
			// Whatever hears the press has heard it by then.
			setTimeout(() => {
				isMoved = false;
			}, 0);
		},
		answers: (isTheirWords) => {
			const now = performance.now();
			const { beganAt, at } = going ?? { beganAt: now, at: now };
			const isRun = beganAt - pressedAt < MOVED_MS;

			const isNew =
				beganAt - wentOnAt < WENT_ON_MS ||
				(isTheirWords ? (["ask"] as const) : (["ask", "word"] as const)).some(
					(what) => beganAt - cameAt[what] < MOVED_MS || (isRun && news.has(what)),
				);

			pressedAt = at;

			if (isMoved) {
				// Whatever moved it, the run that began there is held like any other.
				news.add("ask");
			} else if (!isNew) {
				news.clear();
				inARow = 0;

				return null;
			}

			return hold(isNew ? "new" : "moved");
		},
		onceUp: (then) => {
			if (pointer === null) {
				then();
			} else {
				waiting.add(then);
			}
		},
		onHeld: (hear) => {
			hearing.add(hear);

			return () => hearing.delete(hear);
		},
		tell,
		follow: () => {
			const following = new AbortController();
			// Heard before anything on the page hears it.
			const first = { capture: true, signal: following.signal };

			window.addEventListener(
				"pointerdown",
				(event) => {
					const { clientX: x, clientY: y } = event;
					pointer = { at: timeOf(event), x, y, on: answerAt(event) };
				},
				first,
			);

			window.addEventListener(
				"pointerup",
				({ clientX, clientY }) => {
					const begun = pointer;

					setTimeout(() => {
						// Its click has come, or another has gone down since.
						if (begun === null || pointer !== begun) {
							return;
						}

						isUp();

						if (Math.hypot(clientX - begun.x, clientY - begun.y) <= SLIP && isLost(begun)) {
							lose();
						}
					}, CLICK_MS);
				},
				first,
			);

			window.addEventListener("pointercancel", isUp, first);

			// What went down as they leave comes up elsewhere, as ⌘ does after ⌘Tab: it is no press of a click later.
			const left = () => {
				keys.clear();
				isUp();
			};

			window.addEventListener(
				"blur",
				() => {
					// The focus may have gone into a frame of this page, which nobody has left by that.
					if (!document.hasFocus()) {
						left();
					}
				},
				{ signal: following.signal },
			);

			document.addEventListener(
				"visibilitychange",
				() => {
					if (document.hidden) {
						left();
					}
				},
				first,
			);

			window.addEventListener(
				"keydown",
				(event) => {
					if (event.repeat) {
						// A key held down is one press. The browser clicks again each time Enter repeats, and
						// the first of those may come long after the press, when that was held.
						if (event.key === "Enter" && answerAt(event) !== null) {
							event.preventDefault();
						}

						return;
					}

					presses(event, undefined);

					// Of all keys these two press what has the focus. A screen reader's own are held down for
					// long, and what it then presses is no press of theirs.
					if (
						![" ", "Enter"].includes(event.key) ||
						event.ctrlKey ||
						event.altKey ||
						event.metaKey
					) {
						return;
					}

					// Enter presses at once, Space as it is let go.
					const isSpace = event.key === " ";
					const on = isSpace ? answerAt(event) : null;
					keys.set(event.code, { at: timeOf(event), x: 0, y: 0, on });

					if (!isSpace) {
						setTimeout(() => keys.delete(event.code), 0);
					}
				},
				first,
			);

			window.addEventListener(
				"keyup",
				({ code, key }) => {
					const begun = keys.get(code);

					// Its click comes with it.
					setTimeout(() => {
						// A Mac doesn't say that a key has come up while ⌘ is down.
						if (key === "Meta") {
							keys.clear();
						}

						if (begun === undefined || keys.get(code) !== begun) {
							return;
						}

						keys.delete(code);

						if (isLost(begun)) {
							lose();
						}
					}, 0);
				},
				first,
			);

			window.addEventListener(
				"click",
				(event) => {
					// Of two keys that are down the one that went down first counts.
					const [longest = null] = keys.values();
					const begun = event.detail === 0 ? longest : pointer;
					// One without a press before it, as a screen reader's, begins as it comes.
					presses(event, begun?.at);

					setTimeout(() => {
						if (begun !== null && begun === pointer) {
							isUp();
						}
					}, 0);
				},
				first,
			);

			return () => following.abort();
		},
	};
};
