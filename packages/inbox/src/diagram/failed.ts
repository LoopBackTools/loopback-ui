/** Said of an edit that failed through no fault of the source's: Mermaid didn't load, or a bug. */
export const EDIT_FAILED = "That edit failed. Try it again.";

/**
 * What the person is told of an edit that threw, which is reported as the inbox reports what it
 * catches. An edit the diagram can't take is refused in words of its own (`patch`), and never throws.
 */
export const editFailed = (cause: unknown): string => {
	// oxlint-disable-next-line no-console -- the inbox has no log helper, and the error goes as is
	console.error("A diagram's edit failed:", cause);

	return EDIT_FAILED;
};
