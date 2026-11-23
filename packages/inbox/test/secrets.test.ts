import { describe, expect, it } from "vitest";
import { looksLikeSecret, redactSecrets, withoutSecrets } from "../src/secrets.ts";

/**
 * Replies a person writes every day, long runs of a key's characters among them: a branch, a path, a
 * link, a variable's name, a commit, and a dashboard's link with an account's id in it.
 */
const ORDINARY = [
	"Merged it on feature/add-stripe-webhook-secret-rotation",
	"It's in packages/inbox/src/kinds/action-view-component",
	"See https://dash.cloudflare.com/7f3a9b2c/workers/services/view/billing-api/production",
	"I set STRIPE_WEBHOOK_SECRET_PRODUCTION_BILLING",
	"Fixed in a94a8fe5ccb19ba61c4c0873d391e987982fbbd3",
	"https://dash.cloudflare.com/9f86d081884c7d659a2feaa0c55ad015/workers/overview",
];

/** The keys the inbox's own list read, each by its shape. */
const UI_KEYS = [
	"sk_live_51Hx2bEwqKp3Zt9Ls0aBcDeFgH",
	`ghp_${"a1B2".repeat(9)}`,
	"AKIAIOSFODNN7EXAMPLE",
	"xoxb-1234-5678-abcdEFGH",
	"-----BEGIN OPENSSH PRIVATE KEY-----",
	"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlLXZhbHVl",
	"q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye8",
];

/** The rest of the shapes the inbox's own list read. */
const UI_MORE_KEYS = [
	"It's in. The secret is whsec_8f3KqP2LmZx9Tn4",
	"sk_test_4eC39HqLyjWDarjtT1zdp7dc",
	"rk_live_51Hx2bEwqKp3Zt9Ls0aBcDe",
	`gho_${"Zq9X".repeat(9)}`,
	`ghs_${"Zq9X".repeat(9)}`,
	`github_pat_11ABCDEFG0${"x9Y8".repeat(6)}`,
	"ASIAY34FZKBOKMUTVV7A",
	"xoxp-2048-4096-QwErTyUiOp",
	"-----BEGIN RSA PRIVATE KEY-----",
	"-----BEGIN PRIVATE KEY-----",
];

/** Keys the entropy rule reads, and a known shape inside a link. */
const UI_KEYS_BY_RULE = [
	// A 64-character hex key.
	"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
	// A base64 key, with its + and /.
	"dGhpcyBpcyBh+IHNlY3JldCBrZXkgZm9y/IHRlc3Rpbmc9OTk=",
	// A known shape is a key wherever it is, in a link too.
	"https://hooks.example.com/in?key=sk_live_51Hx2bEwqKp3Zt9Ls0aBcDeFgH",
];

/** Replies the inbox's own tests take a secret out of. */
const UI_REPLIES = [
	"It's in. The secret is whsec_8f3KqP2LmZx9Tn4",
	"Key AKIAIOSFODNN7EXAMPLE, then q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye8 too",
	"-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ\n",
];

describe("looksLikeSecret", () => {
	it.each(UI_KEYS)("reads %s as a secret", (text) => expect(looksLikeSecret(text)).toBe(true));

	it.each([
		"item Stripe test",
		"https://dash.cloudflare.com/abc/workers",
		"the quick brown fox jumps over the lazy dog again",
	])("doesn't read %s as one", (text) => expect(looksLikeSecret(text)).toBe(false));

	it.each(UI_MORE_KEYS)("reads %s, among the rest of the shapes, as a secret", (text) =>
		expect(looksLikeSecret(text)).toBe(true),
	);

	it.each([
		// A key's name, said in words, isn't a key.
		"Use an sk_live_ key, not a test one.",
		"I put it in the whsec_ field.",
		// Thirty-two characters that repeat are a long word, not a secret.
		"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
		"abababababababababababababababababab",
		// A public key isn't a private one.
		"-----BEGIN PUBLIC KEY-----",
		"AKIA is how an access key starts",
		"I don't have access to production Stripe. Priya does.",
	])("doesn't read %s as one", (text) => expect(looksLikeSecret(text)).toBe(false));

	it.each(ORDINARY)("doesn't read the ordinary reply %s as one", (text) =>
		expect(looksLikeSecret(text)).toBe(false),
	);

	it.each(UI_KEYS_BY_RULE)("reads the key %s as a secret", (text) =>
		expect(looksLikeSecret(text)).toBe(true),
	);
});

describe("withoutSecrets", () => {
	it.each(ORDINARY)("leaves the ordinary reply %s as it is", (text) =>
		expect(withoutSecrets(text)).toBe(text),
	);

	it("takes out what looks like a secret and keeps the rest of the words", () => {
		expect(withoutSecrets("It's in. The secret is whsec_8f3KqP2LmZx9Tn4")).toBe(
			"It's in. The secret is",
		);
		expect(
			withoutSecrets("Key AKIAIOSFODNN7EXAMPLE, then q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye8 too"),
		).toBe("Key , then too");
	});

	it("leaves words with no secret in them as they are", () => {
		expect(withoutSecrets("item Stripe test")).toBe("item Stripe test");
	});

	it("leaves nothing that looks like a secret", () => {
		const text =
			"-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ\n";

		expect(looksLikeSecret(withoutSecrets(text))).toBe(false);
	});
});

/** A JWT whose parts are each too short for the entropy rule, so only the JWT pattern reads it. */
const SHORT_JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlLXZhbHVl";

/** An unsigned JWT (`alg: none`): a header and a payload, and an empty signature. */
const UNSIGNED_JWT = "eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.";

describe("a JWT", () => {
	it("is read straight after a hyphen, as a word boundary before it read it", () => {
		expect(looksLikeSecret(`x-${SHORT_JWT}`)).toBe(true);
		expect(redactSecrets(`x-${SHORT_JWT}`, "[redacted]")).toBe("x-[redacted]");
	});

	it("is read unsigned, its signature empty, as hosted's list read it", () => {
		expect(redactSecrets(`${UNSIGNED_JWT} then`, "[redacted]")).toBe("[redacted] then");
	});
});

/**
 * Each key hosted's list brought that is known by its own shape, in a vector only its own pattern
 * reads: no run in it is long enough, or varied enough, for the entropy rule. Made up for these tests,
 * each shaped like the real one; redacted, what names the secret stays and the secret goes.
 */
