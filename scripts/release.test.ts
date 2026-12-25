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

	it("is taken by the inbox and the app as their peer by a caret range on its minor line", () => {
		const catalog = /^ {2}"@loopbacktools\/client": (.*)$/m.exec(
			readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"),
		)?.[1];

		expect(catalog).toBe(SERVER_PIN.version);

		// Any client on the pinned version's minor line serves the inbox and the app, so a server patch
		// on that line needs no release of theirs: `^0.11.0` for 0.11.0, and only that form.
		const peer = SERVER_PIN.version.replace(/^(\d+)\.(\d+)\.\d+.*$/, "^$1.$2.0");

		expect(peer).toMatch(/^\^\d+\.\d+\.0$/);

		for (const folder of Object.values(uiLine(root).folders)) {
			const manifest: { readonly peerDependencies: Readonly<Record<string, string>> } = JSON.parse(
				readFileSync(join(root, folder, "package.json"), "utf8"),
			);

			expect(manifest.peerDependencies["@loopbacktools/client"], folder).toBe(peer);
		}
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
