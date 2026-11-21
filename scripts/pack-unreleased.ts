/**
 * Packs the UI line while the server line vendored in `vendor/` is unreleased, for vendoring it into
 * hosted during development, never for publishing: the same tarballs, manifest and pin as
 * `pnpm pack:release`, with every package at a prerelease naming the server line's open revision and
 * this line's commit, as `0.8.0-dev.0.r4.g1a2b3c4`, the app's peer on the inbox stamped the same way,
 * and private, so that publishing refuses it. Their peer on the server line's client names the
 * vendored version exactly (the workspace's catalog, which `pnpm vendor:server` writes).
 *
 *     pnpm pack:unreleased
 *
 * The tarballs are written to `release/`, from a clean checkout only, which is left clean whether
 * packing succeeds or fails. The last line printed is the pin a deployment holds its install to. It
 * refuses once the vendored server line is released: this line is released with `pnpm pack:release`.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PackRefusal as PackRefusalError, packRelease } from "@loopbacktools/server/release";
import { unreleasedOptions, unreleasedRefusal, vendoredServer } from "./ui-line.ts";

const root = resolve(import.meta.dirname, "..");

try {
	const server = vendoredServer(readFileSync(join(root, "vendor/SOURCE"), "utf8"));

	if (server === undefined) {
		throw new PackRefusalError("vendor/SOURCE pins no server line");
	}

	const refused = unreleasedRefusal(server);

	if (refused !== undefined) {
		throw new PackRefusalError(refused);
	}

	await packRelease(unreleasedOptions(root, server));
} catch (error) {
	if (!(error instanceof PackRefusalError)) {
		throw error;
	}

	// oxlint-disable-next-line no-console -- the script's output: a direct write would throw on a closed pipe, where console stays quiet
	console.error(`pack-unreleased: ${error.message}`);
	process.exitCode = 1;
}
