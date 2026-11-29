import type { Arrow, Box, Group } from "../model.ts";
import { decodedSource } from "../read/db.ts";
import { applied, writableId } from "./graph.ts";
import type { Declared, GraphWriter, Pieces } from "./graph.ts";
import { quotedLabel, spanOf, splice, Unwritable } from "./text.ts";
import type { Span } from "./text.ts";

/**
 * The architecture writer: a service as `service id(icon)[Title] in group`, a junction as
 * `junction id in group`, an edge as `from:R --> L:to` with its title in `-[…]-`, a group as
 * `group id[Title] in parent`. Each is a line: a group is no block, and what is in one says so. An
 * edit to a statement the source has replaces its title, an icon, a group or a side only, so a
 * group's icon stays as written.
 */

const TYPE = "architecture";

/** A title in brackets: plain, or in quotes, which may hold a `]`. */
const TITLE = String.raw`\[(?:"[^"]*"|[^\]]*)\]`;

const SERVICE = new RegExp(
	String.raw`^\s*service\s+(?<id>[\w-]+)(?<icon>\([^)]*\))?(?<title>${TITLE})?(?<in>\s+in\s+(?<group>[\w-]+))?\s*$`,
	"d",
);

const JUNCTION = /^\s*junction\s+(?<id>[\w-]+)(?<in>\s+in\s+(?<group>[\w-]+))?\s*$/d;

const GROUP = new RegExp(
	String.raw`^\s*group\s+(?<id>[\w-]+)(?<icon>\([^)]*\))?(?<title>${TITLE})?(?<in>\s+in\s+(?<group>[\w-]+))?\s*$`,
	"d",
);

/** `from{group}:R <-[title]-> L:to{group}`. */
const EDGE = new RegExp(
	String.raw`^\s*(?<from>[\w-]+)(?<fromGroup>\{group\})?\s*:\s*(?<fromSide>[LRTB])\s*(?<left><?)-(?<title>${TITLE})?-(?<right>>?)\s*(?<toSide>[LRTB])\s*:\s*(?<to>[\w-]+)(?<toGroup>\{group\})?\s*$`,
	"d",
);

/** A title Mermaid reads unquoted as it is. */
const PLAIN = /^[\p{L}\p{N}](?:[\p{L}\p{N} _.-]*[\p{L}\p{N}_.])?$/u;

const titled = (title: string): string =>
	`[${PLAIN.test(title) ? title : quotedLabel(title, TYPE)}]`;

/** What a title in brackets reads as. */
const titleOf = (text: string, bracket: Span): string => {
	const inside = text.slice(bracket.from + 1, bracket.to - 1).trim();

	return decodedSource(/^"(.*)"$/s.exec(inside)?.[1] ?? inside).trim();
};

/** A title put in place of the one in brackets, or added at `at` where there is none. */
const retitled = (text: string, bracket: Span | null, at: number, title: string): string => {
	if (bracket === null) {
		return title === "" ? text : splice(text, [{ from: at, to: at, text: titled(title) }]);
	}

	return titleOf(text, bracket) === title
		? text
		: splice(text, [{ ...bracket, text: title === "" ? "" : titled(title) }]);
};

/** An `in group` put in place of the one a statement gives, added after `at`, or taken away. */
const regrouped = (
	text: string,
	found: RegExpExecArray,
	at: number,
	group: string | undefined,
): string => {
	const given = spanOf(found, "in");

	if (given === null) {
		return group === undefined
			? text
			: splice(text, [{ from: at, to: at, text: ` in ${writableId(group, TYPE)}` }]);
	}

	return found.groups?.["group"] === group
		? text
		: splice(text, [
				{ ...given, text: group === undefined ? "" : ` in ${writableId(group, TYPE)}` },
			]);
};

const inGroup = (group: string | undefined): string =>
	group === undefined ? "" : ` in ${writableId(group, TYPE)}`;

/** An icon as Mermaid reads it between `(` and `)`. */
const iconOf = (icon: string): string => {
	if (/[()\s]/.test(icon)) {
		throw new Unwritable(
			`An ${TYPE} icon can't hold a parenthesis or a space (${JSON.stringify(icon)}).`,
		);
	}

	return `(${icon})`;
};

