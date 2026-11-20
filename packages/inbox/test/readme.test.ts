/// <reference types="node" />
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";

const folder = join(import.meta.dirname, "..");

/** The names `src/index.ts` exports, types included. */
const exported = async (): Promise<readonly string[]> => {
	const index = await readFile(join(folder, "src/index.ts"), "utf8");
	return [...index.matchAll(/export\s*\{([^}]*)\}/g)].flatMap(([, names]) =>
		(names ?? "")
			.split(",")
			.map((name) => name.replace(/^\s*type\s+/, "").trim())
			.filter((name) => name !== ""),
	);
};

it("names in its README every name the inbox exports", async () => {
	const readme = await readFile(join(folder, "README.md"), "utf8");
	expect((await exported()).filter((name) => !new RegExp(`\\b${name}\\b`).test(readme))).toEqual(
		[],
	);
});

it("promises in its README nothing a diff no longer has", async () => {
	const readme = await readFile(join(folder, "README.md"), "utf8");
	expect(readme).not.toMatch(/highlighting|bar of the files|one column or two/);
});
