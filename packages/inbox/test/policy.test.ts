import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { directivesOf, INBOX_POLICY, policyHeader, policyProblems } from "../src/policy.ts";

/** The policy this package's README gave as hosted's, before the inbox shipped its own. */
const README_BEFORE =
	"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'";

/** What self-host's public/_headers serves its inbox under, at loopback 345d43e. */
const SELF_HOST =
	"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/** What hosted's apps/app/public/_headers serves its inbox under. */
const HOSTED =
	"default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://challenges.cloudflare.com; worker-src 'self'; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/** Hosted's own sources: Turnstile, which guards its sign-in links. */
const TURNSTILE = {
	"script-src": ["https://challenges.cloudflare.com"],
	"frame-src": ["https://challenges.cloudflare.com"],
};

describe("the content security policy the inbox is served under", () => {
	it("lists what the README's old policy lacks, and the source it served that the inbox now needs no more", () => {
		expect(policyProblems(README_BEFORE)).toEqual([
			"script-src also allows 'wasm-unsafe-eval'",
			"object-src is missing",
			"base-uri is missing",
			"form-action is missing",
		]);
	});

	it("finds nothing amiss in its own policy, as a header writes it", () => {
		expect(policyProblems(policyHeader(INBOX_POLICY))).toEqual([]);
	});

	it("has no worker source, and a script source of 'self' alone, named in no header it writes", () => {
		expect(INBOX_POLICY).not.toHaveProperty("worker-src");
		expect(INBOX_POLICY["script-src"]).toEqual(["'self'"]);
		expect(policyHeader(INBOX_POLICY)).not.toMatch(/wasm-unsafe-eval|worker-src/);
	});

	it("names the old self-host and hosted headers' Graphviz sources as extra", () => {
		expect(policyProblems(SELF_HOST)).toEqual([
			"script-src also allows 'wasm-unsafe-eval'",
			"worker-src is served, though neither the inbox nor the deployment's own sources set it",
		]);
		expect(policyProblems(HOSTED, TURNSTILE)).toEqual([
			"script-src also allows 'wasm-unsafe-eval'",
			"worker-src is served, though neither the inbox nor the deployment's own sources set it",
		]);
	});

	it("names neither Graphviz source in its doc or the README", () => {
		for (const file of ["../src/policy.ts", "../README.md"]) {
			expect(readFileSync(new URL(file, import.meta.url), "utf8")).not.toMatch(
				/wasm-unsafe-eval|worker-src|Graphviz/,
			);
		}
	});

	it("takes a deployment's own sources as given, and says where they aren't", () => {
		const hosted = HOSTED.replace(" 'wasm-unsafe-eval'", "").replace(" worker-src 'self';", "");

		const selfHost = SELF_HOST.replace(" 'wasm-unsafe-eval'", "").replace(
			" worker-src 'self';",
			"",
		);

		expect(policyProblems(hosted, TURNSTILE)).toEqual([]);
		expect(policyProblems(hosted)).toEqual([
			"script-src also allows https://challenges.cloudflare.com",
			"frame-src is served, though neither the inbox nor the deployment's own sources set it",
		]);
		expect(policyProblems(selfHost, TURNSTILE)).toEqual([
			"script-src lacks https://challenges.cloudflare.com",
			"frame-src is missing",
		]);
		expect(policyProblems(selfHost)).toEqual([]);
	});

	it("says where a page is served a source the inbox doesn't need, as an outside image's", () => {
		expect(
			policyProblems(
				SELF_HOST.replace(" 'wasm-unsafe-eval'", "")
					.replace(" worker-src 'self';", "")
					.replace("img-src 'self'", "img-src https: 'self'"),
			),
		).toEqual(["img-src also allows https:"]);
	});

	it("reads a header as the browser does: names in any case, and the first of a directive named twice", () => {
		expect(directivesOf("Script-Src 'self'; img-src 'self'; img-src https:; ;")).toEqual({
			"script-src": ["'self'"],
			"img-src": ["'self'"],
		});
		expect(directivesOf(null)).toEqual({});
	});
});
