import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkReleases, readRelease } from "@loopbacktools/server/release";
import type { Pin } from "@loopbacktools/server/release";
import { describe, expect, it } from "vitest";
import { uiLine } from "./ui-line.ts";

const root = resolve(import.meta.dirname, "..");

/**
 * The server line this line is built on, as its `pnpm pack:release` printed it: the version, the
 * commit it was packed from, and the sha256 of its release's manifest. It moves with the version the
 * packages depend on.
 */
const SERVER_PIN: Pin = {
	version: "0.14.0",
	commit: "5d713957069befe4908e999d6ba3be0684c55ac2",
	manifest: "7e80c88eae1a7773a919acf4dff090fc843abc2b04b6f1001b346b70871a9882",
};

describe("the server line this line is built on", () => {
	it("is installed as the release it pins, file by file", async () => {
		expect(await checkReleases(root, [{ release: readRelease(), pin: SERVER_PIN }])).toEqual([]);
	});

	it("is the one version every package of this line names, exactly", () => {
		const named = [
			"package.json",
			"packages/inbox/package.json",
			"packages/app/package.json",
			"packages/playground/package.json",
		].flatMap((file) => {
			const manifest: {
				readonly dependencies?: Readonly<Record<string, string>>;
				readonly devDependencies?: Readonly<Record<string, string>>;
			} = JSON.parse(readFileSync(join(root, file), "utf8"));

			return Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })
				.filter(([name]) =>
					/^@loopbacktools\/(?:contract|server|messages|client|connect)$/.test(name),
				)
				.map(([, range]) => range);
		});

		expect(new Set(named)).toEqual(new Set([SERVER_PIN.version]));
	});

	it("is taken by the inbox and the app as their peer by one caret range on its minor line, which it is in", () => {
		const catalog = /^ {2}"@loopbacktools\/client": (.*)$/m.exec(
			readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"),
		)?.[1];

		expect(catalog).toBe(SERVER_PIN.version);

		// A server patch on the minor line needs no release of theirs. The range begins at the first client
		// that has all they use, which may be a patch itself: `^0.14.2` where 0.14.0 lacks some of it.
		const peers = new Set(
			Object.values(uiLine(root).folders).map((folder) => {
				const manifest: { readonly peerDependencies: Readonly<Record<string, string>> } =
					JSON.parse(readFileSync(join(root, folder, "package.json"), "utf8"));

				return manifest.peerDependencies["@loopbacktools/client"];
			}),
		);

		const [peer = ""] = peers;
		const [, line, patch] = /^\^(\d+\.\d+)\.(\d+)$/.exec(peer) ?? [];
		const [, pinnedLine, pinnedPatch] = /^(\d+\.\d+)\.(\d+)/.exec(SERVER_PIN.version) ?? [];

		expect(peers.size).toBe(1);
		expect(line, peer).toBe(pinnedLine);
		expect(Number(patch), peer).toBeLessThanOrEqual(Number(pinnedPatch));
	});
});

describe("pnpm pack:release", () => {
	it("packs packages that are not private, so a release's tarballs can be published", () => {
		for (const folder of Object.values(uiLine(root).folders)) {
			const manifest: { readonly private?: unknown } = JSON.parse(
				readFileSync(join(root, folder, "package.json"), "utf8"),
			);

			expect(manifest, folder).not.toHaveProperty("private");
		}
	});
});
