/**
 * The UI line, as `pnpm pack:release` packs it: the inbox and the app, at one version and one commit,
 * with the manifest of the release in the app's tarball. It depends on the server line by version,
 * as the packages npm holds: `scripts/release.test.ts` holds the install to the release it pins.
 */
import { join } from "node:path";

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
