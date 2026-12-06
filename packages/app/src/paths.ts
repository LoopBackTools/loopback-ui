/** A C0 or C1 control, DEL, or a backslash: the URL parser strips, or reads these as a `/`. */
const UNSAFE = /[\p{Cc}\\]/u;

/**
 * Where to send someone once they have signed in: a path in this app, never another site, so a link
 * to the sign-in page can't be made to send people elsewhere. A value is kept as given or refused:
 * the parser would drop a tab, line break or dot segment and could leave `//evil.example`, so
 * nothing is re-parsed.
 */
export const safeNext = (next: string | null): string =>
	next !== null && next.startsWith("/") && !next.startsWith("//") && !UNSAFE.test(next)
		? next
		: "/";

/**
 * The sign-in page in its add mode, from which another account is signed in beside the one in use:
 * Back, and the page once the account is added, go to `next`.
 */
export const addAccountPath = (next: string): string =>
	`/sign-in?add&next=${encodeURIComponent(next)}`;
