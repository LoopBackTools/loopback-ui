/**
 * The shapes a secret is known by, each as the run of characters that is the secret itself: a
 * Stripe key or webhook secret, a GitHub token, an AWS access key, a Slack token, a private key (from
 * its first line to its last, or to the end where it is cut short), and a JWT. A name's prefix alone,
 * as "an sk_live_ key" says one, isn't a key: eight characters at least must follow it.
 */
const SHAPES: readonly RegExp[] = [
	/\b(?:sk_live|sk_test|rk_live)_[A-Za-z0-9]{8,}/g,
	/\bwhsec_[A-Za-z0-9+/=]{8,}/g,
	/\bgh[pos]_[A-Za-z0-9]{8,}/g,
	/\bgithub_pat_[A-Za-z0-9_]{8,}/g,
	/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
	/\bxox[abprs]-[A-Za-z0-9-]{8,}/g,
	/-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|[\s\S]*)/g,
	/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
];

/** A run long enough to be a key and made only of what keys are made of. */
const RUN = /[A-Za-z0-9+/=_-]{32,}/g;

/** How many bits a character of `run` carries, by how often each of its characters comes up. */
const entropy = (run: string): number => {
	const counts = new Map<string, number>();
	for (const character of run) counts.set(character, (counts.get(character) ?? 0) + 1);
	let bits = 0;
	for (const count of counts.values()) {
		const share = count / run.length;
		bits -= share * Math.log2(share);
	}
	return bits;
};

/** Every stretch of `text` that reads as a secret, by where it starts and ends. */
const secretsIn = (text: string): readonly (readonly [number, number])[] => {
	const found: (readonly [number, number])[] = [];
	for (const shape of SHAPES) {
		for (const match of text.matchAll(shape))
			found.push([match.index, match.index + match[0].length]);
	}
	for (const match of text.matchAll(RUN)) {
		if (entropy(match[0]) >= 3.5) found.push([match.index, match.index + match[0].length]);
	}
	return found;
};

/**
 * Whether text holds something that reads as a secret: a known key's shape, a private key, or a long
 * run of high-entropy characters (32 or more of a key's characters, at 3.5 bits a character or more).
 */
export const looksLikeSecret = (text: string): boolean => secretsIn(text).length > 0;

/**
 * `text` with every stretch that reads as a secret taken out, and the spaces it leaves closed up:
 * what is left of a reply once the person takes a pasted key out of it.
 */
export const withoutSecrets = (text: string): string => {
	const stretches = secretsIn(text).toSorted(([a], [b]) => a - b);
	let kept = "";
	let from = 0;
	for (const [start, end] of stretches) {
		if (start > from) kept += text.slice(from, start);
		from = Math.max(from, end);
	}
	kept += text.slice(from);
	return kept
		.replace(/[ \t]{2,}/g, " ")
		.replace(/[ \t]+$/gm, "")
		.trim();
};