const HOSTED_KEYS: ReadonlyArray<readonly [string, string, string]> = [
	[
		"a PGP private key's first line",
		"Key: -----BEGIN PGP PRIVATE KEY BLOCK-----",
		"Key: [redacted]",
	],
	["a GitLab token", "Use glpat-xxxxxxxxxxxxxxxxxxxx here", "Use [redacted] here"],
	["an npm token", `Publish with npm_${"aB3".repeat(12)} then`, "Publish with [redacted] then"],
	[
		"a webhook signing secret",
		"Sign with whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw then",
		"Sign with [redacted] then",
	],
	[
		"a Slack webhook",
		"Post to https://hooks.slack.com/services/T000/B000/XXXXXXXX now",
		"Post to [redacted] now",
	],
	[
		"a Discord webhook",
		"Post to https://discord.com/api/webhooks/123456/abc-DEF_ghi now",
		"Post to [redacted] now",
	],
	[
		"a Discord webhook on a versioned API",
		"Post to https://discord.com/api/v10/webhooks/123456/abc-DEF_ghi now",
		"Post to [redacted] now",
	],
	[
		"an OpenAI- or Anthropic-style sk- key",
		"Set it to sk-4fG7hJ2kL9mN3pQ8rS1t and go",
		"Set it to [redacted] and go",
	],
	[
		"a Google API key",
		"Maps uses AIzaSyD9tSr-ke72PouQMn-X7eZSW0jkF-MBWY1 on the page",
		"Maps uses [redacted] on the page",
	],
	[
		"credentials in a URL",
		"Connect to postgres://admin:hunter2-s3cret@db.internal:5432/app",
		"Connect to postgres://[redacted]@db.internal:5432/app",
	],
	["a GitHub user-to-server token", `Use ghu_${"Zq9X".repeat(9)} then`, "Use [redacted] then"],
	["a GitHub refresh token", `Use ghr_${"Zq9X".repeat(9)} then`, "Use [redacted] then"],
	["a Stripe restricted test key", `Use rk_test_${"Zq9X".repeat(3)} then`, "Use [redacted] then"],
];

/**
 * Each secret hosted's list brought that only the words around it name: a value given to a key's
 * name, and Basic and Bearer credentials. Redacted, the name stays and the value goes; the inbox
 * doesn't warn of them, as the same words name no secret as often as one.
 */
const HOSTED_NAMED: ReadonlyArray<readonly [string, string, string]> = [
	[
		"an AWS secret access key, as its config names it",
		"aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY in the profile",
		"aws_secret_access_key = [redacted] in the profile",
	],
	["a value given to SECRET_KEY", "SECRET_KEY=django-insecure-0abc", "SECRET_KEY=[redacted]"],
	[
		"Basic credentials, the word in lower case",
		"Authorization: basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==",
		"Authorization: basic [redacted]",
	],
	[
		"Basic credentials, the word in capitals",
		"AUTHORIZATION: BASIC QWxhZGRpbjpvcGVuIHNlc2FtZQ==",
		"AUTHORIZATION: BASIC [redacted]",
	],
	[
		"a Bearer token",
		"Authorization: Bearer 8f2c1d9e7b6a5f4e3d2c1b0a",
		"Authorization: Bearer [redacted]",
	],
];

/** Words that name a secret, or a value, or nothing secret at all: the inbox warns of none of them. */
const NAMED_ONLY = [
	"The password: ask Priya",
	"Tokens: 1500 used",
	"const token = getToken();",
	"Use the basic ReactComponent here",
	"BASIC AUTHENTICATION is disabled",
	"type Config = { password: string; host: string }",
	"token = see the vault, then ping me",
	"password: hunter2 and more",
	"password: hunter2\nThanks",
];

describe("the keys hosted's list brought", () => {
	it.each(HOSTED_KEYS)("reads %s as a secret", (_what, text) => {
		expect(looksLikeSecret(text)).toBe(true);
	});

	it.each([...HOSTED_KEYS, ...HOSTED_NAMED])(
		"redacts %s, keeping what names it",
		(_what, text, redacted) => {
			expect(redactSecrets(text, "[redacted]")).toBe(redacted);
		},
	);

	it.each([
		"Basic authentication is off for the API.",
		"Bearer authentication needs a token.",
		"See https://example.com/docs/getting-started for the steps.",
		"Merged it on feature/add-stripe-webhook-secret-rotation",
		"Fixed in a94a8fe5ccb19ba61c4c0873d391e987982fbbd3",
	])("leave %s alone", (text) => {
		expect(looksLikeSecret(text)).toBe(false);
		expect(redactSecrets(text, "[redacted]")).toBe(text);
	});
});

describe("the inbox's warning", () => {
	it.each(HOSTED_NAMED)(
		"isn't raised by %s, which only the words around it name",
		(_what, text) => {
			expect(looksLikeSecret(text)).toBe(false);
			expect(withoutSecrets(text)).toBe(text);
		},
	);

	it.each(NAMED_ONLY)("isn't raised by %s, nor does Remove it take any of it", (text) => {
		expect(looksLikeSecret(text)).toBe(false);
		expect(withoutSecrets(text)).toBe(text);
	});

	it("leaves a value given to a password to redaction, which still replaces it", () => {
		expect(redactSecrets("password: hunter2", "[redacted]")).toBe("password: [redacted]");
	});

	it("takes a URL's user and password out with Remove it, keeping its scheme and @", () => {
		expect(
			withoutSecrets("Connect to postgres://admin:hunter2-s3cret@db.internal:5432/app now"),
		).toBe("Connect to postgres://@db.internal:5432/app now");
	});

	it("leaves a link with a commit's id in its path, in one press, once its credentials go", () => {
		const left = withoutSecrets(
			"Pull from https://ci:t0ken@git.internal/org/repo/commit/a94a8fe5ccb19ba61c4c0873d391e987982fbbd3 please",
		);

		expect(left).toBe(
			"Pull from https://@git.internal/org/repo/commit/a94a8fe5ccb19ba61c4c0873d391e987982fbbd3 please",
		);
		expect(looksLikeSecret(left)).toBe(false);
	});

	it.each([
		// A host and path of 30 key characters: an ObjectId's 24 hex and `mongo/`.
		[
			"Use mongodb://app:s3cret@mongo/65f1a2b3c4d5e6f7a8b9c0d1 for it",
			"Use mongodb://@mongo/65f1a2b3c4d5e6f7a8b9c0d1 for it",
		],
		// And of 31.
		[
			"Try redis://:p4ssw0rd@cache/q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf now",
			"Try redis://@cache/q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf now",
		],
	])("clears %s in one press, its @ keeping the host's run apart from the //", (text, left) => {
		expect(withoutSecrets(text)).toBe(left);
		expect(looksLikeSecret(left)).toBe(false);
	});

	it.each([
		["see my-postgres://u:p4ss@h now", "see my-postgres://@h now"],
		["e.g.redis://:p4ss@cache:6379", "e.g.redis://@cache:6379"],
	])("keeps the words joined to a URL's scheme in %s", (text, left) => {
		expect(withoutSecrets(text)).toBe(left);
	});

	it("reads a key in the path of a link that isn't http's, as the inbox's own list did", () => {
		expect(looksLikeSecret("See redis://cache/q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye8 now")).toBe(true);
	});

	it("reads a run that a link starts straight after without the link's own letters", () => {
		// Twenty-eight characters, too few for the entropy rule; with the link's `https` they'd be 33.
		expect(
			looksLikeSecret("See q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jchttps://dash.example.com/overview"),
		).toBe(false);
	});
});

