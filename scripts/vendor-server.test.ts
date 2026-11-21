import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	dirtyProblem,
	packArgs,
	pinOf,
	sourceLine,
	tarballsOf,
	versionOf,
	withOverrides,
	withServerPeer,
} from "./vendor-server.ts";

describe("vendor:server", () => {
	const PIN = '{ version: "0.8.0-dev.0.r4.gce6683f", commit: "ce6683f", manifest: "f00" }';

	it("packs the checkout as an unreleased line, as its contract's revision is still open", () => {
		expect(packArgs("/s")).toEqual(["--dir", "/s", "--silent", "pack:unreleased"]);
	});

	it("takes the pin pack:unreleased prints last", () => {
		expect(
			pinOf(`packing…\n  { version: "0.8.0-dev.0", commit: "x", manifest: "0" }\n  ${PIN}\n`),
		).toBe(PIN);
		expect(pinOf("nothing here")).toBeUndefined();
	});

	it("reads the version out of a pin, its prerelease stamp included", () => {
		expect(versionOf(PIN)).toBe("0.8.0-dev.0.r4.gce6683f");
		expect(versionOf('{ commit: "abc" }')).toBeUndefined();
	});

	it("names the three tarballs of the server line at the version the pin names", () => {
		expect(tarballsOf("0.8.0-dev.0.r4.gce6683f")).toEqual([
			"loopbacktools-contract-0.8.0-dev.0.r4.gce6683f.tgz",
			"loopbacktools-server-0.8.0-dev.0.r4.gce6683f.tgz",
			"loopbacktools-client-0.8.0-dev.0.r4.gce6683f.tgz",
		]);
	});

	it("writes SOURCE as hosted writes it, one line", () => {
		expect(sourceLine("ce6683f", PIN)).toBe(`loopback-server ce6683f ${PIN}`);
	});

	it("points each override at its tarball and leaves the rest of the file alone", () => {
		const out = withOverrides(readFileSync("pnpm-workspace.yaml", "utf8"), "0.9.0");
		expect(out).toContain('"@loopbacktools/client": file:./vendor/loopbacktools-client-0.9.0.tgz');
		expect(out).toContain("catalog:");
	});

	it("sets the packages' peer on the server line in the catalog: exact while unreleased, a range once released", () => {
		const yaml = readFileSync("pnpm-workspace.yaml", "utf8");
		// The version vendored now, which the client's override names and the catalog leaves alone.
		const vendored = versionOf(readFileSync("vendor/SOURCE", "utf8"));
		expect(withServerPeer(yaml, "0.8.0-dev.0.r5.gabc1234")).toContain(
			'  "@loopbacktools/client": 0.8.0-dev.0.r5.gabc1234\n',
		);
		expect(withServerPeer(yaml, "0.9.0")).toContain('  "@loopbacktools/client": ^0.9.0\n');
		expect(withServerPeer(yaml, "0.9.0")).toContain(
			`"@loopbacktools/client": file:./vendor/loopbacktools-client-${vendored}.tgz`,
		);
		expect(() => withServerPeer("catalog:\n  react: 19.3.1\n", "0.9.0")).toThrow(/catalog/);
	});

	it("refuses a checkout with changes", () => {
		expect(dirtyProblem(" M src/x.ts\n", "/s")).toMatch(/uncommitted changes/);
		expect(dirtyProblem("", "/s")).toBeUndefined();
	});
});
