import { Predicate } from "effect";
import { entities, quotedLabel, READ_AS_ENTITY, Unwritable } from "./text.ts";

/** The helpers only the list families (sequence, gantt, charts) need; the rest are in `text.ts`. */

/**
 * A label in double quotes, in a chart of `type`, as `quotedLabel` prints it. A quadrant chart
 * can't take a double quote or a `#word;`: its points are read from the statements' own text,
 * which names the point as written, so the entity would not be the name.
 */
export const quoted = (label: string, type: string): string => {
	if (type === "quadrantChart" && !/[\r\n]/.test(label)) {
		const bad = label.includes('"') ? '"' : READ_AS_ENTITY.exec(label)?.[0];

		if (bad !== undefined) {
			throw new Unwritable(
				`A quadrantChart point's name can't hold ${bad === '"' ? "a double quote" : `the text ${bad}`} (${JSON.stringify(label)}): Mermaid's reader of the point takes the name as written, not as an entity.`,
			);
		}

		return `"${label}"`;
	}

	return quotedLabel(label, type);
};

/** A task's or a journey step's name, or a journey's people: as other text, and a colon (which ends it) as `#58;`. */
export const nameEntities = (name: string): string => entities(name).replaceAll(":", "#58;");

/**
 * A field of a comma separated line (a sankey's), quoted where it holds a comma, a quote or
 * padding. A `#word;` can't be written: Mermaid reads it as an entity and its CSV lexer refuses
 * the placeholder.
 */
export const csv = (field: string, type: string): string => {
	const entity = READ_AS_ENTITY.exec(field)?.[0];

	if (entity !== undefined) {
		throw new Unwritable(
			`A ${type} name can't hold the text ${entity} (${JSON.stringify(field)}): Mermaid reads it as an entity and its comma separated lines refuse that.`,
		);
	}

	// Mermaid's sankey lexer takes the characters 0x20 to 0x7E, and a line break only inside quotes.
	const bad = /[^ -~\r\n]/u.exec(field)?.[0];

	if (bad !== undefined) {
		throw new Unwritable(
			`A ${type} name can't hold the character U+${bad.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")} (${JSON.stringify(field)}): its lexer takes only the characters from space to tilde.`,
		);
	}

	return /[",\r\n]|^\s|\s$/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;
};

/** A number as its digits, with no exponent: no list grammar reads `5e-7`. */
export const digits = (value: number | string, type: string): string => {
	if (!Predicate.isNumber(value) || !Number.isFinite(value)) {
		throw new Unwritable(`A ${type} value must be a number, not ${JSON.stringify(value)}.`);
	}

	const printed = String(value).includes("e")
		? value.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 })
		: String(value);

	if (Number(printed) !== value) {
		throw new Unwritable(
			`A ${type} value of ${String(value)} can't be printed without an exponent and keep its digits.`,
		);
	}

	return printed;
};