/** Forty key characters, as a query, a fragment or a file's name might carry after an address. */
const TAIL = "q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye8Gu4Na7Wb";

/**
 * A Slack or Discord webhook's address with the tail riding on it past a character its path stops
 * at: a `?`, a `.` or a `#`, and for Discord's, whose path holds no `/` after its token, a `/`.
 */
const WEBHOOK_TAILS: ReadonlyArray<string> = (
	[
		["https://hooks.slack.com/services/T000/B000/XXXXXXXX", ["?", ".", "#"]],
		["https://discord.com/api/webhooks/123456/abc-DEF_ghi", ["?", ".", "#", "/"]],
		["https://discord.com/api/v10/webhooks/123456/abc-DEF_ghi", ["?", ".", "#", "/"]],
	] as const
).flatMap(([webhook, stops]) => stops.map((stop) => `Post to ${webhook}${stop}${TAIL} now`));

describe("a webhook's address with more riding on it", () => {
	it.each(WEBHOOK_TAILS)("goes whole, to the next space, in one press of Remove it: %s", (text) => {
		expect(looksLikeSecret(text)).toBe(true);

		const left = withoutSecrets(text);

		expect(left).toBe("Post to now");
		expect(looksLikeSecret(left)).toBe(false);
	});

	it.each(WEBHOOK_TAILS)("is redacted whole, to the next space: %s", (text) => {
		expect(redactSecrets(text, "[redacted]")).toBe("Post to [redacted] now");
	});
});

const SLACK_HOOK = "https://hooks.slack.com/services/T000/B000/XXXXXXXX";
const DISCORD_HOOK = "https://discord.com/api/v10/webhooks/123456/abc-DEF_ghi";

/**
 * Punctuation touching a webhook's link that ends the sentence, or the markdown around the link,
 * rather than the link: a full stop, a comma, `;`, `:`, `!`, `?`, and a `)` or `]` nothing in the
 * link opens. Each with what Remove it leaves, and what redaction does: the punctuation stays.
 */
const PUNCTUATED_HOOKS: ReadonlyArray<readonly [string, string, string]> = [
	[`Post to ${SLACK_HOOK}.`, "Post to .", "Post to [redacted]."],
	[`See [the hook](${SLACK_HOOK}) now`, "See [the hook]() now", "See [the hook]([redacted]) now"],
	[`Post to ${DISCORD_HOOK}, then wait`, "Post to , then wait", "Post to [redacted], then wait"],
	[`Is it ${SLACK_HOOK}?`, "Is it ?", "Is it [redacted]?"],
	[`(Post to ${DISCORD_HOOK}).`, "(Post to ).", "(Post to [redacted])."],
	[`[${SLACK_HOOK}]`, "[]", "[[redacted]]"],
	[
		`Use ${SLACK_HOOK}; then ${DISCORD_HOOK}: done!`,
		"Use ; then : done!",
		"Use [redacted]; then [redacted]: done!",
	],
	// What rides on the link still goes with it; the full stop after it stays.
	[`Post to ${SLACK_HOOK}?${TAIL}.`, "Post to .", "Post to [redacted]."],
	[`Post to ${DISCORD_HOOK}#${TAIL}!?`, "Post to !?", "Post to [redacted]!?"],
];

/** A `)` the link opens a `(` for is the link's own, and goes with it. */
const BRACKETED_HOOKS: ReadonlyArray<string> = [
	`Post to ${SLACK_HOOK}?q=(${TAIL}) now`,
	`Post to ${DISCORD_HOOK}/x[${TAIL}] now`,
];

describe("punctuation touching a webhook's address", () => {
	it.each(PUNCTUATED_HOOKS)("stays where it ends the link: %s", (text, left, redacted) => {
		expect(looksLikeSecret(text)).toBe(true);
		expect(withoutSecrets(text)).toBe(left);
		expect(looksLikeSecret(left)).toBe(false);
		expect(redactSecrets(text, "[redacted]")).toBe(redacted);
	});

	it.each(BRACKETED_HOOKS)("goes with the link where the link opens it: %s", (text) => {
		expect(withoutSecrets(text)).toBe("Post to now");
		expect(redactSecrets(text, "[redacted]")).toBe("Post to [redacted] now");
	});
});

/** Thirty-two key characters that only the rule that knows a key by what it is made of reads. */
const KEY_RUN = "q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye8";

/**
 * A key given to its name with `=`, as `.env` and a shell write one, with no space: `_` and `=` are a
 * key's characters too, so the name and the key are one run. Each with what Remove it leaves of it,
 * and what redaction does: the name and its `=` stay.
 */
const NAMED_RUNS: ReadonlyArray<readonly [string, string, string]> = [
	[`Set STRIPE_KEY=${KEY_RUN} then`, "Set STRIPE_KEY= then", "Set STRIPE_KEY=[redacted] then"],
	[`export _private=${KEY_RUN}`, "export _private=", "export _private=[redacted]"],
	[`DB_PASSWORD_2=${KEY_RUN}`, "DB_PASSWORD_2=", "DB_PASSWORD_2=[redacted]"],
	[`a=${KEY_RUN}`, "a=", "a=[redacted]"],
	// A key of a known shape, as hosted's scrubber redacted it.
	["STRIPE_KEY=sk_live_51Hx2bEwqKp3Zt9Ls0aBcDeFgH", "STRIPE_KEY=", "STRIPE_KEY=[redacted]"],
	// A value of 20, which reads as a key with its name's length, as it read before.
	[
		"A_LONG_SETTING_NAME=q8Zr2Lw9Xv4Bn7Tk1Hs6",
		"A_LONG_SETTING_NAME=",
		"A_LONG_SETTING_NAME=[redacted]",
	],
];

