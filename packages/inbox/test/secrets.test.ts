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

describe("looksLikeSecret", () => {
	it.each([
		"sk_live_51Hx2bEwqKp3Zt9Ls0aBcDeFgH",
		`ghp_${"a1B2".repeat(9)}`,
		"AKIAIOSFODNN7EXAMPLE",
		"xoxb-1234-5678-abcdEFGH",
		"-----BEGIN OPENSSH PRIVATE KEY-----",
		"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlLXZhbHVl",
		"q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye8",
	])("reads %s as a secret", (text) => expect(looksLikeSecret(text)).toBe(true));

	it.each([
		"item Stripe test",
		"https://dash.cloudflare.com/abc/workers",
		"the quick brown fox jumps over the lazy dog again",
	])("doesn't read %s as one", (text) => expect(looksLikeSecret(text)).toBe(false));

	it.each([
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
	])("reads %s, among the rest of the shapes, as a secret", (text) =>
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

	it.each([
		// A 64-character hex key.
		"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
		// A base64 key, with its + and /.
		"dGhpcyBpcyBh+IHNlY3JldCBrZXkgZm9y/IHRlc3Rpbmc9OTk=",
		// A known shape is a key wherever it is, in a link too.
		"https://hooks.example.com/in?key=sk_live_51Hx2bEwqKp3Zt9Ls0aBcDeFgH",
	])("reads the key %s as a secret", (text) => expect(looksLikeSecret(text)).toBe(true));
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

describe("a JWT", () => {
	it("is read straight after a hyphen, as a word boundary before it read it", () => {
		expect(looksLikeSecret(`x-${SHORT_JWT}`)).toBe(true);
		expect(redactSecrets(`x-${SHORT_JWT}`, "[redacted]")).toBe("x-[redacted]");
	});

	it("is read unsigned, its signature empty, as hosted's list read it", () => {
		expect(redactSecrets("eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0. then", "[redacted]")).toBe(
			"[redacted] then",
		);
	});
});

/**
 * Each shape hosted's list brought, in a vector only its own pattern reads: no run in it is long
 * enough, or varied enough, for the entropy rule. Made up for these tests, each shaped like the real
 * one; what names the secret stays, the secret goes.
 */
const HOSTED_SECRETS: ReadonlyArray<readonly [string, string, string]> = [
	[
		"a PGP private key's first line",
		"Key: -----BEGIN PGP PRIVATE KEY BLOCK-----",
		"Key: [redacted]",
	],
	[
		"an AWS secret access key, as its config names it",
		"aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY in the profile",
		"aws_secret_access_key = [redacted] in the profile",
	],
	["a value given to SECRET_KEY", "SECRET_KEY=django-insecure-0abc", "SECRET_KEY=[redacted]"],
	["a GitLab token", "Use glpat-xxxxxxxxxxxxxxxxxxxx here", "Use [redacted] here"],
	["an npm token", `Publish with npm_${"aB3".repeat(12)} then`, "Publish with [redacted] then"],
	[
		"a webhook signing secret",
		"Sign with whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw then",
		"Sign with [redacted] then",
	],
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
		"a Bearer token",
		"Authorization: Bearer 8f2c1d9e7b6a5f4e3d2c1b0a",
		"Authorization: Bearer [redacted]",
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

describe("the shapes hosted's list brought", () => {
	it.each(HOSTED_SECRETS)("reads %s as a secret", (_what, text) => {
		expect(looksLikeSecret(text)).toBe(true);
	});

	it.each(HOSTED_SECRETS)("redacts %s, keeping what names it", (_what, text, redacted) => {
		expect(redactSecrets(text, "[redacted]")).toBe(redacted);
	});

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

/** How long `run` takes, in milliseconds by the clock. */
const timed = (run: () => void): number => {
	const started = performance.now();
	run();

	return performance.now() - started;
};

/** `start` over and over, to 200,000 characters or just past. */
const repeated = (start: string): string => start.repeat(Math.ceil(200_000 / start.length));

/**
 * Text an agent could send to make a pattern read the same run again from every start in it, which
 * froze the inbox's tab: the two that took seconds, then one for each pattern built from its own
 * start, and a 200,000-character run for the entropy rule.
 */
const ATTACKS: ReadonlyArray<readonly [string, string]> = [
	["a JWT's start after every hyphen", "eyJ-".repeat(50_000)],
	["dotted text", "a.".repeat(100_000)],
	["a private key's first line", repeated("-----BEGIN ")],
	["a Slack webhook's address", repeated("https://hooks.slack.com/services/")],
	["a Discord webhook's address", repeated("https://discord.com/api/v10/webhooks/")],
	["a URL's scheme and name", repeated("https://a:")],
	["a URL's scheme", repeated("a://")],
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
];

describe("every pattern, on 200,000 characters built to read a run again from each start", () => {
	it.each(ATTACKS)("reads %s in under 100 ms", (_what, text) => {
		expect(timed(() => looksLikeSecret(text))).toBeLessThan(100);
	});

	it.each(ATTACKS)("redacts %s in under 100 ms", (_what, text) => {
		expect(timed(() => redactSecrets(text, "[redacted]"))).toBeLessThan(100);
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
