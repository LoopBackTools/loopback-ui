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
import { PackRefusal, packRelease } from "@loopbacktools/server/release";
import { releaseRefusal, uiLine, vendoredServer } from "./ui-line.ts";

const root = resolve(import.meta.dirname, "..");

try {
	const server = vendoredServer(readFileSync(join(root, "vendor/SOURCE"), "utf8"));
	if (server === undefined) throw new PackRefusal("vendor/SOURCE pins no server line");
	const refused = releaseRefusal(server);
	if (refused !== undefined) throw new PackRefusal(refused);
	await packRelease(uiLine(root));
} catch (error) {
	if (!(error instanceof PackRefusal)) throw error;
	console.error(`pack-release: ${error.message}`);
	process.exitCode = 1;
}
