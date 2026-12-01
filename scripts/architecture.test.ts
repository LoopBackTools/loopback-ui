import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ImportReader, within } from "../tools/architecture/imports.ts";
import type { Import } from "../tools/architecture/imports.ts";

/**
 * The inbox and the app are built on the client, and on nothing else of Loopback:
 *
 *     inbox  →  client
 *     app    →  client, inbox
 *
 * They hold no part of the server, so a deployment's server can change without them. These rules read
 * the source of the two released packages; tests may import what they test, and `packages/playground`
 * is a private app, which nothing releases. Imports are read through the reader every repository
 * shares (tools/architecture), and a path is judged by where it leads, not how it is spelled.
 */

const root = resolve(import.meta.dirname, "..");

const reader = new ImportReader(root);

afterAll(() => {
	reader.close();
});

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
 * CodeMirror's state, its collab and its commands hold each diagram's working source: the room's
 * order of everyone's edits (collab) and the person's own Undo and Redo (commands' history), on one
 * `EditorState` the drawing and the source panel both read. Its view is the source panel the person
 * reads and types the source in, and its language package folds the panel's `positions` to one line.
 * React Flow draws a box-and-arrow diagram's boxes and arrows, pans and zooms it, and selects what
 * the person points at; ELK lays out a diagram whose source places none of its boxes, from its
 * bundled build, which runs in the page with no worker of its own. lowlight reads code by
 * highlight.js's grammars, for the colours the inbox lays over it.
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
	"unified",
	"remark-parse",
	"remark-rehype",
	"micromark",
	"micromark-util-decode-string",
	"stemmer",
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

/** The peers a package's package.json declares. */
const peersOf = async (pkg: string): Promise<ReadonlySet<string>> => {
	const { peerDependencies }: { peerDependencies?: Record<string, string> } = JSON.parse(
		await readFile(join(root, pkg, "package.json"), "utf8"),
	);

	return new Set(Object.keys(peerDependencies ?? {}));
};

/**
 * Whether `specifier` is one of `allowed`: the module itself, or one of its subpaths.
 */
const allows = (allowed: ReadonlyArray<string>, specifier: string) =>
	allowed.some((module) => specifier === module || specifier.startsWith(`${module}/`));

/** How a file names a module, for a rule's finding: the module, or that only the running code names it. */
const named = ({ specifier }: Import) => specifier ?? "a module named at run time";

/**
 * Every import in a part that its rules refuse, as `"<file>:<line> imports <module>"`. A module
 * named only at run time is refused, since no rule can read which it is.
 */
const offenders = async (part: string, allowed: ReadonlyArray<string>) => {
	const peers = await peersOf(packageOf(part));
	const found: Array<string> = [];

	for (const file of await reader.modulesIn(part)) {
		for (const each of await reader.importsOf(file)) {
			const { specifier, target, line } = each;

			if (target !== undefined) {
				if (!within(target, packageOf(part))) {
					found.push(`${file}:${line} imports ${named(each)}, outside ${packageOf(part)}`);
				}
			} else if (specifier === undefined) {
				found.push(`${file}:${line} imports ${named(each)}`);
			} else if (specifier.startsWith(OURS)) {
				if (!allows(allowed, specifier)) {
					found.push(`${file}:${line} imports ${specifier}`);
				} else if (!peers.has(nameOf(specifier))) {
					found.push(
						`${file}:${line} imports ${specifier}, which ${packageOf(part)} does not declare as a peer`,
					);
				}
			} else if (!SHARED.has(specifier)) {
				found.push(`${file}:${line} imports ${specifier}`);
			}
		}
	}

	return found;
};

describe("the workspace's dependencies", () => {
	// A rule over a folder that does not exist passes by matching nothing: a renamed folder would
	// disarm it without a word. So each must exist, and hold code.
	it.each(Object.keys(ALLOWED))("include %s, with code in it", async (part) => {
		expect((await reader.modulesIn(part)).length).toBeGreaterThan(0);
	});

	it("are read from a file as it is on disk", async () => {
		expect(
			(await reader.importsOf("packages/app/src/app.tsx")).map(({ specifier }) => specifier),
		).toEqual(expect.arrayContaining(["react-router", "@loopbacktools/inbox", "./ports.ts"]));
	});

	it.each(Object.entries(ALLOWED))(
		"let %s import only the packages of ours it is built on and declares as peers, what every deployment shares, and nothing outside its package",
		async (part, allowed) => {
			expect(await offenders(part, allowed)).toEqual([]);
		},
	);

	// `@loopbacktools/inbox/secrets` runs in hosted's events Worker as well as in the browser, and a
	// Worker has no React and no DOM.
	it("let the inbox's secrets list import nothing, as it runs in a Worker too", async () => {
		expect(await reader.importsOf("packages/inbox/src/secrets.ts")).toEqual([]);
	});
});
