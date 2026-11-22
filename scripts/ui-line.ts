/**
 * The UI line, as `pnpm pack:release` and `pnpm pack:unreleased` pack it: the inbox and the app, at
 * one version and one commit, with the manifest of the release in the app's tarball. And the server
 * line it is built on, as vendored in `vendor/`: while that line is unreleased (its contract's
 * revision still open), this one is too.
 */
import { join } from "node:path";
import {
	isUnreleased,
	PackRefusal,
	readSource,
	unreleasedRevision,
} from "@loopbacktools/server/release";
import type { PackOptions } from "@loopbacktools/server/release";

/** The UI line's packages, and what each must ship, packed from the workspace at `root`. */
export const uiLine = (root: string) => ({
	root,
	out: join(root, "release"),
	carrier: "@loopbacktools/app",
	// In the order they depend on each other.
	folders: {
		"@loopbacktools/inbox": "packages/inbox",
		"@loopbacktools/app": "packages/app",
	},
	// What is built from the commit is not committed, so a change to what a package ships could leave
	// it behind without anything failing.
	mustShip: {
		"@loopbacktools/inbox": ["dist/src/", "styles.css"],
		"@loopbacktools/app": ["dist/src/", "styles.css"],
	},
	superseded: [],
});

/**
 * The server line's version `vendor/SOURCE` pins, read with the server's own reader. A note that
 * isn't as the server writes it is refused with its `PinRefusal`, and one with no server line with a
 * `PackRefusal`.
 */
export const vendoredServer = (source: string): string => {
	const server = readSource(source).find(({ repo }) => repo === "loopback-server");

	if (server === undefined) {
		throw new PackRefusal("vendor/SOURCE pins no server line");
	}

	return server.pin.version;
};

/**
 * The range the UI's packages take the server line's client at: the vendored version exactly while
 * that line is unreleased, as no other build of it is the one this line was tested with; from it on,
 * within its minor, once it is released.
 */
export const peerRange = (version: string): string =>
	isUnreleased(version) ? version : `^${version}`;

/** Why the UI line can't be released on the vendored server line, if it can't. */
export const releaseRefusal = (server: string): string | undefined =>
	isUnreleased(server)
		? `the server line vendored in vendor/ is unreleased (${server}): a release built on it could never be installed as released, so pack this line with pnpm pack:unreleased, or vendor a released server line first`
		: undefined;

/** Why the UI line can't be packed unreleased on the vendored server line, if it can't. */
export const unreleasedRefusal = (server: string): string | undefined =>
	isUnreleased(server)
		? undefined
		: `the server line vendored in vendor/ is released (${server}): pack this line with pnpm pack:release`;

/**
 * The UI line packed unreleased, for vendoring into hosted while the server line it is built on is:
 * every package at a prerelease naming the server line's open revision and this line's commit
 * (`0.8.0-dev.0.r4.g<short sha>`), and private, so it is never published.
 */
export const unreleasedOptions = (root: string, server: string): PackOptions => ({
	...uiLine(root),
	unreleased: true,
	openRevision: unreleasedRevision(server),
});
