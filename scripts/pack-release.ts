/**
 * Packs the UI line's release: the inbox and the app, built from the commit checked out, with the
 * manifest of the release in the app's tarball. A deployment's install is held to that manifest by
 * `checkReleases` from `@loopbacktools/server/release`.
 *
 *     pnpm pack:release
 *
 * The tarballs are written to `release/`, from a clean checkout only. The last line printed is the
 * pin a deployment holds its install to: the version, the commit, and the sha256 of the manifest. It
 * refuses while the server line vendored in `vendor/` is unreleased: this line is then packed with
 * `pnpm pack:unreleased`.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PackRefusal as PackRefusalError, packRelease } from "@loopbacktools/server/release";
import type { PackOptions } from "@loopbacktools/server/release";
import { releaseRefusal, uiLine, vendoredServer } from "./ui-line.ts";

/**
 * Packs the release of the workspace at `root` with `pack`, refusing with a `PackRefusal` before
 * anything is packed while the server line its `vendor/SOURCE` pins is unreleased.
 */
export const packReleaseAt = async (
	root: string,
	pack: (options: PackOptions) => ReturnType<typeof packRelease> | Promise<undefined> = packRelease,
): Promise<void> => {
	const server = vendoredServer(readFileSync(join(root, "vendor/SOURCE"), "utf8"));

	if (server === undefined) {
		throw new PackRefusalError("vendor/SOURCE pins no server line");
	}

	const refused = releaseRefusal(server);

	if (refused !== undefined) {
		throw new PackRefusalError(refused);
	}

	await pack(uiLine(root));
};

if (import.meta.main) {
	try {
		await packReleaseAt(resolve(import.meta.dirname, ".."));
	} catch (error) {
		if (!(error instanceof PackRefusalError)) {
			throw error;
		}

		// oxlint-disable-next-line no-console -- the script's output: a direct write would throw on a closed pipe, where console stays quiet
		console.error(`pack-release: ${error.message}`);
		process.exitCode = 1;
	}
}
