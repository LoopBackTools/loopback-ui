import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	dirtyProblem,
	pinOf,
	sourceLine,
	tarballsOf,
	versionOf,
	withOverrides,
} from "./vendor-server.ts";

describe("vendor:server", () => {
	it("takes the pin pack:release prints last", () => {
		expect(pinOf('packing…\n  { version: "0.8.0-dev.0", commit: "abc", manifest: "f00" }\n')).toBe(
			'{ version: "0.8.0-dev.0", commit: "abc", manifest: "f00" }',
		);
		expect(pinOf("nothing here")).toBeUndefined();
	});

	it("reads the version out of a pin", () => {
		expect(versionOf('{ version: "0.8.0-dev.0", commit: "abc", manifest: "f00" }')).toBe(
			"0.8.0-dev.0",
		);
		expect(versionOf('{ commit: "abc" }')).toBeUndefined();
	});

	it("names the three tarballs of the server line", () => {
		expect(tarballsOf("0.8.0-dev.0")).toEqual([
			"loopbacktools-contract-0.8.0-dev.0.tgz",
			"loopbacktools-server-0.8.0-dev.0.tgz",
			"loopbacktools-client-0.8.0-dev.0.tgz",
		]);
	});

	it("writes SOURCE as hosted writes it, one line", () => {
		expect(sourceLine("abc", '{ version: "0.8.0-dev.0", commit: "abc", manifest: "f00" }')).toBe(
			'loopback-server abc { version: "0.8.0-dev.0", commit: "abc", manifest: "f00" }',
		);
	});

	it("points each override at its tarball and leaves the rest of the file alone", () => {
		const out = withOverrides(readFileSync("pnpm-workspace.yaml", "utf8"), "0.9.0");
		expect(out).toContain('"@loopbacktools/client": file:./vendor/loopbacktools-client-0.9.0.tgz');
		expect(out).toContain("catalog:");
	});

	it("refuses a checkout with changes", () => {
		expect(dirtyProblem(" M src/x.ts\n", "/s")).toMatch(/uncommitted changes/);
		expect(dirtyProblem("", "/s")).toBeUndefined();
	});
});
