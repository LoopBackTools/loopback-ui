import type { ChartModel } from "../model.ts";
import { csv, digits, entities, nameEntities, quoted, Unwritable, splice } from "./list-text.ts";
import type { Span } from "./list-text.ts";

export type ChartRow = ChartModel["rows"][number];

/** What a chart statement declares: a row of a chart of a type, whose columns name its values. */
export interface ChartDeclared {
	readonly kind: "row";
	readonly type: string;
	readonly columns: ReadonlyArray<string>;
	readonly row: ChartRow;
}

const slug = (label: string): string => {
	const id = label.replaceAll(/[^A-Za-z0-9_]+/g, "_").replaceAll(/^_+|_+$/g, "");

	return /^[A-Za-z]/.test(id) ? id : `c_${id}`;
};

/** Wardley's numbers need their point: `1.0`, not `1`. */
const point = (value: number | string): string => {
	const printed = digits(value);

	return printed.includes(".") ? printed : `${printed}.0`;
};

const values = (declared: ChartDeclared): ReadonlyArray<number | string> => declared.row.values;

const at = (declared: ChartDeclared, index: number): number | string => {
	const value = declared.row.values[index];

	if (value === undefined) {
		throw new Unwritable(`A ${declared.type} row has no value ${index + 1}.`);
	}

	return value;
};

const text = (declared: ChartDeclared, index: number): string => String(at(declared, index));

/** A treemap leaf's own name: the last of the path to it. */
const leafName = (label: string): string => label.split(" / ").at(-1) ?? label;

const row = (declared: ChartDeclared): string => {
	const { label } = declared.row;

	switch (declared.type) {
		case "pie":
			return `${quoted(label)} : ${digits(at(declared, 0))}`;
		case "xychart": {
			const [kind, ...series] = values(declared);

			if (kind !== "bar" && kind !== "line") {
				throw new Unwritable(`A series is a bar or a line, not ${JSON.stringify(kind)}.`);
			}

			return `${kind}${label === "" ? "" : ` ${quoted(label)}`} [${series.map(digits).join(", ")}]`;
		}

		case "quadrantChart":
			return `${quoted(label, "quadrantChart")}: [${digits(at(declared, 0))}, ${digits(at(declared, 1))}]`;
		case "sankey":
			return `${csv(label)},${csv(text(declared, 0))},${digits(at(declared, 1))}`;
		case "radar":
			return `curve ${slug(label)}[${quoted(label)}]{${values(declared).map(digits).join(", ")}}`;
		case "treemap":
			return `${quoted(leafName(label))}: ${digits(at(declared, 0))}`;
		case "packet": {
			const first = digits(at(declared, 0));
			const last = digits(at(declared, 1));

			return `${first === last ? first : `${first}-${last}`}: ${quoted(label)}`;
		}

		case "journey": {
			const people = text(declared, 1);

			return `${nameEntities(label)}: ${digits(at(declared, 0))}:${people === "" ? "" : ` ${entities(people)}`}`;
		}

		case "venn": {
			const sets = label.split(",");
			const name = text(declared, 1);

			return `${sets.length === 1 ? "set" : "union"} ${label}${name === "" ? "" : `[${quoted(name)}]`}: ${digits(at(declared, 0))}`;
		}

		case "wardley":
			return `component ${quoted(label)} [${point(at(declared, 0))}, ${point(at(declared, 1))}]`;
		default:
			throw new Unwritable(`No row to write for the chart type ${declared.type}.`);
	}
};

/**
 * One row's statement, as Mermaid reads it back: a pie slice, an xychart series, a quadrant point,
 * a sankey flow, a radar curve, a treemap leaf (its own name, at the indent of its depth), a
 * packet field, a journey task (its section is another statement), a venn set or overlap, a wardley
 * component. The writer of a NEW row; an edit to a row that exists goes through `editStatement`.
 */
export const writeStatement = (declared: ChartDeclared, indent: string): string =>
	`${indent}${row(declared)}`;

// A row's statement, found for an edit: the span each of its parts is in, and how each is printed anew.

interface Located {
	/** The label's span, which may be empty where the statement gives none (`fresh`). */
	readonly label: (Span & { readonly fresh?: boolean }) | null;
	readonly values: ReadonlyArray<Span | null>;
}

const spansOf = (found: RegExpExecArray, ...names: Array<string>): Array<Span | null> =>
	names.map((name) => {
		const hit = found.indices?.groups?.[name];

		return hit === undefined ? null : { from: hit[0], to: hit[1] };
	});