/**
 * Runs with an `=` in them that is no name's: base64's padding at the end of a key whose characters
 * before it a name could be made of, with one `=` or two. Each goes whole: the last, 30 characters and
 * two `=`, has nothing after its first `=` but the second, and would lose that alone.
 */
const PADDED_KEYS: ReadonlyArray<string> = [
	`Key ${KEY_RUN}Gu4Na7Wb12= then`,
	`Key ${KEY_RUN}Gu4Na7Wb1== then`,
	`Key ${KEY_RUN.slice(0, 30)}== then`,
];

/** A name that reads as a key on its own, given a key: what Remove it left of it would warn again. */
const NAME_LIKE_A_KEY = `Use ReleaseChannel2024ProductionMain=${KEY_RUN} now`;

/**
 * A name that goes with its key all the same, with what Remove it leaves and what redaction does: one
 * that is a key of a known shape itself; one whose key another secret runs on from, to an `=` that,
 * with the key taken out, would join the name into a run that reads as a key; and one an `@` follows
 * with no space between, as a URL's credentials end at one.
 */
const NAMES_THAT_GO: ReadonlyArray<readonly [string, string, string]> = [
	[`Key AKIAIOSFODNN7EXAMPLE=${KEY_RUN} then`, "Key then", "Key [redacted] then"],
	[
		`Use ReleaseChannel2024Prod=${KEY_RUN}=${SHORT_JWT}=q8Zr2Lw9Xv now`,
		"Use =q8Zr2Lw9Xv now",
		"Use [redacted]=q8Zr2Lw9Xv now",
	],
	// A URL's password too long for the credentials' bound, which with the key out would fit it.
	[
		`Use x://u:STRIPE_KEY=${KEY_RUN.repeat(9)}@host now`,
		"Use x://u:@host now",
		"Use x://u:[redacted]@host now",
	],
	// A secret before it with no space between, whose removal would join a JWT's start to the name.
	[
		`Use eyJhdr.ab-whsec_abcdefgh+=.STRIPE_KEY=${KEY_RUN} now`,
		"Use eyJhdr.ab-. now",
		"Use eyJhdr.ab-[redacted].[redacted] now",
	],
];

/**
 * A name the warning takes with its key, where a value given to a password or a token runs on past
 * it: redaction takes the name too, so it replaces all that Remove it takes out.
 */
const NAMES_DECIDED_ONCE: ReadonlyArray<readonly [string, string, string]> = [
	[`Use password=${KEY_RUN}@db.internal now`, "Use @db.internal now", "Use [redacted] now"],
	[
		`Send token=${KEY_RUN}&email=ada@example.com now`,
		"Send &email=ada@example.com now",
		"Send [redacted] now",
	],
];

describe("a key's name and its = before the key, in one run", () => {
	it.each(NAMED_RUNS)("stay with Remove it and redaction: %s", (text, left, redacted) => {
		expect(looksLikeSecret(text)).toBe(true);
		expect(withoutSecrets(text)).toBe(left);
		expect(looksLikeSecret(left)).toBe(false);
		expect(redactSecrets(text, "[redacted]")).toBe(redacted);
	});

	it.each([`Key ${KEY_RUN} then`, ...PADDED_KEYS])(
		"leave a run with no name as it was: %s",
		(text) => {
			expect(looksLikeSecret(text)).toBe(true);
			expect(withoutSecrets(text)).toBe("Key then");
			expect(redactSecrets(text, "[redacted]")).toBe("Key [redacted] then");
		},
	);

	it("go with the key where the name reads as a key on its own, so one press clears both", () => {
		expect(looksLikeSecret(NAME_LIKE_A_KEY)).toBe(true);
		expect(withoutSecrets(NAME_LIKE_A_KEY)).toBe("Use now");
		expect(redactSecrets(NAME_LIKE_A_KEY, "[redacted]")).toBe("Use [redacted] now");
	});

	it.each(NAMES_THAT_GO)(
		"go with the key where keeping them would leave a key: %s",
		(text, left, redacted) => {
			expect(looksLikeSecret(text)).toBe(true);
			expect(withoutSecrets(text)).toBe(left);
			expect(looksLikeSecret(left)).toBe(false);
			expect(redactSecrets(text, "[redacted]")).toBe(redacted);
		},
	);

	it.each([
		[`token: STRIPE_KEY=${KEY_RUN} then`, "token: STRIPE_KEY= then", "token: [redacted] then"],
		// Basic's credentials stop at the name's `_`, part of the way into it.
		[
			`Basic QWxhZGRpbjpvcGVu_X=${KEY_RUN} then`,
			"Basic QWxhZGRpbjpvcGVu_X= then",
			"Basic [redacted] then",
		],
	])(
		"go with the key in redaction where words that name a secret reach into them, as Remove it keeps them: %s",
		(text, left, redacted) => {
			expect(withoutSecrets(text)).toBe(left);
			expect(redactSecrets(text, "[redacted]")).toBe(redacted);
		},
	);

	it.each(NAMES_DECIDED_ONCE)(
		"go with the key in redaction where Remove it takes them: %s",
		(text, left, redacted) => {
			expect(withoutSecrets(text)).toBe(left);
			expect(looksLikeSecret(left)).toBe(false);
			expect(redactSecrets(text, "[redacted]")).toBe(redacted);
		},
	);
});

/**
 * Secrets glued so that each removal bares the next five deep: a token takes a link's `https`, the
 * link's path then reads as a key, and its going bares credentials, a run and credentials again. Glued
 * after itself, each copy goes two deeper, so Remove it would read text of it again without end.
 */
const DEEP_CHAIN =
	"y-ghp_1JYhttps://.om/api/wltdEo7y3kJ6nL3sX3hKrHYJXhttp://@t.3YzxPszyTpnm6d8cjVUWaL2tpostgres://:T@";

