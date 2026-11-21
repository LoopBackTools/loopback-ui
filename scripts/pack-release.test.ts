import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PackRefusal } from "@loopbacktools/server/release";
import type { PackOptions } from "@loopbacktools/server/release";
import { afterEach, describe, expect, it, vi } from "vitest";
import { packReleaseAt } from "./pack-release.ts";
import { uiLine } from "./ui-line.ts";

/** A workspace whose vendor/SOURCE pins the server line at `version`. */
const vendoring = (version: string): string => {
	const root = mkdtempSync(join(tmpdir(), "pack-release-"));
	mkdirSync(join(root, "vendor"));
	writeFileSync(
		join(root, "vendor/SOURCE"),
		`loopback-server ce6683f { version: "${version}", commit: "ce6683f", manifest: "f00" }\n`,
	);
	roots.push(root);

	return root;
};

const roots: Array<string> = [];

afterEach(() => {
	for (const root of roots.splice(0)) {
		rmSync(root, { recursive: true, force: true });
	}
});

describe("pnpm pack:release's entry", () => {
	it("refuses, packing nothing, while the vendored server line is an unreleased stamp", async () => {
		const pack = vi.fn<(options: PackOptions) => Promise<undefined>>(async () => undefined);

		const refused = await packReleaseAt(vendoring("0.8.0-dev.0.r4.gce6683f"), pack).catch(
			// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a rejection's reason is unknown, as use-unknown-in-catch-callback-variable says, and catch-error-name names it error
			(error: unknown) => error,
		);

		expect(refused).toBeInstanceOf(PackRefusal);
		expect((refused as Error).message).toMatch(/unreleased \(0\.8\.0-dev\.0\.r4\.gce6683f\)/);
		expect(pack).not.toHaveBeenCalled();
	});

	it("packs the UI line once a released server line is vendored", async () => {
		const pack = vi.fn<(options: PackOptions) => Promise<undefined>>(async () => undefined);
		const root = vendoring("0.8.0");
		await packReleaseAt(root, pack);
		expect(pack).toHaveBeenCalledWith(uiLine(root));
	});
});