const locate = (type: string, source: string): Located | null => {
	switch (type) {
		case "pie": {
			const found = /^\s*(?<label>"[^"]*")\s*:\s*(?<value>[-\d.]+)/d.exec(source);

			if (found === null) {
				return null;
			}

			const [label, value] = spansOf(found, "label", "value");

			return { label: label ?? null, values: [value ?? null] };
		}

		case "xychart": {
			const found = /^\s*(?<kind>bar|line)(?:\s*(?<label>"[^"]*"))?\s*\[(?<list>[^\]]*)\]/d.exec(
				source,
			);

			const list = found?.indices?.groups?.["list"];
			const kind = found?.indices?.groups?.["kind"];

			if (found === null || list === undefined || kind === undefined) {
				return null;
			}

			const label = found.indices?.groups?.["label"];

			return {
				label:
					label === undefined
						? { from: kind[1], to: kind[1], fresh: true }
						: { from: label[0], to: label[1] },
				values: [{ from: kind[0], to: kind[1] }, ...commas(source, list[0], list[1])],
			};
		}

		case "quadrantChart": {
			const found =
				/^\s*(?<label>"[^"]*"|[^:[]+?)\s*(?::::\s*[\w-]+)?\s*:\s*\[\s*(?<x>[^,\]\s]+)\s*,\s*(?<y>[^\]\s]+)\s*\]/d.exec(
					source,
				);

			if (found === null) {
				return null;
			}

			const [label, x, y] = spansOf(found, "label", "x", "y");

			return { label: label ?? null, values: [x ?? null, y ?? null] };
		}

		case "sankey": {
			const fields = csvFields(source);

			return fields.length === 3 ? { label: fields[0] ?? null, values: fields.slice(1) } : null;
		}

		case "radar": {
			const found =
				/^\s*curve\s+(?<id>[^\s[{]+)(?:\s*(?<label>\["[^"]*"\]))?\s*\{(?<list>[^}]*)\}/d.exec(
					source,
				);

			const list = found?.indices?.groups?.["list"];
			const id = found?.indices?.groups?.["id"];

			if (
				found === null ||
				list === undefined ||
				id === undefined ||
				source.slice(list[0], list[1]).includes(":")
			) {
				return null;
			}

			const label = found.indices?.groups?.["label"];

			return {
				label:
					label === undefined
						? { from: id[1], to: id[1], fresh: true }
						: { from: label[0], to: label[1] },
				values: commas(source, list[0], list[1]),
			};
		}

		case "treemap": {
			const found = /^\s*(?<label>"[^"]*")(?:\s*:\s*(?<value>[-\d.]+))?/d.exec(source);

			if (found === null) {
				return null;
			}

			const [label, value] = spansOf(found, "label", "value");

			return { label: label ?? null, values: [value ?? null] };
		}

		case "packet": {
			const found =
				/^\s*(?<plus>\+)?(?<first>\d+)(?:\s*-\s*(?<last>\d+))?\s*:\s*(?<label>"[^"]*")/d.exec(
					source,
				);

			if (found === null) {
				return null;
			}

			const [first, last, label] = spansOf(found, "first", "last", "label");

			// A field by its length (`+8`) has no first bit of its own to edit.
			return found.groups?.["plus"] === undefined
				? { label: label ?? null, values: [first ?? null, last ?? first ?? null] }
				: { label: label ?? null, values: [null, null] };
		}

		case "journey": {
			const found = /^\s*(?<label>[^:]+?)\s*:\s*(?<score>\d+)\s*:(?<people>[^\n]*?)\s*$/d.exec(
				source,
			);

			if (found === null) {
				return null;
			}

			const [label, score, people] = spansOf(found, "label", "score", "people");

			return {
				label: label ?? null,
				values: [
					score ?? null,
					people === null || people === undefined ? null : trimmed(source, people),
					null,
				],
			};
		}

		case "venn": {
			const found =
				/^\s*(?:set|union)\s+(?<sets>[^\s[:]+)(?<label>\[[^\]]*\])?\s*:\s*(?<size>[-\d.]+)/d.exec(
					source,
				);

			if (found === null) {
				return null;
			}

			const [sets, label, size] = spansOf(found, "sets", "label", "size");

			return { label: sets ?? null, values: [size ?? null, label ?? null] };
		}

		case "wardley": {
			const found =
				/^\s*component\s+(?<label>"[^"]*"|.+?)\s*\[\s*(?<visibility>[^,\]\s]+)\s*,\s*(?<evolution>[^\]\s]+)\s*\]/d.exec(
					source,
				);

			if (found === null) {
				return null;
			}

			const [label, visibility, evolution] = spansOf(found, "label", "visibility", "evolution");

			return { label: label ?? null, values: [visibility ?? null, evolution ?? null] };
		}

		default:
			return null;
	}
};

