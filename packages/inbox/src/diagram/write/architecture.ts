import type { Arrow, Box, Group } from "../model.ts";
import { encoded, quoted, replaced, spanOf } from "./graph.ts";
import type { ArrowIn, Declared, GraphWriter, Span } from "./graph.ts";

/**
 * The architecture writer: a service as `service id(icon)[Title] in group`, a junction as
 * `junction id in group`, an edge as `from:R --> L:to` with its title in `-[…]-`, a group as
 * `group id[Title] in parent`. Each is a line: a group is no block, and what is in one says so. An
 * edit to a statement the source has replaces its title only, so a group's icon stays as written.
 */

/** A title in brackets: plain, or in quotes, which may hold a `]`. */
const TITLE = String.raw`(\[(?:"[^"]*"|[^\]]*)\])`;
const IN = String.raw`(\s+in\s+[\w-]+)?`;

const SERVICE = new RegExp(String.raw`^service\s+([\w-]+)(\([^)]*\))?${TITLE}?${IN}\s*$`, "d");
const GROUP = new RegExp(String.raw`^group\s+([\w-]+)(\([^)]*\))?${TITLE}?${IN}\s*$`, "d");

/** `from{group}:R <-[title]-> L:to{group}`. */
const EDGE = new RegExp(
	String.raw`^([\w-]+)(\{group\})?\s*:\s*([LRTB])\s*(<?)-${TITLE}?-(>?)\s*([LRTB])\s*:\s*([\w-]+)(\{group\})?\s*$`,
	"d",
);

/** A title Mermaid reads unquoted as it is. */
const PLAIN = /^[\p{L}\p{N}](?:[\p{L}\p{N} _.-]*[\p{L}\p{N}_.])?$/u;

const titled = (title: string): string => `[${PLAIN.test(title) ? title : quoted(title)}]`;

/** A title in brackets: what it reads as, and the span an edit puts a new one in. */
interface Title {
	readonly read: string;
	readonly span: Span;
}

const titleAt = (text: string, bracket: Span): Title => {
	const inside = text.slice(bracket.from + 1, bracket.to - 1);
	const unquoted = /^"(.*)"$/s.exec(inside.trim())?.[1];

	return {
		read: encoded(unquoted ?? inside).trim(),
		span: { from: bracket.from, to: bracket.to },
	};
};

/** A title put in place of the one in brackets, or added at `at` where there is none. */
const retitled = (text: string, bracket: Span | undefined, at: number, title: string): string => {
	if (bracket === undefined) {
		return title === "" ? text : replaced(text, { from: at, to: at }, titled(title));
	}

	const given = titleAt(text, bracket);

	return given.read === title
		? text
		: replaced(text, given.span, title === "" ? "" : titled(title));
};

const inGroup = (group: string | undefined): string => (group === undefined ? "" : ` in ${group}`);

const writeBox = (box: Box): string =>
	box.shape === "junction"
		? `junction ${box.id}${inGroup(box.group)}`
		: `service ${box.id}${box.icon === undefined ? "" : `(${box.icon})`}${
				box.name === "" ? "" : titled(box.name)
			}${inGroup(box.group)}`;

const writeArrow = (arrow: Arrow): string => {
	if (arrow.sides === undefined) {
		throw new Error(`An architecture edge from ${arrow.from} to ${arrow.to} needs its sides.`);
	}

	const fromGroup = arrow.kind.startsWith("{group}") ? "{group}" : "";
	const toGroup = arrow.kind.endsWith("{group}") ? "{group}" : "";
	const line = arrow.kind.replaceAll("{group}", "");
	const title = arrow.label === undefined ? "" : titled(arrow.label);

	return `${arrow.from}${fromGroup}:${arrow.sides.from} ${line.startsWith("<") ? "<" : ""}-${title}-${
		line.endsWith(">") ? ">" : ""
	} ${arrow.sides.to}:${arrow.to}${toGroup}`;
};

/**
 * One statement for what it declares: a service or a junction, in its group; an edge with the sides
 * it joins, its heads and its title; a group as one line, in its parent. Its `inside` is not
 * printed: a box in a group says so itself, with `in`.
 */
export const writeStatement = (declared: Declared): string => {
	switch (declared.kind) {
		case "box":
			return writeBox(declared.box);
		case "arrow":
			return writeArrow(declared.arrow);
		case "group": {
			const { group } = declared;

			return `group ${group.id}${group.name === "" ? "" : titled(group.name)}${inGroup(group.parent)}`;
		}
	}
};

/** A box in a group says so on its own line, with `in`, so a group's statement names none. */
export const mention = (): undefined => undefined;

export const labels = (text: string, id: string): boolean => {
	const found = SERVICE.exec(text);

	return found !== null && found[1] === id && found[3] !== undefined;
};

/** Mermaid refuses a service declared twice. */
export const labelledBy = "first";

export const relabelBox = (text: string, box: Box): string | undefined => {
	const found = SERVICE.exec(text);

	if (found === null || found[1] !== box.id) {
		return undefined;
	}

	const end = spanOf(found, 2) ?? spanOf(found, 1);

	return end === undefined ? undefined : retitled(text, spanOf(found, 3), end.to, box.name);
};

export const relabelArrow = (
	text: string,
	arrow: ArrowIn,
	label: string | undefined,
): string | undefined => {
	const found = EDGE.exec(text);
	const first = found === null ? undefined : spanOf(found, 4);

	if (
		found === null ||
		first === undefined ||
		found[1] !== arrow.from ||
		found[8] !== arrow.to ||
		(arrow.index ?? 0) !== 0
	) {
		return undefined;
	}

	// The title goes between the edge's two dashes, after its `<` where it has one.
	return retitled(text, spanOf(found, 5), first.to + 1, label ?? "");
};

export const relabelGroup = (text: string, group: Group): string | undefined => {
	const found = GROUP.exec(text);

	if (found === null || found[1] !== group.id) {
		return undefined;
	}

	const end = spanOf(found, 2) ?? spanOf(found, 1);

	return end === undefined ? undefined : retitled(text, spanOf(found, 3), end.to, group.name);
};

/** An edge has one line; its heads and sides are not its stroke. */
export const restroke = (text: string, arrow: ArrowIn, to: Arrow): string | undefined => {
	const found = EDGE.exec(text);

	if (found === null || found[1] !== arrow.from || found[8] !== arrow.to) {
		return undefined;
	}

	const kind = `${found[2] ?? ""}${found[4] ?? ""}--${found[6] ?? ""}${found[9] ?? ""}`;

	return kind === to.kind && to.stroke === "normal" ? text : undefined;
};

/** The architecture writer, as one object. */
export const architectureWriter: GraphWriter = {
	writeStatement,
	mention,
	labels,
	labelledBy,
	relabelBox,
	relabelArrow,
	relabelGroup,
	restroke,
};
