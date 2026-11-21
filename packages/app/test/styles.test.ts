/// <reference types="node" />
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";

const folder = join(import.meta.dirname, "..");

/**
 * Tailwind generates a class only where it is told to look for it. An app that installs this package
 * ignores node_modules, so the stylesheet must point Tailwind at the code the package ships, as well
 * as at the source this repository builds from.
 */
it("points Tailwind at the code the package ships and at the source it is built from", async () => {
	const css = await readFile(join(folder, "styles.css"), "utf8");
	const sources = [...css.matchAll(/@source\s+"([^"]+)"/g)].map((found) => found[1]);

	const { files } = JSON.parse(await readFile(join(folder, "package.json"), "utf8")) as {
		readonly files: ReadonlyArray<string>;
	};

	expect(sources).toContain("./src");
	expect(sources).toContain("./dist/src");

	for (const source of sources.filter((each) => each !== "./src")) {
		expect(files).toContain(source?.replace(/^\.\//, "").split("/")[0]);
	}
});
