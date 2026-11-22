/** A content security policy, directive by directive: each directive's sources, as a header lists them. */
export type Policy = Readonly<Record<string, ReadonlyArray<string>>>;

/**
 * The content security policy the page that draws the inbox is served under. What agents send is
 * drawn as content, never run, but it can still name an outside address the browser would fetch: a
 * picture or stylesheet a Mermaid diagram names while it lays out in the page. (A markdown image
 * loads nothing but an upload's `blob:` or a `data:` source.)
 * Fetching it would tell that address the reader's IP and when they opened the ask, so the page loads
 * nothing that isn't its own. Each source beyond `'self'`, and why:
 * - `'wasm-unsafe-eval'` in `script-src`: Graphviz lays a dot diagram out in WebAssembly;
 * - `worker-src 'self'`: it does so in a worker the inbox starts from its own module;
 * - `'unsafe-inline'` in `style-src`: React, Kumo and Mermaid set styles on elements;
 * - `data:` and `blob:` in `img-src` and `media-src`: uploads are read through the API and drawn from
 *   `blob:` addresses, and Mermaid and the inbox inline small images as `data:`;
 * - `connect-src 'self'` covers the API and the events socket's `ws:` or `wss:` address on the same
 *   host;
 * - nothing for plugins (`object-src`), no `<base>` (`base-uri`), forms sent only here
 *   (`form-action`), and no framing (`frame-ancestors`).
 *
 * A deployment's own page may add sources of its own, such as a sign-in challenge's, which
 * `policyProblems` takes as `extra`.
 */
export const INBOX_POLICY = {
	"default-src": ["'self'"],
	"script-src": ["'self'", "'wasm-unsafe-eval'"],
	"worker-src": ["'self'"],
	"style-src": ["'self'", "'unsafe-inline'"],
	"img-src": ["'self'", "data:", "blob:"],
	"media-src": ["'self'", "data:", "blob:"],
	"font-src": ["'self'"],
	"connect-src": ["'self'"],
	"object-src": ["'none'"],
	"base-uri": ["'none'"],
	"form-action": ["'self'"],
	"frame-ancestors": ["'none'"],
} as const satisfies Policy;

/**
 * A `Content-Security-Policy` header's directives and their sources, as the browser reads them: a
 * directive's name in any case, and the first of a directive named twice, the browser ignoring the
 * rest.
 */
export const directivesOf = (header: string | null | undefined): Policy => {
	const directives = new Map<string, ReadonlyArray<string>>();

	for (const directive of (header ?? "").split(";")) {
		const [name, ...sources] = directive.trim().split(/\s+/);
		const named = name?.toLowerCase() ?? "";

		if (named !== "" && !directives.has(named)) {
			directives.set(named, sources);
		}
	}

	return Object.fromEntries(directives);
};

/** A policy as a `Content-Security-Policy` header writes it. */
export const policyHeader = (policy: Policy): string =>
	Object.entries(policy)
		.map(([name, sources]) => [name, ...sources].join(" "))
		.join("; ");

/** A source as the browser compares it: a keyword's or a scheme's case doesn't count. */
const sameSource = (source: string): string => source.toLowerCase();

/**
 * How a served `Content-Security-Policy` differs from the inbox's (`INBOX_POLICY`) and the page's own
 * sources (`extra`), each in words: a directive missing, a source it lacks, a source it allows beyond
 * them, or a directive neither sets. None, for a page served under exactly the inbox's policy and its
 * own sources: a deployment's tests read the header it serves its page with, and expect none.
 */
export const policyProblems = (
	served: string | null | undefined,
	extra: Policy = {},
): ReadonlyArray<string> => {
	const servedDirectives = directivesOf(served);
	const wanted = new Map<string, ReadonlyArray<string>>(Object.entries(INBOX_POLICY));

	for (const [name, sources] of Object.entries(extra)) {
		wanted.set(name.toLowerCase(), [...(wanted.get(name.toLowerCase()) ?? []), ...sources]);
	}

	const problems: Array<string> = [];

	for (const [name, sources] of wanted) {
		const given = servedDirectives[name];

		if (given === undefined) {
			problems.push(`${name} is missing`);
			continue;
		}

		const has = new Set(given.map(sameSource));
		const needed = new Set(sources.map(sameSource));
		problems.push(
			...sources
				.filter((source) => !has.has(sameSource(source)))
				.map((source) => `${name} lacks ${source}`),
			...given
				.filter((source) => !needed.has(sameSource(source)))
				.map((source) => `${name} also allows ${source}`),
		);
	}

	for (const name of Object.keys(servedDirectives)) {
		if (!wanted.has(name)) {
			problems.push(
				`${name} is served, though neither the inbox nor the deployment's own sources set it`,
			);
		}
	}

	return problems;
};
