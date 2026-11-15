/**
 * Packs the UI line's release: the inbox and the app, built from the commit checked out, with the
 * manifest of the release in the app's tarball. A deployment's install is held to that manifest by
 * `checkReleases` from `@loopbacktools/server/release`.
 *
 *     pnpm pack:release
 *
 * The tarballs are written to `release/`, from a clean checkout only. The last line printed is the
 * pin a deployment holds its install to: the version, the commit, and the sha256 of the manifest.
 */
import { join, resolve } from "node:path";
import { PackRefusal, packRelease } from "@loopbacktools/server/release";

const root = resolve(import.meta.dirname, "..");

try {
	await packRelease({
		root,
		out: join(root, "release"),
		carrier: "@loopbacktools/app",
		// In the order they depend on each other.
		folders: {
			"@loopbacktools/inbox": "packages/inbox",
			"@loopbacktools/app": "packages/app",
		},
		// What is built from the commit is not committed, so a change to what a package ships could
		// leave it behind without anything failing.
		mustShip: {
			"@loopbacktools/inbox": ["dist/src/", "styles.css"],
			"@loopbacktools/app": ["dist/src/", "styles.css"],
		},
		superseded: [],
	});
} catch (error) {
	if (!(error instanceof PackRefusal)) throw error;
	console.error(`pack-release: ${error.message}`);
	process.exitCode = 1;
}