const writeBox = (box: Box): string => {
	const id = writableId(box.id, TYPE);

	return box.shape === "junction"
		? `junction ${id}${inGroup(box.group)}`
		: `service ${id}${box.icon === undefined ? "" : iconOf(box.icon)}${
				box.name === "" ? "" : titled(box.name)
			}${inGroup(box.group)}`;
};

const writeArrow = (arrow: Arrow): string => {
	if (arrow.sides === undefined) {
		throw new Unwritable(
			`An ${TYPE} edge from ${arrow.from} to ${arrow.to} needs the sides it joins.`,
		);
	}

	const fromGroup = arrow.kind.startsWith("{group}") ? "{group}" : "";
	const toGroup = arrow.kind.endsWith("{group}") ? "{group}" : "";
	const line = arrow.kind.replaceAll("{group}", "");
	const title = arrow.label === undefined ? "" : titled(arrow.label);

	return `${writableId(arrow.from, TYPE)}${fromGroup}:${arrow.sides.from} ${line.startsWith("<") ? "<" : ""}-${title}-${
		line.endsWith(">") ? ">" : ""
	} ${arrow.sides.to}:${writableId(arrow.to, TYPE)}${toGroup}`;
};

/**
 * One statement for what it declares: a service or a junction, in its group; an edge with the sides
 * it joins, its heads and its title; a group as one line, in its parent. Its `inside` is not
 * printed: a box in a group says so itself, with `in`.
 */
export const writeStatement = (declared: Declared, indent: string): string => {
	switch (declared.kind) {
		case "box":
			return `${indent}${writeBox(declared.box)}`;
		case "arrow":
			return `${indent}${writeArrow(declared.arrow)}`;
		case "group": {
			const { group } = declared;

			return `${indent}group ${writableId(group.id, TYPE)}${group.name === "" ? "" : titled(group.name)}${inGroup(group.parent)}`;
		}
	}
};

/** A box in a group says so on its own line, with `in`, so a group's statement names none. */
export const mention = (): undefined => undefined;

export const labels = (text: string, id: string): boolean => {
	const found = SERVICE.exec(text);

	return found !== null && found.groups?.["id"] === id && found.groups["title"] !== undefined;
};

/** Mermaid refuses a service declared twice. */
export const labelledBy = "first";

/** An edge's two services, by their ids, and what is between them and after them (a `{group}`). */
export const pieces = (text: string): Pieces | undefined => {
	const found = EDGE.exec(text);
	const from = found === null ? null : spanOf(found, "from");
	const to = found === null ? null : spanOf(found, "to");

	if (found === null || from === null || to === null) {
		return undefined;
	}

	return {
		nodes: [
			{ id: found.groups?.["from"] ?? "", span: from },
			{ id: found.groups?.["to"] ?? "", span: to },
		],
		arrows: [
			{
				from: 0,
				to: 1,
				link: { from: from.to, to: to.from },
				tail: { from: to.to, to: text.length },
			},
		],
	};
};

/** An edge's end alone declares nothing: a service has a statement of its own, which this is. */
export const alone = (node: string): ReadonlyArray<string> => [node];

/** A service as an edge's end. */
export const end = (id: string): string => writableId(id, TYPE);

/** An architecture diagram has no line that names a service without declaring it. */
export const names = (): undefined => undefined;

/** Nor one that lists services. */
export const listed = (): undefined => undefined;

/** Nor one that styles a service. */
export const styledFor = (): undefined => undefined;

/** Nor one that styles anything. */
export const applies = (): boolean => false;

/** Nor a class on a service. */
export const classesOf = (): ReadonlyArray<string> => [];

/** Nor a line that gives one. */
export const classed = (): undefined => undefined;

