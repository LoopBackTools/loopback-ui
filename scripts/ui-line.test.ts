import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
	peerRange,
	releaseRefusal,
	revisionOf,
	uiLine,
	unreleasedOptions,
	unreleasedRefusal,
	vendoredServer,
} from "./ui-line.ts";

const root = resolve(import.meta.dirname, "..");
const STAMPED = "0.8.0-dev.0.r4.gce6683f";

describe("the server line the UI is built on", () => {
	it("reads the revision an unreleased server line is stamped with", () => {
		expect(revisionOf(STAMPED)).toBe(4);
		expect(revisionOf("0.8.0-r5.g34fd463")).toBe(5);
		expect(revisionOf("0.8.0-dev.0")).toBeUndefined();
		expect(revisionOf("0.8.0")).toBeUndefined();
	});

	it("reads the version vendor/SOURCE pins", () => {
		expect(
			vendoredServer(
				`loopback-server ce6683f { version: "${STAMPED}", commit: "ce6683f", manifest: "f00" }\n`,
			),
		).toBe(STAMPED);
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
			const manifest = JSON.parse(readFileSync(join(root, folder, "package.json"), "utf8")) as {
				readonly private?: unknown;
			};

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
		const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
			readonly scripts: Readonly<Record<string, string>>;
		};

		expect(scripts["pack:unreleased"]).toBe("node scripts/pack-unreleased.ts");
	});
});

describe("the packages' peer on the server line", () => {
	it("comes from the workspace's catalog, which names the vendored version exactly while it is unreleased", () => {
		for (const folder of Object.values(uiLine(root).folders)) {
			const { peerDependencies } = JSON.parse(
				readFileSync(join(root, folder, "package.json"), "utf8"),
			) as { readonly peerDependencies: Readonly<Record<string, string>> };

			expect(peerDependencies["@loopbacktools/client"], folder).toBe("catalog:");
		}

		const vendored = vendoredServer(readFileSync(join(root, "vendor/SOURCE"), "utf8"));
		expect(vendored).toBeDefined();
		expect(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8")).toContain(
			`  "@loopbacktools/client": ${peerRange(vendored ?? "")}\n`,
		);
	});
});
