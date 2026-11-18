import type { Ask, UnknownAsk } from "@loopbacktools/client";

/** An ask of a kind this page knows how to draw. */
export type KnownAsk = Exclude<Ask, UnknownAsk>;

/**
 * The one key an ask goes by in the inbox: in lists, selections, React keys, drafts and
 * notifications. Its id, until asks are named by their owner too.
 */
export const askKey = (ask: { readonly id: string; readonly owner?: string | undefined }): string =>
	ask.id;

/** "A", "A and B", "A, B and C". */
const listed = (words: readonly string[]): string =>
	words.length <= 1
		? (words[0] ?? "")
		: `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;

/**
 * What an ask is called in a list or a notification. A question ask by its questions' headers,
 * listed, when each has one ("Database, Region and Checks"), or else by its first question; every
 * other ask by its title.
 */
export const headline = (ask: Ask): string => {
	switch (ask.kind) {
		case "question": {
			const { questions } = ask.prompt;
			const headers = questions.flatMap((question) =>
				question.header === undefined ? [] : [question.header],
			);
			return headers.length > 0 && headers.length === questions.length
				? listed(headers)
				: (questions[0]?.question ?? "");
		}
		case "unknown":
			return "An ask this page can't show";
		default:
			return ask.prompt.title;
	}
};
