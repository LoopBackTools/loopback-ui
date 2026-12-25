import { readdir, readFile } from "node:fs/promises";
import { join, posix, resolve } from "node:path";
import type { Node } from "typescript/ast";
import {
	isIdentifier,
	isNoSubstitutionTemplateLiteral,
	isPropertyAccessExpression,
	isStringLiteral,
	isTemplateExpression,
} from "typescript/ast/is";
import { API } from "typescript/sync";
import { afterAll, describe, expect, it } from "vitest";
import { ImportReader, MODULE, within } from "../tools/architecture/imports.ts";
import type { Import } from "../tools/architecture/imports.ts";

/**
 * The inbox and the app are built on the client, and on nothing else of Loopback:
 *
 *     inbox  →  client
 *     app    →  client, inbox
 *
 * They hold no part of the server, so a deployment's server can change without them, and they reach a
 * deployment only through the client, so anything they do, the client can do. These rules read every
 * module the two released packages export and build; tests may import what they test, and
 * `packages/playground` is a private app, which nothing releases. Imports are read through the reader
 * every repository shares (tools/architecture), and a path is judged by where it leads, not how it is
 * spelled. A package of ours is imported by a subpath it publishes, never a deep path.
 */

const root = resolve(import.meta.dirname, "..");

const reader = new ImportReader(root);

/** TypeScript's parser, for what a module calls rather than what it imports. */
const api = new API({ cwd: root });

afterAll(() => {
	reader.close();
	api.close();
});

/**
 * What a subpath of a package leads to: a file, a map of conditions to what each leads to, or `null`,
 * which publishes nothing.
 */
type Entry = string | null | { readonly [condition: string]: Entry };

/**
 * A package's package.json, as far as these rules read it. In the workspace, each subpath a package
 * exports leads to one file of its source, and the conditions are its `publishConfig`'s.
 */
interface Manifest {
	readonly private?: boolean;
	/** Each subpath the package publishes, `.` for its root, and what it leads to. */
	readonly exports?: Readonly<Record<string, Entry>>;
	readonly peerDependencies?: Readonly<Record<string, string>>;
}

const packageJsonOf = (pkg: string) => readFile(join(root, pkg, "package.json"), "utf8");

const manifestOf = async (pkg: string) => {
	const manifest: Manifest = JSON.parse(await packageJsonOf(pkg));

	return manifest;
};

/** A package of ours in the workspace, whose `exports` lead each subpath to a file. */
interface Source {
	readonly exports?: Readonly<Record<string, string>>;
}

const sourceOf = async (pkg: string) => {
	const manifest: Source = JSON.parse(await packageJsonOf(pkg));

	return manifest;
};

/** Each package this line releases: every one under `packages` that isn't private. */
const RELEASED = (
	await Promise.all(
		(await readdir(join(root, "packages"), { withFileTypes: true }))
			.filter((entry) => entry.isDirectory())
			.map(async ({ name }) => {
				const pkg = `packages/${name}`;

				return (await manifestOf(pkg)).private === true ? [] : [pkg];
			}),
	)
)
	.flat()
	.toSorted();

/**
 * The parts of a released package: where each module it exports lives. A module in a folder of the
 * package makes that folder a part, and one beside its package.json is a part of its own, so an entry
 * such as the app's `vite.ts` is ruled the day it is exported.
 */
const partsOf = async (pkg: string) => [
	...new Set(
		Object.values((await sourceOf(pkg)).exports ?? {})
			.filter((target) => MODULE.test(target))
			.map((target) => `${pkg}/${posix.normalize(target).split("/")[0]}`),
	),
];

const PARTS = (await Promise.all(RELEASED.map(partsOf))).flat().toSorted();

/**
 * Each part, and the packages of ours it may import at most. The contract is in the bound, as what
 * the client is built on, but a package imports one of ours only once it declares it as a peer: the
 * release check holds a line to the peers its packages declare, and to nothing else. The app's
 * `vite.ts` runs in a deployment's build, not its page, and needs nothing of ours.
 */
