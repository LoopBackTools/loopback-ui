import { ApiError } from "@loopbacktools/client";

/** What the page says where nothing answered. */
export const UNREACHED = "Loopback couldn't be reached.";

/**
 * Whether a call failed with nothing answering: the client's status 0, or what a browser's `fetch`
 * throws, as a host's own call may pass it on. Its message is the browser's own then, "Failed to
 * fetch" in one and "Load failed" in another, which helps no one.
 */
export const isUnreached = (cause: unknown): boolean =>
	cause instanceof ApiError ? cause.status === 0 : cause instanceof TypeError;

/** What the call was refused with, in the words of whoever answered it, ended as a sentence. */
const wordsOf = (cause: unknown): string => {
	const words = cause instanceof Error ? cause.message.trim() : "";

	return words === "" || /[.!?…]$/.test(words) ? words : `${words}.`;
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
