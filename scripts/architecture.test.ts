import { readdir, readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { init, parse } from "es-module-lexer";
import { describe, expect, it } from "vitest";

/**
 * The inbox and the app are built on the client, and on nothing else of Loopback:
 *
 *     inbox  →  client
 *     app    →  client, inbox
 *
 * They hold no part of the server, so a deployment's server can change without them. These rules read
 * the source of the two released packages; tests may import what they test, and `packages/playground`
 * is a private app, which nothing releases.
 */

const root = resolve(import.meta.dirname, "..");

/**
 * Each released package's source folder, and the packages of ours it may import at most. The
 * contract is in the bound, as what the client is built on, but a package imports one of ours only
 * once it declares it as a peer: the release check holds a line to the peers its packages declare,
 * and to nothing else.
 */
const ALLOWED = {
	"packages/inbox/src": ["@loopbacktools/client", "@loopbacktools/contract"],
	"packages/app/src": ["@loopbacktools/client", "@loopbacktools/contract", "@loopbacktools/inbox"],
} satisfies Readonly<Record<string, ReadonlyArray<string>>>;

/**
 * What else they may import: what every deployment shares. They are the same for every deployment,
 * so they import nothing of any one: no sign-in library, nothing about accounts. A deployment brings
 * the rest through the app's ports. Kumo's dialog primitive is Kumo's own, unstyled, for a sheet that
 * rises from the foot of a phone's screen, which Kumo's centred dialog can't be; its popover primitive
 * likewise, for the snooze menu's date and time picker, on the menu's own surface with no arrow, where
 * Kumo's styled popover draws one. unified, remark-parse
 * and remark-rehype are the pipeline react-markdown draws with, run again to measure what a plan's
 * Rendered draws. micromark is the tokenizer remark-parse runs, run again with the same extensions
 * for where a plan's link destinations and character references are, and
 * micromark-util-decode-string decodes a reference as remark-parse does. stemmer is the Porter
 * stemmer FTS5's porter tokenizer stems by, so search bolds the words the server's index matched.
 */
const SHARED = new Set([
	"react",
	"react/jsx-runtime",
	"react-router",
	"react-markdown",
	"remark-gfm",
	"effect",
	"effect/reactivity",
	"@effect/atom-react",
	"@cloudflare/kumo",
	"@cloudflare/kumo/primitives/dialog",
	"@cloudflare/kumo/primitives/popover",
	"@phosphor-icons/react",
	"mermaid",
	"@viz-js/viz",
	"unified",
	"remark-parse",
	"remark-rehype",
	"micromark",
	"micromark-util-decode-string",
	"stemmer",
]);

const OURS = "@loopbacktools/";

/** A part's package is the first two segments of its path. */
const packageOf = (part: string) => part.split("/").slice(0, 2).join("/");

/** The package a bare specifier names: its first segment, or its first two when it is scoped. */
const nameOf = (specifier: string) =>
	specifier
		.split("/")
		.slice(0, specifier.startsWith("@") ? 2 : 1)
		.join("/");

/** The peers a package's package.json declares. */
const peersOf = async (pkg: string): Promise<ReadonlySet<string>> => {
	const { peerDependencies } = JSON.parse(
		await readFile(join(root, pkg, "package.json"), "utf8"),
	) as { peerDependencies?: Record<string, string> };

	return new Set(Object.keys(peerDependencies ?? {}));
};

const SOURCE = /\.(ts|tsx)$/;

/** Every source file under a folder, relative to the workspace. */
const filesIn = async (part: string): Promise<Array<string>> =>
	(await readdir(join(root, part), { recursive: true }))
		.filter((name) => SOURCE.test(name) && !name.endsWith(".d.ts"))
		.map((name) => join(part, name));

/**
 * An `import("…")` anywhere in a file: a dynamic import, or a type that names a module, as
 * `type T = import("…").T` does. Erasing types removes the second, and the `.tsx` reading below sees
 * neither, so they are read from the raw source.
 */
const IMPORT_CALL = /\bimport\s*\(\s*["']([^"']+)["']/g;

/**
 * The modules `source` names, read by a JavaScript lexer from it with TypeScript's own syntax erased,
 * type-only imports kept as imports: a type is a dependency too. JSX is erased with it, so the lexer
 * reads only the imports at the top of a `.tsx` file. Every `import("…")` is read from the raw source.
 */
const importsIn = async (source: string, file: string): Promise<Array<string>> => {
	await init();

	const typesAsValues = source
		.replaceAll(/\bimport\s+type\s+(?=[{*]|[\w$]+\s+from\b)/g, "import ")
		.replaceAll(/\bexport\s+type\s+(?=[{*])/g, "export ");

	// Assumes formatted code: imports at column 0, ending in semicolons, as oxfmt writes them.
	const statements = file.endsWith(".tsx")
		? (
				typesAsValues.match(
					/^(?:import|export)\b[^;]*?\bfrom\s+["'][^"']+["'];?|^import\s+["'][^"']+["'];?/gm,
				) ?? []
			).join("\n")
		: typesAsValues;

	const lexed = parse(stripTypeScriptTypes(statements, { mode: "strip" }))[0].flatMap((entry) =>
		entry.specifier !== null && entry.specifier !== undefined ? [entry.specifier] : [],
	);

	const called = [...source.matchAll(IMPORT_CALL)].map((match) => match[1] ?? "");

	return [...new Set([...lexed, ...called])];
};

/** The modules a file names, from the workspace's root. */
const importsOf = async (file: string) => importsIn(await readFile(join(root, file), "utf8"), file);

/**
 * Whether `specifier` is one of `allowed`: the module itself, or one of its subpaths.
 */
const allows = (allowed: ReadonlyArray<string>, specifier: string) =>
	allowed.some((module) => specifier === module || specifier.startsWith(`${module}/`));

/** Every import in a part that its rules refuse, as `"<file> imports <module>"`. */
const offenders = async (part: string, allowed: ReadonlyArray<string>) => {
	const peers = await peersOf(packageOf(part));
	const found: Array<string> = [];

	for (const file of await filesIn(part)) {
		for (const specifier of await importsOf(file)) {
			if (specifier.startsWith(".")) {
				const target = relative(root, resolve(root, dirname(file), specifier));

				if (!target.startsWith(`${packageOf(part)}/`)) {
					found.push(`${file} imports ${specifier}, outside ${packageOf(part)}`);
				}
			} else if (specifier.startsWith(OURS)) {
				if (!allows(allowed, specifier)) {
					found.push(`${file} imports ${specifier}`);
				} else if (!peers.has(nameOf(specifier))) {
					found.push(
						`${file} imports ${specifier}, which ${packageOf(part)} does not declare as a peer`,
					);
				}
			} else if (!SHARED.has(specifier)) {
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

	it("are read from every import of a file, types included", async () => {
		expect(await importsOf("packages/app/src/app.tsx")).toEqual(
			expect.arrayContaining(["react-router", "@loopbacktools/inbox", "./ports.ts"]),
		);

		const source = [
			'import { a } from "./a.ts";',
			'type Ports = import("@loopbacktools/server/edge").EdgePorts;',
			'export const App = () => <div onClick={() => import("@loopbacktools/server")} />;',
		].join("\n");

		expect(await importsIn(source, "app.tsx")).toEqual([
			"./a.ts",
			"@loopbacktools/server/edge",
			"@loopbacktools/server",
		]);
	});

	it.each(Object.entries(ALLOWED))(
		"let %s import only the packages of ours it is built on and declares as peers, what every deployment shares, and nothing outside its package",
		async (part, allowed) => {
			expect(await offenders(part, allowed)).toEqual([]);
		},
	);
});
