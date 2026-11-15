import { readdir, readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { init, parse } from "es-module-lexer";
import { describe, expect, it } from "vitest";

/**
 * The inbox and the app are built on the client and the contract, and on nothing else of Loopback:
 *
 *     inbox  →  client, contract
 *     app    →  client, contract, inbox
 *
 * They hold no part of the server, so a deployment's server can change without them. These rules read
 * each package's source; tests may import what they test.
 */

const root = resolve(import.meta.dirname, "..");

/** Each package's source folder, and the workspace modules it may import. */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
	"packages/inbox/src": ["@loopbacktools/client", "@loopbacktools/contract"],
	"packages/app/src": ["@loopbacktools/client", "@loopbacktools/contract", "@loopbacktools/inbox"],
};

/** A part's package is the first two segments of its path. */
const packageOf = (part: string) => part.split("/").slice(0, 2).join("/");

const SOURCE = /\.(ts|tsx)$/;

/** Every source file under a folder, relative to the workspace. */
const filesIn = async (part: string): Promise<string[]> =>
	(await readdir(join(root, part), { recursive: true }))
		.filter((name) => SOURCE.test(name) && !name.endsWith(".d.ts"))
		.map((name) => join(part, name));

/**
 * The modules a file names, read by a JavaScript lexer from the file with TypeScript's own syntax
 * erased, type-only imports kept as imports: a type is a dependency too. JSX is erased with it, so
 * the lexer reads only the imports at the top of a `.tsx` file.
 */
const importsOf = async (file: string): Promise<string[]> => {
	await init();
	const source = await readFile(join(root, file), "utf8");
	const typesAsValues = source
		.replace(/\bimport\s+type\s+(?=[{*]|[\w$]+\s+from\b)/g, "import ")
		.replace(/\bexport\s+type\s+(?=[{*])/g, "export ");
	// Assumes formatted code: imports at column 0, ending in semicolons, as oxfmt writes them.
	const imports = file.endsWith(".tsx")
		? (
				typesAsValues.match(
					/^(?:import|export)\b[^;]*?\bfrom\s+["'][^"']+["'];?|^import\s+["'][^"']+["'];?/gm,
				) ?? []
			).join("\n")
		: typesAsValues;
	return parse(stripTypeScriptTypes(imports, { mode: "strip" }))[0].flatMap((entry) =>
		typeof entry.specifier === "string" ? [entry.specifier] : [],
	);
};

/**
 * Whether `specifier` is one of `allowed`: the module itself, or one of its subpaths.
 */
const allows = (allowed: readonly string[], specifier: string) =>
	allowed.some((module) => specifier === module || specifier.startsWith(`${module}/`));

/** Every import in a part that its rule refuses, as `"<file> imports <module>"`. */
const offenders = async (part: string, allowed: readonly string[]) => {
	const found: string[] = [];
	for (const file of await filesIn(part)) {
		for (const specifier of await importsOf(file)) {
			if (specifier.startsWith(".")) {
				const target = relative(root, resolve(root, dirname(file), specifier));
				if (!target.startsWith(`${packageOf(part)}/`)) {
					found.push(`${file} imports ${specifier}, outside ${packageOf(part)}`);
				}
			} else if (specifier.startsWith("@loopbacktools/") && !allows(allowed, specifier)) {
				found.push(`${file} imports ${specifier}`);
			}
		}
	}
	return found;
};

describe("the workspace's dependencies", () => {
	// A rule over a folder that does not exist passes by matching nothing: a renamed folder would
	// disarm it without a word. So each must exist, and hold code.
	it.each(Object.keys(ALLOWED))("include %s, with code in it", async (part) => {
		expect((await filesIn(part)).length).toBeGreaterThan(0);
	});

	it.each(Object.entries(ALLOWED))(
		"let %s import only the workspace modules it is built on, and stay inside its package",
		async (part, allowed) => {
			expect(await offenders(part, allowed)).toEqual([]);
		},
	);
});