const ALLOWED = {
	"packages/inbox/src": ["@loopbacktools/client", "@loopbacktools/contract"],
	"packages/app/src": ["@loopbacktools/client", "@loopbacktools/contract", "@loopbacktools/inbox"],
	"packages/app/vite.ts": [],
} satisfies Readonly<Record<string, ReadonlyArray<string>>>;

/** The packages of ours a part may import: none, for a part `ALLOWED` doesn't name. */
const allowedIn = (part: string): ReadonlyArray<string> =>
	new Map<string, ReadonlyArray<string>>(Object.entries(ALLOWED)).get(part) ?? [];

/**
 * What else they may import: what every deployment shares. They are the same for every deployment,
 * so they import nothing of any one: no sign-in library, nothing about accounts. A deployment brings
 * the rest through the app's ports. react-dom draws every page anyway: `flushSync` has a change on
 * screen before the focus moves into it, and `createPortal` keeps an ask's Snooze and Share open as
 * they go from a phone's bar to the card. Kumo's dialog primitive is Kumo's own, unstyled, for a sheet that
 * rises from the foot of a phone's screen, which Kumo's centred dialog can't be; its popover primitive
 * likewise, for the snooze menu's date and time picker, on the menu's own surface with no arrow, where
 * Kumo's styled popover draws one. unified, remark-parse and remark-rehype are the pipeline
 * react-markdown draws with, run again to measure what a plan's Rendered draws. micromark is the
 * tokenizer remark-parse runs, run again with the same extensions for where a plan's link
 * destinations and character references are, and micromark-util-decode-string decodes a reference as
 * remark-parse does. CodeMirror's state, its collab and its commands hold each diagram's working
 * source: the room's order of everyone's edits (collab) and the person's own Undo and Redo (commands'
 * history), on one `EditorState` the drawing and the source panel both read. Its view is the source
 * panel the person reads and types the source in, and its language package folds the panel's
 * `positions` to one line. React Flow draws a box-and-arrow diagram's boxes and arrows, pans and zooms
 * it, and selects what the person points at; ELK lays out a diagram whose source places none of its
 * boxes, from its bundled build, which runs in the page with no worker of its own. lowlight reads code
 * by highlight.js's grammars, for the colours the inbox lays over it.
 */
