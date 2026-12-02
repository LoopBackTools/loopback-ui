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
import { resolve } from "node:path";
import { packRelease, runReleaseScript } from "@loopbacktools/server/release";
import { uiLine } from "./ui-line.ts";

await runReleaseScript("pack-release", () =>
	packRelease(uiLine(resolve(import.meta.dirname, ".."))),
);
