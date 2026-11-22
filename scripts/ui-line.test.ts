import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PackRefusal, PinRefusal } from "@loopbacktools/server/release";
import {
	peerRange,
	releaseRefusal,
	uiLine,
	unreleasedOptions,
	unreleasedRefusal,
	vendoredServer,
} from "./ui-line.ts";

const root = resolve(import.meta.dirname, "..");
const STAMPED = "0.8.0-dev.0.r4.gce6683f";
const COMMIT = "ce6683f0123456789abcdef0123456789abcdef0";
const MANIFEST = "f00".padEnd(64, "0");

describe("the server line the UI is built on", () => {
	it("reads the version vendor/SOURCE pins, as the server's readSource reads it", () => {
		expect(
			vendoredServer(
				`loopback-server ${COMMIT} { version: "${STAMPED}", commit: "${COMMIT}", manifest: "${MANIFEST}" }\n`,
			),
		).toBe(STAMPED);
	});

	it("refuses a vendor/SOURCE that pins no server line, or isn't as the server writes it", () => {
		expect(() => vendoredServer("")).toThrow(PackRefusal);
		expect(() =>
			vendoredServer(`loopback-server ${COMMIT} { version: "${STAMPED}", commit: "${COMMIT}" }\n`),
		).toThrow(PinRefusal);
	});

	it("is taken at the vendored version exactly while it is unreleased, and from it on once released", () => {
		expect(peerRange(STAMPED)).toBe(STAMPED);
		expect(peerRange("0.8.0")).toBe("^0.8.0");
	});
});

describe("pnpm pack:release", () => {
	it("refuses while the vendored server line is unreleased", () => {
		expect(releaseRefusal(STAMPED)).toMatch(
			/unreleased.*0\.8\.0-dev\.0\.r4\.gce6683f.*pack:unreleased/s,
		);
		expect(releaseRefusal("0.8.0")).toBeUndefined();
	});

	it("packs packages that are not private, so a release's tarballs can be published", () => {
		for (const folder of Object.values(uiLine(root).folders)) {
			const manifest: { readonly private?: unknown } = JSON.parse(
				readFileSync(join(root, folder, "package.json"), "utf8"),
			);

			expect(manifest, folder).not.toHaveProperty("private");
		}
	});
});

describe("pnpm pack:unreleased", () => {
	it("packs the UI line unreleased, at the vendored server line's open revision", () => {
		expect(unreleasedOptions(root, STAMPED)).toEqual({
			...uiLine(root),
			unreleased: true,
			openRevision: 4,
		});
	});

	it("refuses once the vendored server line is released, which pack:release packs with", () => {
		expect(unreleasedRefusal("0.8.0")).toMatch(/released.*0\.8\.0.*pack:release/s);
		expect(unreleasedRefusal(STAMPED)).toBeUndefined();
	});

	it("is a script of the workspace, beside pack:release", () => {
		const { scripts }: { readonly scripts: Readonly<Record<string, string>> } = JSON.parse(
			readFileSync(join(root, "package.json"), "utf8"),
		);

		expect(scripts["pack:unreleased"]).toBe("node scripts/pack-unreleased.ts");
	});
});

describe("the packages' peer on the server line", () => {
	it("comes from the workspace's catalog, which names the vendored version exactly while it is unreleased", () => {
		for (const folder of Object.values(uiLine(root).folders)) {
			const { peerDependencies }: { readonly peerDependencies: Readonly<Record<string, string>> } =
				JSON.parse(readFileSync(join(root, folder, "package.json"), "utf8"));

			expect(peerDependencies["@loopbacktools/client"], folder).toBe("catalog:");
		}

		const vendored = vendoredServer(readFileSync(join(root, "vendor/SOURCE"), "utf8"));
		expect(vendored).toBeDefined();
		expect(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8")).toContain(
			`  "@loopbacktools/client": ${peerRange(vendored ?? "")}\n`,
		);
	});
});
