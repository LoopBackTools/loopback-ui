/*
 * What a live region says. A screen reader hears a change of its words, so the same words said again, as
 * for a key pressed twice, would be heard once: they are counted, and differ by a space at their end.
 */

/** What was said last, and how many times something was said so far. */
export interface Aloud {
	readonly words: string;
	readonly times: number;
}

export const SILENT: Aloud = { words: "", times: 0 };

/** Says `words`, whether or not they are what was said last: a reducer, for `useReducer`. */
export const aloud = (was: Aloud, words: string): Aloud => ({ words, times: was.times + 1 });

/** The words as the live region holds them. */
export const heard = ({ words, times }: Aloud): string =>
	words === "" || times % 2 === 0 ? words : `${words}\u00A0`;