/** A service's or a junction's statement edited: its title, its icon and its group. */
const editBox = (text: string, before: Box, after: Box): string | null => {
	if (before.id !== after.id || before.shape !== after.shape) {
		return null;
	}

	if (after.shape === "junction") {
		const found = JUNCTION.exec(text);
		const end = found === null ? null : spanOf(found, "id");

		if (
			found === null ||
			end === null ||
			found.groups?.["id"] !== after.id ||
			before.name !== after.name
		) {
			return null;
		}

		return regrouped(text, found, end.to, after.group);
	}

	const located = SERVICE.exec(text);

	if (located === null || located.groups?.["id"] !== after.id) {
		return null;
	}

	return applied(text, [
		(statement) => {
			const found = SERVICE.exec(statement);
			const end = found === null ? null : (spanOf(found, "icon") ?? spanOf(found, "id"));

			return found === null || end === null
				? null
				: retitled(statement, spanOf(found, "title"), end.to, after.name);
		},
		(statement) => {
			const found = SERVICE.exec(statement);
			const id = found === null ? null : spanOf(found, "id");

			if (found === null || id === null) {
				return null;
			}

			if (before.icon === after.icon) {
				return statement;
			}

			const icon = spanOf(found, "icon");
			const put = after.icon === undefined ? "" : iconOf(after.icon);

			return splice(statement, [{ ...(icon ?? { from: id.to, to: id.to }), text: put }]);
		},
		(statement) => {
			const found = SERVICE.exec(statement);

			const end =
				found === null
					? null
					: (spanOf(found, "title") ?? spanOf(found, "icon") ?? spanOf(found, "id"));

			return found === null || end === null
				? null
				: regrouped(statement, found, end.to, after.group);
		},
	]);
};

/** An edge's statement edited: its title and the sides it joins. */
const editArrow = (text: string, before: Arrow, after: Arrow, index: number): string | null => {
	const found = EDGE.exec(text);

	if (
		found === null ||
		found.groups?.["from"] !== before.from ||
		found.groups["to"] !== before.to ||
		index !== 0 ||
		before.from !== after.from ||
		before.to !== after.to ||
		before.kind !== after.kind ||
		before.stroke !== after.stroke
	) {
		return null;
	}

	if (after.sides === undefined) {
		throw new Unwritable(
			`An ${TYPE} edge from ${after.from} to ${after.to} needs the sides it joins: Mermaid reads no edge without them.`,
		);
	}

	const left = spanOf(found, "left");

	if (left === null) {
		return null;
	}

	const sides = [
		["fromSide", before.sides?.from, after.sides?.from],
		["toSide", before.sides?.to, after.sides?.to],
	] as const;

	const moved = sides.flatMap(([group, was, now]) => {
		const side = spanOf(found, group);

		return was === now || side === null || now === undefined ? [] : [{ ...side, text: now }];
	});

	// The title goes between the edge's two dashes, after its `<` where it has one.
	const bracket = spanOf(found, "title");
	const label = after.label ?? "";

	const retitle =
		before.label === after.label
			? []
			: bracket === null
				? label === ""
					? []
					: [{ from: left.to + 1, to: left.to + 1, text: titled(label) }]
				: titleOf(text, bracket) === label
					? []
					: [{ ...bracket, text: label === "" ? "" : titled(label) }];

	return splice(text, [...moved, ...retitle]);
};

/** A group's statement edited: its title and its parent. */
const editGroup = (text: string, before: Group, after: Group): string | null => {
	const found = GROUP.exec(text);

	if (found === null || found.groups?.["id"] !== after.id || before.id !== after.id) {
		return null;
	}

	return applied(text, [
		(statement) => {
			const again = GROUP.exec(statement);
			const end = again === null ? null : (spanOf(again, "icon") ?? spanOf(again, "id"));

			return again === null || end === null
				? null
				: retitled(statement, spanOf(again, "title"), end.to, after.name);
		},
		(statement) => {
			const again = GROUP.exec(statement);

			const end =
				again === null
					? null
					: (spanOf(again, "title") ?? spanOf(again, "icon") ?? spanOf(again, "id"));

			return again === null || end === null
				? null
				: regrouped(statement, again, end.to, after.parent);
		},
	]);
};

/**
 * An edit to a statement the source has, changing only the spans it edits: a service's title, icon
 * and group; a junction's group; an edge's title and sides; a group's title and parent. An edge's
 * heads and ends have no span to change here: null.
 */
export const editStatement = (text: string, was: Declared, now: Declared): string | null => {
	if (was.kind === "box" && now.kind === "box") {
		return editBox(text, was.box, now.box);
	}

	if (was.kind === "arrow" && now.kind === "arrow") {
		return editArrow(text, was.arrow, now.arrow, was.index ?? 0);
	}

	if (was.kind === "group" && now.kind === "group") {
		return editGroup(text, was.group, now.group);
	}

	return null;
};

/** The architecture writer, as one object. */
export const architectureWriter: GraphWriter = {
	writeStatement,
	editStatement,
	mention,
	labels,
	labelledBy,
	pieces,
	alone,
	end,
	names,
	listed,
	styledFor,
	applies,
	classesOf,
	classed,
};
