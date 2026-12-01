/// <reference types="node" />
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";

const packages = join(import.meta.dirname, "..", "..");

/** A stylesheet's text with its comments taken out. */
const withoutComments = (css: string): string => css.replaceAll(/\/\*[\s\S]*?\*\//g, "");

/** The custom properties the app's stylesheet sets for the dark theme, by name. */
const darkColours = async (): Promise<ReadonlyMap<string, string>> => {
	const css = withoutComments(await readFile(join(packages, "app/styles.css"), "utf8"));
	const block = /:root\[data-mode="dark"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";

	return new Map(
		[...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [
			name ?? "",
			value?.trim() ?? "",
		]),
	);
};

/**
 * Each colour code's tokens are drawn in, by the name of the page's highlight that lays it, and the
 * custom property it takes its colour from: the palette board's seven, a lighter grey a comment takes
 * on a line a comment is on (`comment-noted`), and a diff's added and removed lines in its signs'
 * green and red.
 */
const TOKEN_COLOURS = new Map([
	["keyword", "--loopback-code-keyword"],
	["type", "--loopback-code-type"],
	["string", "--loopback-code-string"],
	["function", "--loopback-code-function"],
	["number", "--loopback-code-number"],
	["comment", "--loopback-code-comment"],
	["comment-noted", "--loopback-code-comment-noted"],
	["variable", "--loopback-code-variable"],
	["added", "--loopback-diff-added-sign"],
	["removed", "--loopback-diff-removed-sign"],
]);

/** A colour written `#rrggbb` or `#rrggbbaa`, as its channels from 0 to 255 and its alpha from 0 to 1. */
const channels = (hex: string): readonly [ReadonlyArray<number>, number] => {
	const digits = /^#([\da-f]{6})([\da-f]{2})?$/i.exec(hex);

	if (digits === null) {
		throw new Error(`${hex} isn't a colour written #rrggbb or #rrggbbaa.`);
	}

	const [, rgb = "", alpha] = digits;
	const values = [0, 2, 4].map((at) => Number.parseInt(rgb.slice(at, at + 2), 16));

	return [values, alpha === undefined ? 1 : Number.parseInt(alpha, 16) / 255];
};

/** `top` laid over the opaque `under`, as the page blends them: the opaque colour that shows. */
const over = (top: string, under: string): string => {
	const [colour, alpha] = channels(top);
	const [ground] = channels(under);

	return `#${colour
		.map((value, at) => Math.round(value * alpha + (ground[at] ?? 0) * (1 - alpha)))
		.map((value) => value.toString(16).padStart(2, "0"))
		.join("")}`;
};

/** A channel from 0 to 255 as light, as WCAG 2 linearises it. */
const linear = (value: number): number => {
	const unit = value / 255;

	return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
};

/** A colour's relative luminance, as WCAG 2 defines it. */
const luminance = (hex: string): number => {
	const [[red = 0, green = 0, blue = 0]] = channels(hex);

	return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
};

/** The contrast ratio between two opaque colours, as WCAG 2 defines it. */
const contrast = (one: string, other: string): number => {
	const [lighter, darker] = [luminance(one), luminance(other)].sort((a, b) => b - a);

	return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
};

it("sets a dark colour for every colour code is drawn in, which the inbox lays only in the dark theme", async () => {
	const dark = await darkColours();
	const inbox = withoutComments(await readFile(join(packages, "inbox/styles.css"), "utf8"));
	const rules = [...inbox.matchAll(/([^{}]*::highlight\(([\w-]+)\)[^{}]*)\{([^}]*)\}/g)];

	for (const [colour, property] of TOKEN_COLOURS) {
		expect(dark.get(property), property).toMatch(/^#[\da-f]{6}$/i);

		const laid = rules.filter(([, , name]) => name === `loopback-code-${colour}`);
		expect(laid, colour).toHaveLength(1);
		expect(laid[0]?.[1]?.trim()).toBe(
			`:root[data-mode="dark"] ::highlight(loopback-code-${colour})`,
		);
		expect(laid[0]?.[3]).toMatch(
			new RegExp(`color:\\s*var\\(${property},\\s*#[\\da-f]{6}\\)`, "i"),
		);
	}

	expect(rules).toHaveLength(TOKEN_COLOURS.size);
});

// The grounds code is drawn on in the dark theme, each as it shows: a code box (`--loopback-lines`)
// on an ask's card over the canvas, on a phone's page, and in a closed ask's note; a diff's box and
// its added and removed lines, and an edit's in a code box; and a command on the figure's ground.
it("sets every colour of code at AA, 4.5:1 or more, on every ground code is drawn on in the dark theme", async () => {
	const dark = await darkColours();

	const named = (property: string): string => {
		const value = dark.get(property);

		if (value === undefined) {
			throw new Error(`${property} isn't set for the dark theme.`);
		}

		return value;
	};

	const card = over(named("--loopback-card"), named("--loopback-ground"));
	const box = over(named("--loopback-lines"), card);

	const phoneBox = over(named("--loopback-lines"), named("--color-kumo-canvas"));

	const grounds = new Map([
		["the card", card],
		["a code box on the card", box],
		["a code box on a phone's page", phoneBox],
		[
			"a code box in a closed ask's note",
			over(named("--loopback-lines"), over(named("--loopback-note"), card)),
		],
		["a diff", named("--loopback-diff")],
		["a diff's added line", over(named("--loopback-diff-added"), named("--loopback-diff"))],
		["a diff's removed line", over(named("--loopback-diff-removed"), named("--loopback-diff"))],
		["an edit's added line", over(named("--loopback-diff-added"), box)],
		["an edit's removed line", over(named("--loopback-diff-removed"), box)],
		["a command", named("--loopback-figure")],
	]);

	// A line a comment is on, marked in its faint tint, keeps its colours, but for a comment's, which
	// takes the noted grey: in a code box on the card and on a phone's page, and in a diff.
	const noted = new Map([
		["a noted line in a code box on the card", over(named("--loopback-line-marked"), box)],
		[
			"a noted line in a code box on a phone's page",
			over(named("--loopback-line-marked"), phoneBox),
		],
		["a noted line in a diff", over(named("--loopback-line-marked"), named("--loopback-diff"))],
	]);

	/** Each colour drawn on `on`, all but `other`, that is under 4.5:1 there, and by how much. */
	const shortOn = (on: ReadonlyMap<string, string>, other: string) =>
		[...TOKEN_COLOURS]
			.filter(([colour]) => colour !== other)
			.flatMap(([colour, property]) =>
				[...on].flatMap(([ground, under]) => {
					const ratio = contrast(named(property), under);

					return ratio >= 4.5 ? [] : [`${colour} on ${ground}: ${ratio.toFixed(2)}:1`];
				}),
			);

	expect([...shortOn(grounds, "comment-noted"), ...shortOn(noted, "comment")]).toEqual([]);
});