/**
 * A secret typed hard against the word or link beside it, with what one press of Remove it leaves
 * and what redaction does. Taken out alone, each would join or bare a secret that only the next press
 * read: a webhook's address after a key, which no word boundary started; credentials in a URL after a
 * key, their scheme then more than 32 characters from one; a link's path, once a token took its
 * `https`, and a key's name in it staying as it would on the next press; a JWT whose middle a webhook
 * signing secret broke; and, two deep, a link's path and then the webhook's address glued after it.
 */
const GLUED: ReadonlyArray<readonly [string, string, string]> = [
	[`Post to ${KEY_RUN}${SLACK_HOOK} now`, "Post to now", "Post to [redacted] now"],
	[`Post to ${KEY_RUN}${DISCORD_HOOK} now`, "Post to now", "Post to [redacted] now"],
	[
		`Pull from ${KEY_RUN}https://ci:t0ken@git.internal/org/repo now`,
		"Pull from https://@git.internal/org/repo now",
		"Pull from [redacted]https://[redacted]@git.internal/org/repo now",
	],
	[
		`See ghp_${TAIL}https://grafana.internal/d/${KEY_RUN}/overview now`,
		"See ://grafana. now",
		"See [redacted]://grafana.[redacted] now",
	],
	[
		`See ghp_${TAIL}https://dash.example.com/x?id=${KEY_RUN} now`,
		"See ://dash.example.com/x?id= now",
		"See [redacted]://dash.example.com/x?id=[redacted] now",
	],
	["Use eyJhdr.ab-whsec_abcdefgh+=.sigsig now", "Use now", "Use [redacted] now"],
	[
		`See ghp_${TAIL}https://example.com/${KEY_RUN}${SLACK_HOOK} now`,
		"See ://example. now",
		"See [redacted]://example.[redacted] now",
	],
];

/**
 * `count` replies of two to four secrets, links and words glued with no space between, built by
 * mulberry32 from a fixed seed so each run reads the same ones.
 */
const gluedReplies = (count: number): ReadonlyArray<string> => {
	let seed = 2026;

	const below = (limit: number): number => {
		seed = (seed + 0x6d_2b_79_f5) | 0;
		let mixed = Math.imul(seed ^ (seed >>> 15), seed | 1);
		mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

		return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
	};

	const run = (length: number, from = ALPHANUMERIC): string =>
		Array.from({ length }, () => from.charAt(below(from.length))).join("");

	const pieces: ReadonlyArray<() => string> = [
		() => run(32 + below(9)),
		() => `ghp_${run(36)}`,
		() => `AKIA${run(16, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}`,
		() => `${SHORT_JWT.slice(0, 37)}${run(20)}`,
		() => `eyJ${run(6)}.${run(4)}-`,
		() => `whsec_${run(12)}+=`,
		() => `.${run(6)}`,
		() => `https://example.com/${run(34)}`,
		() => `https://hooks.slack.com/services/T0/B0/${run(24)}`,
		() => `https://discord.com/api/webhooks/123/${run(30)}`,
		() => `https://ci:${run(8)}@git.internal/${run(32)}`,
		() => `postgres://u:${run(8)}@db/${run(40, "0123456789abcdef")}`,
		() => `STRIPE_KEY=${run(32)}`,
		() => ["the", "see", "and"][below(3)] ?? "",
	];

	return Array.from({ length: count }, () => {
		const glued = Array.from(
			{ length: 2 + below(3) },
			() => pieces[below(pieces.length)]?.() ?? "",
		).join("");

		return `Use ${glued} now`;
	});
};

describe("a secret glued to the word or link beside it", () => {
	it.each(GLUED)(
		"goes in one press of Remove it, with what its going would join or bare: %s",
		(text, left, redacted) => {
			expect(looksLikeSecret(text)).toBe(true);
			expect(withoutSecrets(text)).toBe(left);
			expect(looksLikeSecret(left)).toBe(false);
			expect(withoutSecrets(left)).toBe(left);
			expect(redactSecrets(left, "[redacted]")).toBe(left);
			expect(redactSecrets(text, "[redacted]")).toBe(redacted);
		},
	);

	it("leaves nothing the warning or redaction reads, in one press, of 3,000 glued replies", () => {
		const stuck = gluedReplies(3000).filter((text) => {
			const left = withoutSecrets(text);

			return (
				looksLikeSecret(left) ||
				withoutSecrets(left) !== left ||
				redactSecrets(left, "[redacted]") !== left
			);
		});

		expect({ count: stuck.length, first: stuck.slice(0, 3) }).toEqual({ count: 0, first: [] });
	});

	it.each([
		["once, five deep", `Use ${DEEP_CHAIN} now`],
		["ten times over, twenty-three deep", `Use ${DEEP_CHAIN.repeat(10)} now`],
	])("go in one press of Remove it where each removal bares the next, %s", (_how, text) => {
		expect(looksLikeSecret(text)).toBe(true);

		const left = withoutSecrets(text);

		expect(looksLikeSecret(left)).toBe(false);
		expect(withoutSecrets(left)).toBe(left);
		expect(redactSecrets(left, "[redacted]")).toBe(left);
	});
});

/**
 * Each shape both lists knew, at the shorter of their two lengths after its prefix, eight, which
 * the warning reads, and at seven, which it doesn't: hosted's list asked ten or twenty.
 */
const SHORTEST: ReadonlyArray<string> = [
	"sk_live_",
	"sk_test_",
	"rk_live_",
	"rk_test_",
	"whsec_",
	"ghp_",
	"gho_",
	"ghu_",
	"ghs_",
	"ghr_",
	"github_pat_",
	"xoxa-",
	"xoxb-",
	"xoxp-",
	"xoxr-",
	"xoxs-",
];

describe("the shorter length after a prefix both lists knew", () => {
	it.each(SHORTEST)("reads %s with eight characters after it as a secret", (prefix) => {
		expect(looksLikeSecret(`Use ${prefix}Zq9XZq9X then`)).toBe(true);
	});

	it.each(SHORTEST)("doesn't read %s with seven after it as one", (prefix) => {
		expect(looksLikeSecret(`Use ${prefix}Zq9XZq9 then`)).toBe(false);
	});
});

/**
 * A private key whose END line isn't its own kind's: the block runs on to the end of the text, as
 * the inbox's own list read one cut short, rather than stopping at another kind's END.
 */
