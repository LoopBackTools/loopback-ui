/**
 * The shapes a secret is known by, each as the run of characters that is the secret itself: a
 * Stripe key or webhook secret, a GitHub token, an AWS access key, a Slack token, a private key (from
 * its first line to its last, or to the end where it is cut short), and a JWT. A name's prefix alone,
 * as "an sk_live_ key" says one, isn't a key: eight characters at least must follow it.
 */
const SECRET_PATTERNS: ReadonlyArray<RegExp> = [
	/\b(?:sk_live|sk_test|rk_live)_[A-Za-z0-9]{8,}/g,
	/\bwhsec_[A-Za-z0-9+/=]{8,}/g,
	/\bgh[pos]_[A-Za-z0-9]{8,}/g,
	/\bgithub_pat_[A-Za-z0-9_]{8,}/g,
	/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
	/\bxox[abprs]-[A-Za-z0-9-]{8,}/g,
	/-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|[\s\S]*)/g,
	/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
];

/** A link: the entropy rule leaves it alone, as its paths and ids are long runs that aren't keys. */
const LINK = /https?:\/\/\S+/g;

/** A run long enough to be a key and made only of what keys are made of. */
const RUN = /[A-Za-z0-9+/=_-]{32,}/g;

/** A git commit's id, forty lowercase hex characters: long and random, and no secret. */
const COMMIT = /^[0-9a-f]{40}$/;

/**
 * Whether a run holds what a key holds and a name or a path doesn't: 12 characters or more with no
 * `/`, `_` or `-` among them, mixing letters and digits.
 */
const keyLike = (run: string): boolean =>
	run
		.split(/[/_-]/)
		.some((piece) => piece.length >= 12 && /[A-Za-z]/.test(piece) && /[0-9]/.test(piece));

/** How many bits a character of `run` carries, by how often each of its characters comes up. */
const entropy = (run: string): number => {
	const counts = new Map<string, number>();

	for (const character of run) {
		counts.set(character, (counts.get(character) ?? 0) + 1);
	}

	let bits = 0;

	for (const count of counts.values()) {
		const share = count / run.length;
		bits -= share * Math.log2(share);
	}

	return bits;
};

/** Every stretch of `text` that reads as a secret, by where it starts and ends. */
const secretsIn = (text: string): ReadonlyArray<readonly [number, number]> => {
	const found: Array<readonly [number, number]> = [];

	for (const pattern of SECRET_PATTERNS) {
		for (const match of text.matchAll(pattern)) {
			found.push([match.index, match.index + match[0].length]);
		}
	}

	// Links blanked out, each character for a space, so a run's place is still its place in `text`.
	const unlinked = text.replaceAll(LINK, (link) => " ".repeat(link.length));

	for (const match of unlinked.matchAll(RUN)) {
		const run = match[0];

		if (COMMIT.test(run) || !keyLike(run) || entropy(run) < 3.5) {
			continue;
		}

		found.push([match.index, match.index + run.length]);
	}

	return found;
};

/**
 * Whether text holds something that reads as a secret:
 * - a known key's shape, anywhere in it, links included: a Stripe key or webhook secret, a GitHub
 *   token, an AWS access key, a Slack token, a private key or a JWT;
 * - or, outside a link, a run of 32 or more of a key's characters (`[A-Za-z0-9+/=_-]`) that holds 12
 *   or more in a row with no `/`, `_` or `-`, mixing letters and digits, and carries 3.5 bits a
 *   character or more. A git commit's id, forty lowercase hex characters, is not one.
 *
 * So a branch, a path, a variable's name or a dashboard's link reads as the words it is.
 */
export const looksLikeSecret = (text: string): boolean => secretsIn(text).length > 0;

/**
 * `text` with every stretch that reads as a secret taken out, by `looksLikeSecret`'s rule, and the
 * spaces it leaves closed up: what is left of a reply once the person takes a pasted key out of it.
 * Only what the warning flagged goes.
 */
export const withoutSecrets = (text: string): string => {
	const stretches = secretsIn(text).toSorted(([a], [b]) => a - b);
	let kept = "";
	let from = 0;

	for (const [start, end] of stretches) {
		if (start > from) {
			kept += text.slice(from, start);
		}

		from = Math.max(from, end);
	}

	kept += text.slice(from);

	return kept
		.replaceAll(/[ \t]{2,}/g, " ")
		.replaceAll(/[ \t]+$/gm, "")
		.trim();
};
