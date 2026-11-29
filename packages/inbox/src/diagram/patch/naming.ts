import { relationStyle } from "../write/c4.ts";
import { linkStyleOf, propertiesOf } from "../write/flow.ts";
import type { Statement } from "../statements.ts";
import { FLOWCHARTS, sameArrow } from "./graph.ts";
import type { Canvas } from "./graph.ts";
import type { ArrowRef } from "./text.ts";

/**
 * The lines that name what a canvas edit changes without declaring it, kept in step with it: a
 * deleted box's `style`, `click`, notes and class lists, a c4 relation's style, a flowchart's
 * `linkStyle` numbers, and an edge's own properties.
 */

/** The statements that name a box without declaring it (its style, its click, its class list). */
export const namingEdits = (canvas: Canvas, ids: ReadonlySet<string>): void => {
	for (const statement of canvas.statements) {
		if (
			statement.declares.length > 0 ||
			(statement.kind !== "statement" && statement.kind !== "open")
		) {
			continue;
		}

		const text = canvas.text.textOf(statement);
		const named = canvas.writer.names(text);

		if (named !== undefined && ids.has(named)) {
			if (statement.kind === "open") {
				const close = canvas.closeOf(canvas.indexOf(statement));

				canvas.text.change(
					canvas.text.lineStart(statement.from),
					close === undefined
						? statement.to
						: canvas.text.source.indexOf("\n", close.to) + 1 || canvas.text.source.length,
					"",
				);
			} else {
				canvas.text.remove(statement);
			}

			continue;
		}

		const listed = canvas.writer.listed(text);

		if (listed === undefined) {
			continue;
		}

		const kept = listed.ids.filter((each) => !ids.has(each));

		if (kept.length === listed.ids.length) {
			continue;
		}

		if (kept.length === 0) {
			canvas.text.remove(statement);
		} else {
			canvas.text.change(
				statement.from + listed.span.from,
				statement.from + listed.span.to,
				kept.join(","),
			);
		}
	}

	// A c4 relation's style names both its ends.
	if (canvas.type === "c4") {
		for (const statement of canvas.statements) {
			const style = relationStyle(canvas.text.textOf(statement));

			if (style !== undefined && (ids.has(style.from.id) || ids.has(style.to.id))) {
				canvas.text.remove(statement);
			}
		}
	}
};

/** Two sort keys compared a part at a time, the first that differs deciding. */
const byKey = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): number => {
	for (const [index, value] of a.entries()) {
		const other = b[index] ?? 0;

		if (value !== other) {
			return value - other;
		}
	}

	return 0;
};

/**
 * Every arrow the source drew before the edit, in the order it draws them after it, as `linkStyle`
 * numbers them: an arrow where a statement no change touches has it, or where a change puts the text
 * that draws it (a statement moved, or printed again). One no change puts back is gone.
 */
const arrowsAfter = (canvas: Canvas): Array<ArrowRef> => {
	const { made } = canvas.text;
	const placed: Array<{ readonly key: ReadonlyArray<number>; readonly ref: ArrowRef }> = [];

	for (const statement of canvas.statements) {
		const refs = canvas.arrowsIn(statement);

		if (refs.length === 0) {
			continue;
		}

		const covering = made.find(
			(each) => each.from !== each.to && each.from <= statement.from && statement.to <= each.to,
		);

		// Untouched, or rewritten in place with what it drew: its arrows stay where it is.
		if (
			covering === undefined ||
			(covering.arrows === undefined &&
				covering.from === statement.from &&
				covering.to === statement.to)
		) {
			for (const [index, ref] of refs.entries()) {
				placed.push({ key: [statement.from, 1, 0, index], ref });
			}
		}
	}

	for (const each of made) {
		for (const [index, ref] of (each.arrows ?? []).entries()) {
			placed.push({ key: [each.from, 0, each.order, index], ref });
		}
	}

	return placed.sort((a, b) => byKey(a.key, b.key)).map((each) => each.ref);
};

/**
 * A flowchart's `linkStyle` lines numbered again once the edit's changes are made (spec §4.3): each
 * number is its arrow's place in the order the arrows are drawn after the edit, a line loses the
 * number of an arrow that went, and a line left with none goes.
 */
export const restyleLinks = (canvas: Canvas): void => {
	if (!FLOWCHARTS.has(canvas.type)) {
		return;
	}

	const before = canvas.arrowOrder();
	const after = arrowsAfter(canvas);
	const { made } = canvas.text;

	const placeOf = (number: number): number | undefined => {
		const ref = before[number];
		const at = ref === undefined ? -1 : after.findIndex((each) => sameArrow(each, ref));

		return at === -1 ? undefined : at;
	};

	for (const statement of canvas.statements) {
		const found = linkStyleOf(canvas.text.textOf(statement));

		// A line an edit already takes away or rewrites is left to it.
		if (
			found === undefined ||
			made.some((each) => each.from < statement.to && statement.from < each.to)
		) {
			continue;
		}

		const { numbers, span } = found;

		const kept = numbers.flatMap((each) => {
			const at = placeOf(each);

			return at === undefined ? [] : [at];
		});

		if (kept.length === 0) {
			canvas.text.remove(statement);
		} else if (kept.join(",") !== numbers.join(",")) {
			canvas.text.change(statement.from + span.from, statement.from + span.to, kept.join(","));
		}
	}
};

/** An edge's own `e1@{ … }` statements, which go with it: alone, Mermaid reads `e1` as a box. */
export const dropEdgeProperties = (canvas: Canvas, ids: ReadonlySet<string>): void => {
	if (!FLOWCHARTS.has(canvas.type) || ids.size === 0) {
		return;
	}

	for (const statement of canvas.statements) {
		const edge =
			statement.declares.length === 0 ? propertiesOf(canvas.text.textOf(statement)) : undefined;

		if (edge !== undefined && ids.has(edge)) {
			canvas.text.remove(statement);
		}
	}
};

/** The edge ids a statement's link gives the arrows that go. */
export const edgeIdsOf = (
	canvas: Canvas,
	statement: Statement,
	going: (ref: ArrowRef) => boolean,
): Array<string> => {
	const pieces = canvas.writer.pieces(canvas.text.textOf(statement));
	const refs = canvas.arrowsIn(statement);

	return (pieces?.arrows ?? []).flatMap((piece, index) => {
		const ref = refs[index];

		return ref !== undefined && going(ref) && piece.id !== undefined ? [piece.id.name] : [];
	});
};