const MISMATCHED_ENDS: ReadonlyArray<string> = [
	"Key: -----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END OPENSSH PRIVATE KEY BLOCK-----\nsk_li",
	"Key: -----BEGIN PGP PRIVATE KEY BLOCK-----\nlQOYBGVhYmZk\n-----END PGP PRIVATE KEY-----\nmore of it",
];

describe("a private key", () => {
	it.each(MISMATCHED_ENDS)("runs to the end past an END line of another kind, in %s", (text) => {
		expect(redactSecrets(text, "[redacted]")).toBe("Key: [redacted]");
		expect(withoutSecrets(text)).toBe("Key:");
	});
});

describe("redactSecrets", () => {
	it("reaches what the inbox's own list read: an AWS session key, and a key by the entropy rule", () => {
		expect(redactSecrets("Key ASIAY34FZKBOKMUTVV7A, then", "[redacted]")).toBe(
			"Key [redacted], then",
		);
		expect(redactSecrets("then q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye8 too", "[redacted]")).toBe(
			"then [redacted] too",
		);
	});

	it("puts the replacement it is given in place of each secret", () => {
		expect(redactSecrets("password=hunter2 and AKIAIOSFODNN7EXAMPLE", "***")).toBe(
			"password=*** and ***",
		);
	});

	it("puts one replacement where two patterns read overlapping stretches", () => {
		// The name's pattern reads the value to the space; the sk- pattern reads it to the comma.
		expect(redactSecrets("api_key=sk-4fG7hJ2kL9mN3pQ8rS1t,staging next", "[redacted]")).toBe(
			"api_key=[redacted] next",
		);
	});
});

/** Hosted's scrubber's vectors (hosted's services/events/test/scrub.test.ts), as they read. */
const PEM = [
	"-----BEGIN RSA PRIVATE KEY-----",
	"MIIEowIBAAKCAQEAu1SU1LfVLPHCozMxH2Mo4lgOEePzNm0tRgeLezV6ffAt0gun",
	"VTLw7onLRnrq0/IzW7yWR7QkrmBL7jTKEn5u+qKhbwKfBstIs+bMY2Zkp18gnTxK",
	"-----END RSA PRIVATE KEY-----",
].join("\n");

const JWT =
	"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFkYSJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";

const PGP = [
	"-----BEGIN PGP PRIVATE KEY BLOCK-----",
	"lQOYBGVhYmZkAQgAzX1Ezy8Zp0QqkW4mJ3XbXo3qY6cQe6c4n8FZr5o0b8m0Qm1w",
	"-----END PGP PRIVATE KEY BLOCK-----",
].join("\n");

const HOSTED_CASES: ReadonlyArray<readonly [string, string, string]> = [
	[
		"a PEM private key block",
		`Here is the key:\n${PEM}\nUse it carefully.`,
		"Here is the key:\n[redacted]\nUse it carefully.",
	],
	[
		"a PEM private key block cut off before its end",
		"Pasted: -----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC",
		"Pasted: [redacted]",
	],
	["a JWT", `The session token is ${JWT} for now.`, "The session token is [redacted] for now."],
	[
		"an OpenAI- or Anthropic-style sk- key",
		"Set OPENAI to sk-proj-4fG7hJ2kL9mN3pQ8rS1tU6vW0xY5zA and go.",
		"Set OPENAI to [redacted] and go.",
	],
	[
		"a Stripe sk_live_ key",
		"Charge with sk_live_51HxQ2bLkdIwHu7ixYz8a9B0c please.",
		"Charge with [redacted] please.",
	],
	[
		"a Stripe rk_live_ key",
		"The restricted one is rk_live_51HxQ2bLkdIwHu7ixRk3a9B0c.",
		"The restricted one is [redacted].",
	],
	[
		"a GitHub ghp_ token",
		"Push with ghp_16C7e42F292c6912E7710c838347Ae178B4a then.",
		"Push with [redacted] then.",
	],
	[
		"a GitHub gho_ token",
		"OAuth gave gho_16C7e42F292c6912E7710c838347Ae178B4a back.",
		"OAuth gave [redacted] back.",
	],
	[
		"a GitHub ghs_ token",
		"The app used ghs_16C7e42F292c6912E7710c838347Ae178B4a here.",
		"The app used [redacted] here.",
	],
	[
		"a GitHub fine-grained github_pat_ token",
		"Use github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ today.",
		"Use [redacted] today.",
	],
	[
		"a Slack xox token",
		"Post with xoxb-1234567890-0987654321-AbCdEfGhIjKlMnOpQrStUvWx and xoxp-12345-67890-abcdef12345.",
		"Post with [redacted] and [redacted].",
	],
	[
		"an AWS access key id",
		"The key id is AKIAIOSFODNN7EXAMPLE, in us-east-1.",
		"The key id is [redacted], in us-east-1.",
	],
	[
		"a Google API key",
		"Maps uses AIzaSyD-9tSrke72PouQMnMX-a7eZSW0jkFMBWY on the page.",
		"Maps uses [redacted] on the page.",
	],
	[
		"credentials in a URL",
		"Connect to postgres://admin:hunter2-s3cret@db.internal:5432/app and redis://:p4ss@cache:6379.",
		"Connect to postgres://[redacted]@db.internal:5432/app and redis://[redacted]@cache:6379.",
	],
	[
		"a Bearer token",
		"curl -H 'Authorization: Bearer 8f2c1d9e7b6a5f4e3d2c1b0a' https://api.example.com",
		"curl -H 'Authorization: Bearer [redacted]' https://api.example.com",
	],
	[
		"a password, secret, token or API key assigned a value",
		'password=hunter2 SECRET: s3cr3t-v4lue token = abc123 api_key=k-1 apikey:k-2 API-KEY=k-3 "client_secret": "cs-9"',
		'password=[redacted] SECRET: [redacted] token = [redacted] api_key=[redacted] apikey:[redacted] API-KEY=[redacted] "client_secret": [redacted]',
	],
	["a PGP private key block", `Key:\n${PGP}\nDone.`, "Key:\n[redacted]\nDone."],
	[
		"an AWS secret access key, as its config names it",
		"aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY in the profile",
		"aws_secret_access_key = [redacted] in the profile",
	],
	[
		"a value given to a name ending in a secret word",
		"SECRET_KEY=django-insecure-0abc AccountKey=Zm9vYmFy== private_key: pk-123",
		"SECRET_KEY=[redacted] AccountKey=[redacted] private_key: [redacted]",
	],
	[
		"a password in a URL that holds a slash",
		"postgres://app:pa/ss@db.internal:5432/app",
		"postgres://[redacted]@db.internal:5432/app",
	],
	[
		"a GitLab, an npm and a webhook signing token",
		"glpat-xxxxxxxxxxxxxxxxxxxx npm_abcdefghijklmnopqrstuvwxyz0123456789 whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
		"[redacted] [redacted] [redacted]",
	],
	[
		"HTTP Basic credentials",
		"Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ== and Basic authentication stays",
		"Authorization: Basic [redacted] and Basic authentication stays",
	],
	[
		"a Slack and a Discord webhook",
		"Post to https://hooks.slack.com/services/T000/B000/XXXXXXXX or https://discord.com/api/webhooks/123456/abc-DEF_ghi",
		"Post to [redacted] or [redacted]",
	],
];