const SHARED = new Set([
	"react",
	"react/jsx-runtime",
	"react-dom",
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
	"unified",
	"remark-parse",
	"remark-rehype",
	"micromark",
	"micromark-util-decode-string",
	"@codemirror/state",
	"@codemirror/collab",
	"@codemirror/commands",
	"@codemirror/view",
	"@codemirror/language",
	"@xyflow/react",
	"elkjs/lib/elk.bundled.js",
	"lowlight",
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

/** The subpath a bare specifier names in its package, as an `exports` key: `.` for the root. */
const subpathOf = (specifier: string) => `.${specifier.slice(nameOf(specifier).length)}`;

/** The peers a package's package.json declares. */
const peersOf = async (pkg: string): Promise<ReadonlySet<string>> =>
	new Set(Object.keys((await manifestOf(pkg)).peerDependencies ?? {}));

/**
 * The subpaths a package of ours publishes, as `pkg` has it installed: the keys of its `exports`,
 * but one that leads to `null`, which publishes nothing.
 */
const publishedTo = async (pkg: string, name: string) =>
	Object.entries((await manifestOf(`${pkg}/node_modules/${name}`)).exports ?? {}).flatMap(
		([subpath, entry]) => (entry === null ? [] : [subpath]),
	);

/** How a file names a module, for a rule's finding: the module, or that only the running code names it. */
const named = ({ specifier }: Import) => specifier ?? "a module named at run time";

/**
 * Every import in a part that its rules refuse, as `"<file>:<line> imports <module>"`. A module
 * named only at run time is refused, since no rule can read which it is. A package of ours is named
 * by its root or by one of the subpaths its installed package.json exports, and by nothing deeper.
 */
const offenders = async (part: string, allowed: ReadonlyArray<string>) => {
	const pkg = packageOf(part);
	const peers = await peersOf(pkg);
	const found: Array<string> = [];

	for (const file of await reader.modulesIn(part)) {
		for (const each of await reader.importsOf(file)) {
			const { specifier, target, line } = each;

			if (target !== undefined) {
				if (!within(target, pkg)) {
					found.push(`${file}:${line} imports ${named(each)}, outside ${pkg}`);
				}
			} else if (specifier === undefined) {
				found.push(`${file}:${line} imports ${named(each)}`);
			} else if (specifier.startsWith(OURS)) {
				const name = nameOf(specifier);

				if (!allowed.includes(name)) {
					found.push(`${file}:${line} imports ${specifier}`);
				} else if (!peers.has(name)) {
					found.push(
						`${file}:${line} imports ${specifier}, which ${pkg} does not declare as a peer`,
					);
				} else if (!(await publishedTo(pkg, name)).includes(subpathOf(specifier))) {
					found.push(`${file}:${line} imports ${specifier}, a subpath ${name} does not export`);
				}
			} else if (!SHARED.has(specifier)) {
				found.push(`${file}:${line} imports ${specifier}`);
			}
		}
	}

	return found;
};

/** Each package of ours a part may import and declares as a peer, by the package the part is in. */
const PEERS = (
	await Promise.all(
		PARTS.map(async (part) => {
			const peers = await peersOf(packageOf(part));

			return allowedIn(part)
				.filter((name) => peers.has(name))
				.map((name) => [packageOf(part), name] as const);
		}),
	)
)
	.flat()
	.filter(
		([pkg, name], at, all) => all.findIndex(([other, its]) => other === pkg && its === name) === at,
	);

/** The browser's own requests and sockets, by the names a module calls them by. */
const NETWORK = new Set(["fetch", "WebSocket", "EventSource", "XMLHttpRequest", "sendBeacon"]);

/** The objects the browser's own requests hang from, as `window.fetch` and `navigator.sendBeacon`. */
const GLOBAL = new Set(["globalThis", "window", "self", "navigator"]);

/** A path on a deployment's own API, MCP server or sign-in. */
const ROUTE = /^\/(?:api|mcp|oauth)\b/;

/**
 * Whether `node` is the name of a property of something other than the page's globals, such as a
 * client's own `fetch`, rather than the browser's.
 */
const ownedElsewhere = (node: Node) => {
	const { parent } = node;

	return (
		isPropertyAccessExpression(parent) &&
		parent.name.pos === node.pos &&
		!(isIdentifier(parent.expression) && GLOBAL.has(parent.expression.text))
	);
};

/**
 * Every network call `source` makes of its own, read as the file at `file`, as
 * `"<file>:<line> names <what>"`: a reference to the browser's requests or sockets, or a string or
 * template that starts with a path of a deployment's.
 */
const callsIn = (file: string, source: string): Array<string> => {
	const leased = api.createSourceFile(file, source);

	try {
		const tree = leased.sourceFile;
		const found: Array<string> = [];

		const at = (node: Node) =>
			`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;

		const visit = (node: Node) => {
			if (isIdentifier(node) && NETWORK.has(node.text) && !ownedElsewhere(node)) {
				found.push(`${at(node)} names ${node.text}`);
			} else if (
				(isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) &&
				ROUTE.test(node.text)
			) {
				found.push(`${at(node)} names ${node.text}`);
			} else if (isTemplateExpression(node) && ROUTE.test(node.head.text)) {
				found.push(`${at(node)} names ${node.head.text}…`);
			}

			node.forEachChild(visit);
		};

		visit(tree);

		return found;
	} finally {
		leased.dispose();
	}
};

describe("the workspace's dependencies", () => {
	it.each(RELEASED)("include a part for each module %s exports", async (pkg) => {
		expect(await partsOf(pkg)).not.toEqual([]);
	});

	it("say what each part may import, for every part a released package exports from, and no other", () => {
		expect(Object.keys(ALLOWED).toSorted()).toEqual(PARTS);
	});

	// A rule over a folder that does not exist passes by matching nothing: a renamed folder would
	// disarm it without a word. So each must exist, and hold code.
	it.each(PARTS)("include %s, with code in it", async (part) => {
		expect((await reader.modulesIn(part)).length).toBeGreaterThan(0);
	});

	// A module a package builds but no part holds would ship ruled by nothing.
	it.each(RELEASED)("hold every module %s builds in a part", async (pkg) => {
		const { include = [] }: { include?: ReadonlyArray<string> } = JSON.parse(
			await readFile(join(root, pkg, "tsconfig.build.json"), "utf8"),
		);

		const built = (
			await Promise.all(include.map((each) => reader.modulesIn(posix.join(pkg, each))))
		).flat();

		expect(built.length).toBeGreaterThan(0);
		expect(built.filter((file) => !PARTS.some((part) => within(file, part)))).toEqual([]);
	});

	it("are read from a file as it is on disk", async () => {
		expect(
			(await reader.importsOf("packages/app/src/app.tsx")).map(({ specifier }) => specifier),
		).toEqual(expect.arrayContaining(["react-router", "@loopbacktools/inbox", "./ports.ts"]));
	});

	// A subpath is judged against the exports a package publishes. With none read, every subpath
	// would be refused for the wrong reason; with a pattern, a deep path would be published; and an
	// `exports` that is one target or a map of conditions has no subpaths to read as keys.
	it.each(PEERS)(
		"read from %s's install of %s the subpaths it publishes: one at least, each its root or a path under it, and none a pattern",
		async (pkg, name) => {
			const subpaths = await publishedTo(pkg, name);

			expect(subpaths).not.toEqual([]);
			expect(subpaths.filter((subpath) => !/^\.(?:\/|$)/.test(subpath))).toEqual([]);
			expect(subpaths.filter((subpath) => subpath.includes("*"))).toEqual([]);
		},
	);

	it.each(PARTS)(
		"let %s import only the subpaths published by the packages of ours it is built on and declares as peers, what every deployment shares, and nothing outside its package",
		async (part) => {
			expect(await offenders(part, allowedIn(part))).toEqual([]);
		},
	);

	it("find a network call in a module that makes one", () => {
		expect(
			callsIn(
				"packages/inbox/src/sample.ts",
				[
					"export const save = (id: string) => fetch(`/api/asks/${id}/document`, { method: 'PUT' });",
					"export const open = () => new window.WebSocket('/mcp');",
					"navigator.sendBeacon(href);",
					"export const read = (client: { fetch: () => void }) => client.fetch();",
				].join("\n"),
			),
		).toEqual([
			"packages/inbox/src/sample.ts:1 names fetch",
			"packages/inbox/src/sample.ts:1 names /api/asks/…",
			"packages/inbox/src/sample.ts:2 names WebSocket",
			"packages/inbox/src/sample.ts:2 names /mcp",
			"packages/inbox/src/sample.ts:3 names sendBeacon",
			"packages/inbox/src/sample.ts:4 names fetch",
		]);
	});

	// Anything the UI does, a deployment can do through the client: so the UI asks only the client.
	it.each(PARTS)("let %s make no network call of its own", async (part) => {
		const found: Array<string> = [];

		for (const file of await reader.modulesIn(part)) {
			found.push(...callsIn(file, await readFile(join(root, file), "utf8")));
		}

		expect(found).toEqual([]);
	});

	// A `.tsx` module imports React's JSX runtime once built, as `jsx: react-jsx` writes its elements,
	// though its source names it nowhere.
	it("let in only shared packages some part imports", async () => {
		const imported = new Set<string>();

		for (const part of PARTS) {
			for (const file of await reader.modulesIn(part)) {
				if (file.endsWith(".tsx")) {
					imported.add("react/jsx-runtime");
				}

				for (const { specifier } of await reader.importsOf(file)) {
					if (specifier !== undefined) {
						imported.add(specifier);
					}
				}
			}
		}

		expect([...SHARED].filter((each) => !imported.has(each))).toEqual([]);
	});

	// `@loopbacktools/inbox/secrets` runs in hosted's events Worker as well as in the browser, and a
	// Worker has no React and no DOM.
	it("let the inbox's secrets list import nothing, as it runs in a Worker too", async () => {
		expect(await reader.importsOf("packages/inbox/src/secrets.ts")).toEqual([]);
	});
});
