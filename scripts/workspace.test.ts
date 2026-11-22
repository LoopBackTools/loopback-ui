import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
const workspace = readFileSync(resolve(root, "pnpm-workspace.yaml"), "utf8");
const lockfile = readFileSync(resolve(root, "pnpm-lock.yaml"), "utf8");

/** A release must be two weeks old, in minutes, before a resolution may pick it. */
const TWO_WEEKS = 20_160;

/** `minimumReleaseAgeExclude`'s lines: each entry's spec, then what follows it on its line. */
const excludes = (text: string): ReadonlyArray<{ spec: string; comment: string }> => {
	const lines = text.split("\n");
	const from = lines.indexOf("minimumReleaseAgeExclude:");

	if (from === -1) {
		return [];
	}

	const items: Array<{ spec: string; comment: string }> = [];

	for (const line of lines.slice(from + 1)) {
		if (!line.startsWith("  -")) {
			break;
		}

		const match = /^ {2}- (?:"([^"]+)"|'([^']+)'|([^\s"'#]+))(.*)$/.exec(line);
		const spec = match?.[1] ?? match?.[2] ?? match?.[3];

		if (match === null || spec === undefined) {
			throw new Error(`minimumReleaseAgeExclude has an entry this test can't read: ${line}`);
		}

		items.push({ spec, comment: match[4] ?? "" });
	}

	return items;
};

/** Every package at a version the lockfile holds, as `name@version`. */
const locked = (text: string): ReadonlySet<string> => {
	const section = text.slice(text.indexOf("\npackages:\n"), text.indexOf("\nsnapshots:\n"));

	return new Set(
		Array.from(
			section.matchAll(/^ {2}'?((?:@[^/@']+\/)?[^@'\s]+@[^':\s]+)'?:/gm),
			(m) => m[1] ?? "",
		),
	);
};

describe("the two-week dependency-age rule", () => {
	it("is set: a release must be two weeks old before a resolution picks it", () => {
		const set = /^minimumReleaseAge: (\d+)$/m.exec(workspace);

		expect(set?.[1]).toBe(String(TWO_WEEKS));
	});

	it("excludes only exact versions the lockfile holds", () => {
		const held = locked(lockfile);

		expect(held.size).toBeGreaterThan(0);

		for (const { spec } of excludes(workspace)) {
			expect(spec, `${spec} names no locked version`).toSatisfy((each: string) => held.has(each));
		}
	});

	it("gives each exclude the day it was published and the day it is two weeks old", () => {
		for (const { spec, comment } of excludes(workspace)) {
			const dates = /published (\d{4}-\d\d-\d\d), two weeks old on (\d{4}-\d\d-\d\d)/.exec(comment);
			const days = (Date.parse(dates?.[2] ?? "") - Date.parse(dates?.[1] ?? "")) / 86_400_000;

			expect(days, `${spec} has no dates, or dates that aren't two weeks apart`).toBe(14);
		}
	});

	it("has a reason above the excludes", () => {
		const header = workspace.slice(0, workspace.indexOf("minimumReleaseAgeExclude:"));

		expect(header).toMatch(/inside that window/);
	});
});
