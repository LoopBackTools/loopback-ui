/**
 * What the page a deployment draws the app in must say in its head, whoever serves it. Its viewport
 * reaches under a phone's home indicator, where the inbox's docked reply and sheets keep clear of it
 * by `env(safe-area-inset-bottom)`, and resizes the layout for the keyboard, so the dock rises above
 * it. And it is dark, as Loopback is whatever the system prefers: `data-mode` on `<html>` for Kumo,
 * and `color-scheme` so the browser draws form controls and scrollbars dark from the first paint.
 * `data-mode="light"`, set by the page itself, gives the light theme.
 */
export const REQUIRED_HEAD = {
	viewport:
		"width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content",
	colorScheme: "dark",
	mode: "dark",
} as const;

/** A start tag's attributes, by name, as written: double-quoted, single-quoted or bare. */
const attributesOf = (tag: string): ReadonlyMap<string, string> =>
	new Map(
		[...tag.matchAll(/([^\s"'=<>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)].map(
			(found) => [found[1]?.toLowerCase() ?? "", found[2] ?? found[3] ?? found[4] ?? ""],
		),
	);

/** The content of the page's first `<meta name="<name>">`, if it has one. */
const metaOf = (html: string, name: string): string | undefined =>
	[...html.matchAll(/<meta\b[^>]*>/gi)]
		.map((found) => attributesOf(found[0]))
		.find((attributes) => attributes.get("name")?.toLowerCase() === name)
		?.get("content");

/** A viewport's entries, as `key=value` with no spaces, in the order written. */
const entriesOf = (viewport: string): ReadonlyArray<string> =>
	viewport
		.split(",")
		.map((entry) => entry.replaceAll(/\s+/g, ""))
		.filter((entry) => entry !== "");

/**
 * What a page's HTML lacks of `REQUIRED_HEAD`, each in words: an entry its viewport is without, a
 * `color-scheme` or `data-mode` other than dark. None, for a page whose head has it all. For a
 * deployment's tests, which read the page it serves, or its `index.html`.
 */
export const checkHead = (html: string): ReadonlyArray<string> => {
	const problems: Array<string> = [];
	const root = /<html\b[^>]*>/i.exec(html);
	const mode = root === null ? undefined : attributesOf(root[0]).get("data-mode");

	if (mode === undefined) {
		problems.push(`<html> has no data-mode, not "${REQUIRED_HEAD.mode}"`);
	} else if (mode !== REQUIRED_HEAD.mode) {
		problems.push(`<html> has data-mode="${mode}", not "${REQUIRED_HEAD.mode}"`);
	}

	const viewport = metaOf(html, "viewport");

	if (viewport === undefined) {
		problems.push("there is no viewport");
	} else {
		const has = new Set(entriesOf(viewport));

		for (const entry of entriesOf(REQUIRED_HEAD.viewport)) {
			if (!has.has(entry)) {
				problems.push(`the viewport lacks ${entry}`);
			}
		}
	}

	const scheme = metaOf(html, "color-scheme")?.trim();

	if (scheme === undefined) {
		problems.push("there is no color-scheme");
	} else if (scheme !== REQUIRED_HEAD.colorScheme) {
		problems.push(`color-scheme is "${scheme}", not "${REQUIRED_HEAD.colorScheme}"`);
	}

	return problems;
};