describe("redactSecrets(text, \"[redacted]\"), on hosted's scrubber's vectors", () => {
	it.each(HOSTED_CASES)("redacts %s as the scrubber did", (_what, text, redacted) => {
		expect(redactSecrets(text, "[redacted]")).toBe(redacted);
	});

	it.each([
		["dotted text", "a.".repeat(100_000)],
		["one long name", "token".repeat(40_000)],
	])("leaves 200,000 characters of %s as they are", (_what, text) => {
		expect(redactSecrets(text, "[redacted]")).toBe(text);
	});

	it("leaves plain text untouched", () => {
		const plain = [
			"Should we rotate the token before Friday, or wait until the audit?",
			"The password policy says twelve characters; the secret is out about the launch.",
			"Use sk-learn for the model, and see https://example.com/docs/a@b?x=1 for more.",
			"Email ada@example.com, ask about AKIA (it's a ticket prefix) and the github_pat docs.",
			"```ts\nconst bearer = header.split(' ')[1];\n```",
			"Keys: Bearer tokens expire; -----BEGIN CERTIFICATE----- blocks are public.",
		].join("\n\n");

		expect(redactSecrets(plain, "[redacted]")).toBe(plain);
	});

	it("is the same text when redacted twice", () => {
		const once = redactSecrets(HOSTED_CASES.map(([, text]) => text).join("\n"), "[redacted]");
		expect(redactSecrets(once, "[redacted]")).toBe(once);
	});
});

/**
 * Credentials in links whose paths hold long runs that aren't keys: a commit's id, a digest, a
 * dashboard's id, which the entropy rule leaves alone in an http link; and in links of other schemes,
 * a host and path one or two characters short of a key, which the `@` keeps apart from the `//`.
 */
const CREDENTIALED_LINKS = [
	"Pull from https://ci:t0ken@git.internal/org/repo/commit/a94a8fe5ccb19ba61c4c0873d391e987982fbbd3 please",
	"See https://admin:hunter2@grafana.internal/d/q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye8/overview",
	"Get https://u:p4ss@registry.example.com/v2/app/blobs/sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
	"Open http://ops:pa55word@dash.internal/workers/9f86d081884c7d659a2feaa0c55ad015/overview",
	"Use mongodb://app:s3cret@mongo/65f1a2b3c4d5e6f7a8b9c0d1 for it",
	"Try redis://:p4ssw0rd@cache/q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf now",
];

/** Every vector of both lists, the inbox's and hosted's, each kind of secret and each kind of words. */
const EVERY_VECTOR: ReadonlyArray<string> = [
	...UI_KEYS,
	...UI_MORE_KEYS,
	...UI_KEYS_BY_RULE,
	...UI_REPLIES,
	`x-${SHORT_JWT}`,
	`${UNSIGNED_JWT} then`,
	...HOSTED_KEYS.map(([, text]) => text),
	...HOSTED_NAMED.map(([, text]) => text),
	...HOSTED_CASES.map(([, text]) => text),
	...NAMED_ONLY,
	...SHORTEST.map((prefix) => `Use ${prefix}Zq9XZq9X then`),
	...MISMATCHED_ENDS,
	...CREDENTIALED_LINKS,
	...WEBHOOK_TAILS,
	...NAMED_RUNS.map(([text]) => text),
	...PADDED_KEYS,
	NAME_LIKE_A_KEY,
	...NAMES_THAT_GO.map(([text]) => text),
	...NAMES_DECIDED_ONCE.map(([text]) => text),
	...PUNCTUATED_HOOKS.map(([text]) => text),
	...BRACKETED_HOOKS,
	...GLUED.map(([text]) => text),
	`Use ${DEEP_CHAIN} now`,
];

/** Letters and digits, which a fuzzed user, password, host and path are made of. */
const ALPHANUMERIC = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/**
 * `count` credentialed links of six schemes, built by a seeded generator so each run reads the same
 * ones: a user (possibly empty) and a password, and a host and path whose run is 20 to 40 key
 * characters, so runs one and two short of a key come up often.
 */
const fuzzedLinks = (count: number): ReadonlyArray<string> => {
	let seed = 77;

	const below = (limit: number): number => {
		seed = (seed * 48_271) % 2_147_483_647;

		return seed % limit;
	};

	const pick = (from: ReadonlyArray<string>): string => from[below(from.length)] ?? "";

	const run = (length: number): string =>
		Array.from({ length }, () => ALPHANUMERIC.charAt(below(ALPHANUMERIC.length))).join("");

	return Array.from({ length: count }, () => {
		const scheme = pick(["http", "https", "postgres", "mongodb", "redis", "git+ssh"]);

		const host = pick([
			"db",
			"mongo",
			"cache",
			"rabbit",
			"localhost",
			"git.internal",
			"db.internal:5432",
		]);

		return `Use ${scheme}://${run(below(7))}:${run(6 + below(7))}@${host}/${run(20 + below(21))} now`;
	});
};

describe("Remove it", () => {
	it.each(EVERY_VECTOR)("leaves nothing the warning reads, in one press, of %s", (text) => {
		expect(looksLikeSecret(withoutSecrets(text))).toBe(false);
	});

	it("leaves nothing the warning reads, in one press, of 3,000 credentialed links of six schemes", () => {
		const links = fuzzedLinks(3000);

		expect(links.every((text) => looksLikeSecret(text))).toBe(true);
		expect(links.filter((text) => looksLikeSecret(withoutSecrets(text)))).toEqual([]);
	});
});

