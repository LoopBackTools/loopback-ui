/**
 * Where to send someone once they have signed in: a path in this app, never another site, so a link
 * to the sign-in page can't be made to send people elsewhere.
 */
export const safeNext = (next: string | null): string =>
	next !== null && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\")
		? next
		: "/";
