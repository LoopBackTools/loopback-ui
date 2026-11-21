/**
 * Vendors the server line the UI is built and tested against: `@loopbacktools/contract`, `server` and
 * `client`, packed from a loopback-server checkout at its HEAD.
 *
 *     pnpm vendor:server <path to a clean loopback-server checkout>
 *
 * A checkout with uncommitted changes is refused: its commit wouldn't say what was vendored. The
 * script runs `pnpm pack:unreleased` there, clears `vendor/` of every earlier tarball, copies the
 * three the pin names, writes `vendor/SOURCE` as hosted's `scripts/vendor.sh` writes its server line
 * (the repository, the commit packed and the pin), points the overrides in `pnpm-workspace.yaml` at
 * the tarballs, sets the catalog's entry the packages take the client as a peer at (`withServerPeer`),
 * and installs. The tarballs are named for the version the pin names, which changes
 * with every commit packed.
 */
import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { peerRange } from "./ui-line.ts";

/** The packages of the server line, in the order they depend on each other. */
const PACKAGES = ["contract", "server", "client"] as const;

/** Why the script stopped, said without a stack: nothing in `vendor/` has changed. */
class RefusalError extends Error {}

/** The pin `pack:unreleased` prints last: `{ version: "…", commit: "…", manifest: "…" }`. */
export const pinOf = (packOutput: string): string | undefined =>
	packOutput
		.split("\n")
		.findLast((line) => /^\s*\{ version: "/.test(line))
		?.trim();

/** The version a pin names. */
export const versionOf = (pin: string): string | undefined =>
	/\{ version: "([^"]+)"/.exec(pin)?.[1];

/** The tarballs of the server line at a version, as `pnpm pack` names them. */
export const tarballsOf = (version: string): ReadonlyArray<string> =>
	PACKAGES.map((name) => `loopbacktools-${name}-${version}.tgz`);

/** `vendor/SOURCE`'s line: the repository, the commit packed, and the pin. */
export const sourceLine = (commit: string, pin: string): string =>
	`loopback-server ${commit} ${pin}`;

/**
 * The workspace file with each package's override pointed at its tarball in `vendor/`, and every other
 * line as it was. An override missing from the file is refused rather than added: the file is ours to
 * keep, and the script only moves what it already holds.
 */
export const withOverrides = (workspaceYaml: string, version: string): string =>
	PACKAGES.reduce((yaml, name) => {
		const line = new RegExp(`^(\\s*)"@loopbacktools/${name}": .*$`, "m");

		if (!line.test(yaml)) {
			throw new RefusalError(`pnpm-workspace.yaml has no override for "@loopbacktools/${name}".`);
		}

		return yaml.replace(
			line,
			`$1"@loopbacktools/${name}": file:./vendor/loopbacktools-${name}-${version}.tgz`,
		);
	}, workspaceYaml);

/**
 * The workspace file with the catalog's entry for the server line's client, which the UI's packages
 * take as their peer (`catalog:`), set to the range `pnpm pack` writes into their tarballs: the
 * vendored version exactly while it is unreleased, from it on once it is released (`peerRange`).
 */
export const withServerPeer = (workspaceYaml: string, version: string): string => {
	const line = /^ {2}"@loopbacktools\/client": (?!file:).*$/m;

	if (!line.test(workspaceYaml)) {
		throw new RefusalError(`pnpm-workspace.yaml's catalog has no "@loopbacktools/client".`);
	}

	return workspaceYaml.replace(line, `  "@loopbacktools/client": ${peerRange(version)}`);
};

/** Why a checkout can't be packed, given what `git status --porcelain` printed there. */
export const dirtyProblem = (porcelain: string, checkout: string): string | undefined =>
	porcelain.trim() === ""
		? undefined
		: `${checkout} has uncommitted changes: commit them first, so vendor/SOURCE names what was vendored.\n${porcelain.trimEnd()}`;

/**
 * The call that packs the checkout's server line into its `release/`, printing the pin last. Its
 * contract's revision is open until it is released, so the line is packed unreleased: at a prerelease
 * naming the revision and the commit (`0.8.0-dev.0.r4.gce6683f`), private, so it is never published.
 */
export const packArgs = (checkout: string): ReadonlyArray<string> => [
	"--dir",
	checkout,
	"--silent",
	"pack:unreleased",
];

const run = (command: string, args: ReadonlyArray<string>): string =>
	execFileSync(command, args, { encoding: "utf8" });

const vendorServer = (checkout: string): void => {
	const root = resolve(import.meta.dirname, "..");
	const vendor = join(root, "vendor");

	const dirty = dirtyProblem(run("git", ["-C", checkout, "status", "--porcelain"]), checkout);

	if (dirty !== undefined) {
		throw new RefusalError(dirty);
	}

	let packed: string;

	try {
		packed = run("pnpm", packArgs(checkout));
	} catch (error) {
		// SAFETY: `run` throws what execFileSync does, an Error carrying the command's stdout as a
		// string, read with `encoding: "utf8"`, or null where the command didn't start.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a check of its stdout would read a thrown null as empty output, where this throws on it
		const output = (error as { stdout?: string }).stdout ?? "";
		throw new RefusalError(`pnpm pack:unreleased failed in ${checkout}:\n${output}`);
	}

	const pin = pinOf(packed);

	if (pin === undefined) {
		throw new RefusalError(`pnpm pack:unreleased in ${checkout} printed no pin:\n${packed}`);
	}

	const version = versionOf(pin);

	if (version === undefined) {
		throw new RefusalError(`The pin names no version: ${pin}`);
	}

	const tarballs = tarballsOf(version);

	for (const name of tarballs) {
		if (!existsSync(join(checkout, "release", name))) {
			throw new RefusalError(
				`${join(checkout, "release", name)} is missing, which the pin names: ${pin}`,
			);
		}
	}

	const workspace = join(root, "pnpm-workspace.yaml");

	const overridden = withServerPeer(
		withOverrides(readFileSync(workspace, "utf8"), version),
		version,
	);

	const source = `${sourceLine(run("git", ["-C", checkout, "rev-parse", "HEAD"]).trim(), pin)}\n`;

	for (const name of readdirSync(vendor)) {
		if (/^loopbacktools-.*\.tgz$/.test(name)) {
			rmSync(join(vendor, name));
		}
	}

	for (const name of tarballs) {
		copyFileSync(join(checkout, "release", name), join(vendor, name));
	}

	writeFileSync(join(vendor, "SOURCE"), source);
	writeFileSync(workspace, overridden);

	execFileSync("pnpm", ["install"], { cwd: root, stdio: "inherit" });
	process.stdout.write(`vendored:\n${source}`);
};

if (import.meta.main) {
	const [checkout, ...rest] = process.argv.slice(2);

	if (checkout === undefined || rest.length > 0) {
		// oxlint-disable-next-line no-console -- the script's output: a direct write would throw on a closed pipe, where console stays quiet
		console.error("usage: pnpm vendor:server <path to a clean loopback-server checkout>");
		process.exitCode = 2;
	} else {
		try {
			vendorServer(resolve(checkout));
		} catch (error) {
			if (!(error instanceof RefusalError)) {
				throw error;
			}

			// oxlint-disable-next-line no-console -- the script's output: a direct write would throw on a closed pipe, where console stays quiet
			console.error(`vendor:server: ${error.message}`);
			process.exitCode = 1;
		}
	}
}
