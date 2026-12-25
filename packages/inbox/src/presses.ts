/** How long what moved takes no press, and no answer goes after something new, in milliseconds. */
export const MOVED_MS = 700;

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

/** The presses of whoever is on the page, and what has come under their finger that they hadn't asked for. */
export interface Presses {
	readonly arrived: (what: News) => void;
	/** `ask` is on screen, a version of one, as it was `changedAt`: what wasn't there before is something new. */
	readonly shows: (ask: string, changedAt: string) => void;
	/** The press going on now is on something that has only just moved (`holdOff`). */
	readonly moved: () => void;
	/**
	 * An answer is pressed, by a pointer or a key: why it doesn't go, or `null` where it does. It is held
	 * within `MOVED_MS` of something new, and from then on so is each that follows another by less than
	 * that: a run of presses begun on what stood there never answers what stands there now. After one
	 * short pause the next one goes. `isTheirWords` is whether they wrote it, or picked it.
	 */
	readonly answers: (isTheirWords: boolean) => Held | null;
}

export const newPresses = (): Presses => {
	const cameAt = { ask: Number.NEGATIVE_INFINITY, word: Number.NEGATIVE_INFINITY };
	// What has come since an answer last went.
	const news = new Set<News>();
	let pressedAt = Number.NEGATIVE_INFINITY;
	let inARow = 0;
	let isMoved = false;
	let shown: { readonly ask: string; readonly changedAt: string } | undefined;

	const arrived = (what: News) => {
		cameAt[what] = performance.now();
		news.add(what);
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
		moved: () => {
			isMoved = true;
			// Whatever hears the press has heard it by then.
			setTimeout(() => {
				isMoved = false;
			}, 0);
		},
		answers: (isTheirWords) => {
			const now = performance.now();
			const isRun = now - pressedAt < MOVED_MS;

			const isNew = (isTheirWords ? (["ask"] as const) : (["ask", "word"] as const)).some(
				(what) => now - cameAt[what] < MOVED_MS || (isRun && news.has(what)),
			);

			pressedAt = now;

			if (isMoved) {
				// Whatever moved it, the run that began there is held like any other.
				news.add("ask");
			} else if (!isNew) {
				news.clear();
				inARow = 0;

				return null;
			}

			inARow += 1;

			return { why: isNew ? "new" : "moved", inARow };
		},
	};
};
