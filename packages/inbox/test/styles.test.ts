/// <reference types="node" />
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

const folder = join(import.meta.dirname, "..");
const packages = join(folder, "..");

/**
 * Tailwind generates a class only where it is told to look for it. An app that installs this package
 * ignores node_modules, so the stylesheet must point Tailwind at the code the package ships, as well
 * as at the source this repository builds from.
 */
it("points Tailwind at the code the package ships and at the source it is built from", async () => {
	const css = await readFile(join(folder, "styles.css"), "utf8");
	const sources = [...css.matchAll(/@source\s+"([^"]+)"/g)].map((found) => found[1]);

	const { files }: { readonly files: ReadonlyArray<string> } = JSON.parse(
		await readFile(join(folder, "package.json"), "utf8"),
	);

	expect(sources).toContain("./src");
	expect(sources).toContain("./dist/src");

	for (const source of sources.filter((each) => each !== "./src")) {
		expect(files).toContain(source?.replace(/^\.\//, "").split("/")[0]);
	}
});

/** Every file the inbox and the app draw with: their source, and both stylesheets. */
const drawnWith = async (): Promise<ReadonlyArray<string>> => {
	const sources = await Promise.all(
		["inbox/src", "app/src"].map(async (dir) =>
			(await readdir(join(packages, dir), { recursive: true }))
				.filter((name) => /\.tsx?$/.test(name))
				.map((name) => join(packages, dir, name)),
		),
	);

	return [...sources.flat(), join(packages, "inbox/styles.css"), join(packages, "app/styles.css")];
};

/** A file's text with its comments blanked out, line for line, so line numbers still hold. */
const withoutComments = (text: string): string =>
	text
		.replaceAll(/\/\*[\s\S]*?\*\//g, (comment) => comment.replaceAll(/[^\n]/g, " "))
		.replaceAll(/(^|\s)\/\/.*$/gm, "$1");

/** Each line, as "file:line: text", where `pattern` matches. */
const offenders = async (
	pattern: RegExp,
	{ stripComments = false }: { readonly stripComments?: boolean } = {},
): Promise<ReadonlyArray<string>> => {
	const found: Array<string> = [];

	for (const file of await drawnWith()) {
		const text = await readFile(file, "utf8");
		const lines = (stripComments ? withoutComments(text) : text).split("\n");

		for (const [index, line] of lines.entries()) {
			if (pattern.test(line)) {
				found.push(`${relative(packages, file)}:${index + 1}: ${line.trim()}`);
			}
		}
	}

	return found;
};

/** Each size of text set under 14px, as "file:line: text". */
const sizesUnder14 = async (): Promise<ReadonlyArray<string>> => {
	const sizes = [
		/text-\[(\d+(?:\.\d+)?)px\]/g,
		/font-size:\s*(\d+(?:\.\d+)?)px/g,
		/--text-[\w-]+:\s*(\d+(?:\.\d+)?)px/g,
	];

	const found: Array<string> = [];

	for (const file of await drawnWith()) {
		const lines = (await readFile(file, "utf8")).split("\n");

		for (const [index, line] of lines.entries()) {
			const small = sizes.some((size) =>
				[...line.matchAll(size)].some((match) => Number(match[1]) < 14),
			);

			if (small) {
				found.push(`${relative(packages, file)}:${index + 1}: ${line.trim()}`);
			}
		}
	}

	return found;
};

it("uses no monospace anywhere", async () =>
	expect(await offenders(/font-mono|monospace|ui-monospace|Menlo|SFMono/)).toEqual([]));

it("sets no text under 14px", async () => expect(await sizesUnder14()).toEqual([]));

// A size relative to its text's comes out under 14px in a 15px table cell or a 14px head, unless
// 14px is its floor.
it("sets no text smaller than what holds it without 14px as its floor", async () =>
	expect(
		await offenders(/font-size:(?!\s*max\(14px,)[^;]*(?<![\d.])0?\.\d+r?em/, {
			stripComments: true,
		}),
	).toEqual([]));

it("writes no dashes, curly quotes or ellipsis characters in copy", async () =>
	expect(await offenders(/[–—‘’“”…]/u, { stripComments: true })).toEqual([]));

// Orange means only that an agent is waiting: the waiting dot, and a row's "Agent waiting" or
// "Blocking" and its dot on the rail. Nothing else draws in it, a count or a handle included.
it("draws in the waiting orange only what says an agent is waiting", async () =>
	expect(
		(await offenders(/--loopback-waiting/, { stripComments: true })).filter(
			(line) => !/^(inbox\/src\/waiting\.tsx|inbox\/src\/list\.tsx|app\/styles\.css):/.test(line),
		),
	).toEqual([]));

/** The declarations of each rule in the inbox's stylesheet with exactly `selector`, comments out. */
const rulesFor = async (selector: string): Promise<ReadonlyArray<string>> => {
	const css = withoutComments(await readFile(join(folder, "styles.css"), "utf8"));

	return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) =>
		selectors?.split(",").some((each) => each.trim() === selector) ? [body ?? ""] : [],
	);
};

// jsdom lays nothing out, so this holds a plan's list number to the rules that keep it off its
// item's words; a headless Chrome measured "2026." and "123456789." against them (the follow-up's
// report). A number wider than its column grows leftwards, on one line, from 16px (12px on a phone)
// before the words.
it("sets a plan's list number off its item's words however wide it is, growing leftwards on one line", async () => {
	const rules = await rulesFor(".loopback-markdown.loopback-plan ol > li::before");
	expect(rules.length).toBeGreaterThan(0);
	const all = rules.join(";");
	expect(all).not.toMatch(/(^|[;\s])(left|width)\s*:/);
	expect(all).toMatch(/white-space:\s*nowrap/);
	expect(rules.map((rule) => /right:\s*([^;]+);/.exec(rule)?.[1]?.trim())).toEqual([
		"calc(100% + 12px)",
		"calc(100% + 16px)",
	]);
});

// jsdom paints no selection, so this holds what a selection is painted with to its rule, and to every
// part of the page: the list, the sheets and the menus, drawn outside an ask, too. A faint tint of
// the page's text colour behind them, never the system's fill, which can be as light as the words in the dark
// theme, and no colour of its own over theirs.
it("tints what is selected anywhere faintly, the words keeping their own colour", async () => {
	expect(await rulesFor(".loopback-ask ::selection")).toEqual([]);
	const rules = await rulesFor("::selection");
	expect(rules).toHaveLength(1);
	expect(rules[0]).toMatch(
		/background-color:\s*color-mix\(in srgb, var\(--text-color-kumo-default\) 1\d%, transparent\)/,
	);
	expect(rules[0]).not.toMatch(/(^|[;\s])color\s*:/);
});

// jsdom matches no media, so this holds the short window's variant to its rule; a headless Chrome
// zoomed to 200% and 300% on a 1280 by 900 window drew the reply and the list against it (the UX-9
// report). A touchscreen's keyboard shortens the window as the person types, so it is never short.
it("calls a window short only with a mouse or trackpad, at 520px tall or less", async () => {
	const css = withoutComments(await readFile(join(folder, "styles.css"), "utf8"));
	expect(
		[...css.matchAll(/@custom-variant\s+short\s+\(([^;]*)\);/g)].map((found) => found[1]),
	).toEqual(["@media (pointer: fine) and (max-height: 520px)"]);
});

// jsdom lays nothing out, so this holds a table cell's wrapping to its rule; a headless Chrome
// measured a plan's table of phases against it, beside the comments and on a phone: no word of a
// cell broken across lines, and the table scrolling in its box where it is wider. Wrapping
// `anywhere`, which the rest of markdown does, counts a break between any two letters in a cell's
// narrowest width, so a table squeezes its short columns to a letter a line.
it("keeps each word of a table's cells whole as the table is laid out", async () => {
	for (const cell of [".loopback-markdown th", ".loopback-markdown td"]) {
		const wraps = (await rulesFor(cell)).flatMap((rule) =>
			[...rule.matchAll(/overflow-wrap:\s*([^;]+);/g)].map((found) => found[1]?.trim()),
		);

		expect(wraps).toEqual(["break-word"]);
	}

	expect((await rulesFor(".loopback-markdown .loopback-table")).join(";")).toMatch(
		/overflow-x:\s*auto/,
	);
});
