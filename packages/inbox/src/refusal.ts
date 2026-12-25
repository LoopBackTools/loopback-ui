import { ApiError } from "@loopbacktools/client";

/** What the page says where nothing answered. */
export const UNREACHED = "Loopback couldn't be reached.";

/** The client's codes for a call that nothing answered: the call itself, or the one for its token. */
const UNANSWERED = new Set(["network", "token"]);

/**
 * Whether a call failed with nothing answering: the client's status 0 with a code of its own, or what a
 * browser's `fetch` throws, as a host's own call may pass it on. Its message is the browser's own then,
 * "Failed to fetch" in one and "Load failed" in another, which helps no one. A status 0 with any other
 * code is a sign-in that a host's token source was refused, in the words of whoever refused it.
 */
export const isUnreached = (cause: unknown): boolean =>
	cause instanceof ApiError
		? cause.status === 0 && UNANSWERED.has(cause.code)
		: cause instanceof TypeError;

/** Whether a call was refused before anything came of it: by Loopback, or as its token was asked for. */
export const isRefused = (cause: unknown): cause is ApiError =>
	cause instanceof ApiError && cause.status < 500 && !isUnreached(cause);

/** What the call was refused with, in the words of whoever answered it, ended as a sentence. */
const wordsOf = (cause: unknown): string => {
	const words = cause instanceof Error ? cause.message.trim() : "";

	return words === "" || /[.!?\u2026]$/.test(words) ? words : `${words}.`;
};

/**
 * Why a call to Loopback failed, as a sentence to put after what it was for: "The groups didn't load."
 * Every page says why through this or `refusalOf`, and none shows an error's message itself.
 */
export const reasonOf = (cause: unknown): string =>
	isUnreached(cause) ? UNREACHED : wordsOf(cause) || "Loopback gave no reason.";

/**
 * What a change that didn't go through says where the words it was refused with stand alone: those, or
 * `undone` where there are none, and why where nothing answered.
 */
export const refusalOf = (cause: unknown, undone: string): string =>
	isUnreached(cause) ? `${undone} ${UNREACHED}` : wordsOf(cause) || undone;

/** The incident a fault was answered with, as the server's words name it, for whoever is asked about it. */
const incidentOf = (cause: unknown): string => {
	const named = cause instanceof ApiError ? /\bIncident [^\s.]+/.exec(cause.message) : null;

	return named === null ? "" : ` ${named[0]}.`;
};

/**
 * What follows "Your answer may not have arrived": that nothing answered, or that Loopback failed, and
 * to send it again. A fault's own words are left out, as they're about Loopback's parts, but for its
 * incident.
 */
export const lostOf = (cause: unknown): string =>
	`${isUnreached(cause) ? UNREACHED : "Something went wrong in Loopback."} Send it again.${incidentOf(cause)}`;
