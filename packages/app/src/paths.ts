const BASE = "https://x.invalid";

/** C0 controls (which the URL parser strips or reads as a break), DEL, and a backslash (read as `/`). */
// oxlint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f\\]/;

/**
 * Where to send someone once they have signed in: a path in this app, never another site, so a link
 * to the sign-in page can't be made to send people elsewhere. The browser's URL parser drops tabs
 * and line breaks, so `/\t/evil.example` would resolve to another site: those are refused, and
 * what is returned is the path the parser resolves, which is on this origin.
 */
export const safeNext = (next: string | null): string => {
	if (next === null || !next.startsWith("/") || UNSAFE.test(next)) {
		return "/";
	}

	const resolved = new URL(next, BASE);

	return resolved.origin === BASE ? resolved.pathname + resolved.search + resolved.hash : "/";
};
