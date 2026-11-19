import { describe, expect, it } from "vitest";
import { looksLikeSecret, withoutSecrets } from "../src/secrets.ts";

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
});

describe("withoutSecrets", () => {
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