const trimmed = (source: string, span: Span): Span => {
	const body = source.slice(span.from, span.to);
	const lead = /^\s*/.exec(body)?.[0].length ?? 0;

	return { from: span.from + lead, to: span.from + body.trimEnd().length };
};

/**
 * Each comma separated item between two offsets, as the span of its number. An item may go on
 * with a label in quotes (an xychart point's `10 "early, low"`), which may hold a comma and is no
 * part of the number.
 */
const commas = (source: string, from: number, to: number): Array<Span> => {
	const spans: Array<Span> = [];
	let index = from;

	while (index < to) {
		const number = /^\s*(-?[\d.]+)/d.exec(source.slice(index, to));
		const hit = number?.indices?.[1];

		if (hit !== undefined) {
			spans.push({ from: index + hit[0], to: index + hit[1] });
		}

		// To the comma that ends the item, skipping quoted text.
		let quote = false;

		while (index < to && (quote || source[index] !== ",")) {
			quote = source[index] === '"' ? !quote : quote;
			index += 1;
		}

		index += 1;
	}

	return spans;
};

/** The fields of a comma separated line, quoted ones with their quotes, each as its span. */
const csvFields = (source: string): Array<Span | null> => {
	const fields: Array<Span> = [];
	let index = 0;

	while (index <= source.length) {
		while (source[index] === " " || source[index] === "\t") {
			index += 1;
		}

		const from = index;

		if (source[index] === '"') {
			index += 1;

			while (index < source.length && (source[index] !== '"' || source[index + 1] === '"')) {
				index += source[index] === '"' ? 2 : 1;
			}

			index += 1;
			fields.push({ from, to: index });

			while (index < source.length && source[index] !== ",") {
				index += 1;
			}
		} else {
			while (index < source.length && source[index] !== ",") {
				index += 1;
			}

			const body = source.slice(from, index);

			fields.push({ from, to: from + body.trimEnd().length });
		}

		index += 1;
	}

	return fields;
};

/** A label as its type spells it, where it is a span of the statement; a fresh one needs its own gap. */
const labelText = (type: string, label: string, fresh: boolean | undefined): string => {
	const body = (() => {
		switch (type) {
			case "treemap":
				return quoted(leafName(label));
			case "radar":
				return `[${quoted(label)}]`;
			case "sankey":
				return csv(label);
			case "journey":
				return nameEntities(label);
			case "venn":
				return label;
			default:
				return quoted(label, type);
		}
	})();

	return fresh === true && type === "xychart" ? ` ${body}` : body;
};

/**
 * An edit to a chart row's statement, changing only the spans it edits (the label, a value) and
 * keeping the rest as it is: a quadrant point's class and styles, a wardley component's offsets, a
 * treemap leaf's indent. Null where the statement doesn't have the shape, or an edit has no span
 * in it (a journey task's section is another statement).
 */
export const editStatement = (
	source: string,
	was: ChartDeclared,
	now: ChartDeclared,
): string | null => {
	if (was.type !== now.type) {
		return null;
	}

	const found = locate(was.type, source);

	if (found === null) {
		return null;
	}

	const edits: Array<Span & { text: string }> = [];

	if (was.row.label !== now.row.label) {
		if (found.label === null) {
			return null;
		}

		if (
			was.type === "treemap" &&
			was.row.label.split(" / ").slice(0, -1).join(" / ") !==
				now.row.label.split(" / ").slice(0, -1).join(" / ")
		) {
			return null;
		}

		edits.push({ ...found.label, text: labelText(now.type, now.row.label, found.label.fresh) });
	}

	for (const [index, value] of now.row.values.entries()) {
		if (was.row.values[index] === value) {
			continue;
		}

		const span = found.values[index];

		if (span === null || span === undefined) {
			if (was.type === "venn" && index === 1) {
				// A venn set's label goes in brackets after its ids.
				const sets = found.label;

				if (sets !== null) {
					edits.push({ from: sets.to, to: sets.to, text: `[${quoted(String(value))}]` });
					continue;
				}
			}

			return null;
		}

		const gap = was.type === "journey" && index === 1 && span.from === span.to ? " " : "";

		edits.push({ ...span, text: gap + valueText(now, index, value) });
	}

	return splice(source, edits);
};

const valueText = (declared: ChartDeclared, index: number, value: number | string): string => {
	switch (declared.type) {
		case "xychart":
			return index === 0 ? String(value) : digits(value);
		case "sankey":
			return index === 0 ? csv(String(value)) : digits(value);
		case "journey":
			return index === 1 ? entities(String(value)) : digits(value);
		case "venn":
			return index === 1 ? (value === "" ? "" : `[${quoted(String(value))}]`) : digits(value);
		case "wardley":
			return point(value);
		default:
			return digits(value);
	}
};