/** CPU time in microseconds, as Node gives it. */
interface CpuUsage {
	readonly user: number;
	readonly system: number;
}

/**
 * The Node process this file runs in: vitest forks one for each file it runs at a time, so its CPU
 * time is this file's own. The inbox is typed for the browser, which has no `process`.
 */
declare const process: { cpuUsage(previous?: CpuUsage): CpuUsage };

/**
 * How long `run` takes, in milliseconds of the process's own CPU time, not the clock's: the gate
 * runs every package's tests at once, and the clock counts the time the others are given too.
 */
const timed = (run: () => void): number => {
	const started = process.cpuUsage();
	run();
	const { user, system } = process.cpuUsage(started);

	return (user + system) / 1000;
};

/** `start` over and over, to 200,000 characters or just past. */
const repeated = (start: string): string => start.repeat(Math.ceil(200_000 / start.length));

/**
 * Text an agent could send to make a pattern read the same run again from every start in it, which
 * froze the inbox's tab: the two that took seconds, then one for each pattern built from its own
 * start (for credentials in a URL, which is read back from its `@`, ones with an `@` too; for a
 * webhook's address, which runs to the next space, ones with a tail and a comma and no space at all,
 * the comma making each a start of its own, and ones with the punctuation it leaves off at the end),
 * and for the entropy rule one 200,000-character run, runs one character short of a key, and runs
 * each after a key's name and its `=`; and, as Remove it and redaction read again what taking a
 * secret out would leave, secrets glued to one another so that each one's going joins or bares the
 * next, and a chain of them as deep as the text is long, alone and glued after runs one character
 * short of a key, as one run too long to read again. The warning reads a key's own shape alone, so
 * the patterns that words around a secret name (Bearer, Basic, a key's name) are timed by
 * `redactSecrets` alone.
 */
const ATTACKS: ReadonlyArray<readonly [string, string]> = [
	["a JWT's start after every hyphen", "eyJ-".repeat(50_000)],
	["dotted text", "a.".repeat(100_000)],
	["a private key's first line", repeated("-----BEGIN ")],
	["a Slack webhook's address", repeated("https://hooks.slack.com/services/")],
	["a Discord webhook's address", repeated("https://discord.com/api/v10/webhooks/")],
	[
		"a Slack webhook's address and a tail",
		repeated(`https://hooks.slack.com/services/T0/B0/x?${TAIL},`),
	],
	[
		"a Discord webhook's address and a tail",
		repeated(`https://discord.com/api/v10/webhooks/1/x.${TAIL},`),
	],
	[
		"a webhook's address and a run of punctuation to the end",
		`https://hooks.slack.com/services/T0/B0/x${").".repeat(100_000)}`,
	],
	[
		"webhooks' addresses, each with a run of ) after it",
		repeated(`https://discord.com/api/v10/webhooks/1/x${")".repeat(40)}`),
	],
	["a URL's scheme and name", repeated("https://a:")],
	["a URL's scheme", repeated("a://")],
	["a URL's scheme and name before every @", repeated("a://b:@")],
	["a password's colons before every @", repeated(`${":".repeat(255)}@`)],
	["an sk- key's start", repeated("sk-")],
	["a Stripe key's start", repeated("sk_live_")],
	["a GitHub token's start", repeated("ghp_")],
	["a fine-grained GitHub token's start", repeated("github_pat_")],
	["a GitLab token's start", repeated("glpat-")],
	["an npm token's start", repeated("npm_")],
	["a webhook signing secret's start", repeated("whsec_")],
	["a Slack token's start", repeated("xoxb-")],
	["an AWS key's start", repeated("AKIA")],
	["a Google API key's start", repeated("AIza")],
	["Bearer", repeated("Bearer ")],
	["Basic", repeated("Basic ")],
	["a password's name", repeated("password")],
	["one long name", "token".repeat(40_000)],
	["one key's run", repeated("q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye8")],
	["runs one character short of a key", repeated("q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye.")],
	["a key's name and its = before each run", repeated(`STRIPE_KEY=${TAIL} `)],
	[
		"a key's name and its = before each run, and no space before an @",
		`${repeated(`STRIPE_KEY=${TAIL},`)}@`,
	],
	[
		"a key's name and its = after another secret each time, and no space at all",
		repeated(`ghp_Zq9XZq9X.STRIPE_KEY=${TAIL},`),
	],
	[
		"JWTs that a webhook signing secret breaks, one after another with no space",
		repeated("eyJhdr.ab-whsec_abcdefgh+=.sigsig,"),
	],
	[
		"credentials in a URL glued after a key, one after another with no space",
		repeated(`${KEY_RUN}https://ci:t0ken@h,`),
	],
	[
		"links whose https a token took, each with a webhook's address glued after its path",
		repeated(`ghp_${TAIL}https://example.com/${KEY_RUN}${SLACK_HOOK} `),
	],
	["a chain of joins as deep as the text is long", repeated(DEEP_CHAIN)],
	[
		"a chain of joins glued after runs one character short of a key, too long a run to read again",
		`${repeated("q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye.")}${DEEP_CHAIN.repeat(10)}`,
	],
];

describe("every pattern, on 200,000 characters built to read a run again from each start", () => {
	it("is timed by its own CPU, not by time it spends waiting, as other tests are given", () => {
		// 150 ms asleep: what the clock counts while the gate runs every package's tests at once.
		expect(
			timed(() => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150)),
		).toBeLessThan(100);
	});

	it.each(ATTACKS)("reads %s in under 100 ms of CPU", (_what, text) => {
		expect(timed(() => looksLikeSecret(text))).toBeLessThan(100);
	});

	it.each(ATTACKS)("redacts %s in under 100 ms of CPU", (_what, text) => {
		expect(timed(() => redactSecrets(text, "[redacted]"))).toBeLessThan(100);
	});

	it.each(ATTACKS)("takes the secrets out of %s in under 100 ms of CPU", (_what, text) => {
		expect(timed(() => withoutSecrets(text))).toBeLessThan(100);
	});
});

describe("the inbox's ./secrets export", () => {
	it("is this list, by the package's own name", async () => {
		const exported = await import("@loopbacktools/inbox/secrets");
		expect(exported.looksLikeSecret).toBe(looksLikeSecret);
		expect(exported.withoutSecrets).toBe(withoutSecrets);
		expect(exported.redactSecrets).toBe(redactSecrets);
	});
});
