import type { ChartModel } from "../model.ts";
import { csv, digits, nameEntities } from "./list-text.ts";
import { quotedLabel, spanOf, splice, TEXT_BODY, TEXT_TAIL, Unwritable } from "./text.ts";
import type { Span } from "./text.ts";

export type ChartRow = ChartModel["rows"][number];

/** What a chart statement declares: a row of a chart of a type, whose columns name its values. */
export interface ChartDeclared {
	readonly kind: "row";
	readonly type: string;
	readonly columns: ReadonlyArray<string>;
	readonly row: ChartRow;
}

/** Whether a statement is an xychart's axis line, `x-axis …` or `y-axis …`. */
export const isAxis = (text: string, axis: "x" | "y"): boolean =>
	new RegExp(String.raw`^${axis}-axis\b`).test(text);

/** An xychart's `y-axis` line with its range as `min --> max`: in place of the one it gives, or added. */
export const ranged = (text: string, min: number, max: number): string => {
	const range = `${min} --> ${max}`;
	const found = /-?\d+(?:\.\d+)?\s*-->\s*-?\d+(?:\.\d+)?/.exec(text);

	return found === null
		? `${text} ${range}`
		: `${text.slice(0, found.index)}${range}${text.slice(found.index + found[0].length)}`;
};

/** A `y-axis` line of its own, giving only a range. */
export const rangeLine = (min: number, max: number, indent: string): string =>
	`${indent}y-axis ${min} --> ${max}`;

const slug = (label: string): string => {
	const id = label.replaceAll(/[^A-Za-z0-9_]+/g, "_").replaceAll(/^_+|_+$/g, "");

	return /^[A-Za-z]/.test(id) ? id : `c_${id}`;
};

/** Wardley's numbers need their point: `1.0`, not `1`. */
const point = (value: number | string): string => {
	const printed = digits(value, "wardley");

	return printed.includes(".") ? printed : `${printed}.0`;
};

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
	const { type } = declared;
	const number = (index: number) => digits(at(declared, index), type);

	switch (type) {
		case "pie":
			return `${quotedLabel(label, type)} : ${number(0)}`;
		case "xychart": {
			const [kind, ...series] = declared.row.values;

			if (kind !== "bar" && kind !== "line") {
				throw new Unwritable(
					`An xychart series is a bar or a line, not ${JSON.stringify(kind)}: the row's first value names which.`,
				);
			}

			return `${kind}${label === "" ? "" : ` ${quotedLabel(label, type)}`} [${series.map((value) => digits(value, type)).join(", ")}]`;
		}

		case "quadrantChart":
			return `${quotedLabel(label, type)}: [${number(0)}, ${number(1)}]`;
		case "sankey":
			return `${csv(label, type)},${csv(text(declared, 0), type)},${number(1)}`;
		case "radar":
			return `curve ${slug(label)}[${quotedLabel(label, type)}]{${declared.row.values.map((value) => digits(value, type)).join(", ")}}`;
		case "treemap":
			return `${quotedLabel(leafName(label), type)}: ${number(0)}`;
		case "packet": {
			const first = number(0);
			const last = number(1);

			return `${first === last ? first : `${first}-${last}`}: ${quotedLabel(label, type)}`;
		}

		case "journey": {
			if (label.trim() === "") {
				throw new Unwritable("A journey step needs a name: Mermaid refuses an empty one.");
			}

			const people = text(declared, 1);

			return `${nameEntities(label)}: ${number(0)}:${people === "" ? "" : ` ${nameEntities(people)}`}`;
		}

		case "venn": {
			const sets = label.split(",");
			const name = text(declared, 1);

			return `${sets.length === 1 ? "set" : "union"} ${label}${name === "" ? "" : `[${quotedLabel(name, type)}]`}: ${number(0)}`;
		}

		case "wardley":
			return `component ${quotedLabel(label, type)} [${point(at(declared, 0))}, ${point(at(declared, 1))}]`;
		default:
			throw new Unwritable(`No row to write for the chart type ${type}.`);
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
	names.map((name) => spanOf(found, name));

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
			const found =
				/^\s*(?<kind>bar|line)(?:\s*(?<label>"[^"]*"|[^\s"[]+))?\s*\[(?<list>[^\]]*)\]/d.exec(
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
			const found = new RegExp(
				String.raw`^\s*(?<label>[^:]+?)\s*:\s*(?<score>\d+)\s*:(?<people>${TEXT_BODY})${TEXT_TAIL}`,
				"d",
			).exec(source);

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
				return quotedLabel(leafName(label), type);
			case "radar":
				return `[${quotedLabel(label, type)}]`;
			case "sankey":
				return csv(label, type);
			case "journey":
				if (label.trim() === "") {
					throw new Unwritable("A journey step needs a name: Mermaid refuses an empty one.");
				}

				return nameEntities(label);
			case "venn":
				return label;
			default:
				return quotedLabel(label, type);
		}
	})();

	return fresh === true && type === "xychart" ? ` ${body}` : body;
};

/**
 * An edit to a chart row's statement, changing only the spans it edits (the label, a value) and
 * keeping the rest as it is: a quadrant point's class and styles, a wardley component's offsets, a
 * treemap leaf's indent. The text as it was means nothing this statement prints changed (only the
 * chart's `columns`, say). Null means "can't edit": the statement doesn't have the shape, or an edit has no span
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

	const [firstSpan, lastSpan] = found.values;

	if (
		now.type === "packet" &&
		firstSpan !== null &&
		firstSpan !== undefined &&
		lastSpan !== null &&
		lastSpan !== undefined &&
		firstSpan.from === lastSpan.from &&
		firstSpan.to === lastSpan.to
	) {
		// A single-bit field has one number for both its bits: one edit, `first` or `first-last`.
		if (now.row.values[0] !== was.row.values[0] || now.row.values[1] !== was.row.values[1]) {
			const first = digits(now.row.values[0] ?? "", now.type);
			const last = digits(now.row.values[1] ?? "", now.type);

			edits.push({ ...firstSpan, text: first === last ? first : `${first}-${last}` });
		}

		return splice(source, edits);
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
					edits.push({
						from: sets.to,
						to: sets.to,
						text: `[${quotedLabel(String(value), now.type)}]`,
					});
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
	const { type } = declared;

	switch (type) {
		case "xychart":
			return index === 0 ? String(value) : digits(value, type);
		case "sankey":
			return index === 0 ? csv(String(value), type) : digits(value, type);
		case "journey":
			return index === 1 ? nameEntities(String(value)) : digits(value, type);
		case "venn":
			return index === 1
				? value === ""
					? ""
					: `[${quotedLabel(String(value), type)}]`
				: digits(value, type);
		case "wardley":
			return point(value);
		default:
			return digits(value, type);
	}
};
