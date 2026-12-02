import { statementsOf } from "../statements.ts";
import type { Statement } from "../statements.ts";
import { relationStyle } from "../write/c4.ts";
import { defined } from "../write/class.ts";
import { linkStyleOf, propertiesOf } from "../write/flow.ts";
import { FLOWCHARTS, sameArrow } from "./graph.ts";
import type { Canvas, Container } from "./graph.ts";
import { declaring } from "./text.ts";
import type { ArrowRef } from "./text.ts";

/**
 * The lines that name what a canvas edit changes without declaring it, kept in step with it: a
 * deleted box's `style`, `click`, notes and class lists, a c4 relation's style, a flowchart's
 * `linkStyle` numbers, and an edge's own properties; and the lines that style a box, written again
 * for its copy, or for itself where its first mention moves past them.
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
export const arrowsAfter = (canvas: Canvas): Array<ArrowRef> => {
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

/**
 * The lines that style a box, made to style its copy too (ruling U6-R12), where they style the box
 * (`applies`: Mermaid passes over a box it hasn't met, and a state's composite takes none). A class
 * list (`class a,b hot`) after `place`, where the copy goes in, gains the copy's id beside the box's,
 * and a line of the box's own styles (`style a …`) after it is written again for the copy after it.
 * One before `place` would style nothing Mermaid has met: it is written for the copy alone, as is
 * each `:::name` the box's own statements give it (where its type's copy doesn't carry its text),
 * to go in at `land`. Those lines are the answer.
 *
 * A class diagram's `classDef` writes its styles into each class that has the class already, so a
 * copy given the class only after it gets a `style` line of those styles where the box got them.
 */
export const copyStyles = (
	canvas: Canvas,
	id: string,
	to: string,
	place: number,
	land: number,
	/**
	 * For a box whose first mention moves later (`regroup`): only the lines between where it was met
	 * and where it is now, each moved to `land`, and `taken` the ids each line it moves loses there;
	 * its own `:::name` goes with it.
	 */
	window?: {
		readonly from: number;
		readonly to: number;
		readonly taken: Map<Statement, Set<string>>;
	},
): Array<string> => {
	const later: Array<string> = [];
	const inside = (at: number) => window === undefined || (window.from < at && at < window.to);

	// A moved box's line goes with it: its id, out of the line where the line stays.
	const take = (statement: Statement): void => {
		if (window !== undefined) {
			window.taken.set(statement, new Set([...(window.taken.get(statement) ?? []), id]));
		}
	};

	const met = statementsOf(canvas.text.map, { kind: "box", id }).find(
		(each) => each.kind !== "close",
	);

	// Where the box and its copy are each first given a class: for a class diagram's classDef.
	const box = new Map<string, number>();
	const copy = new Map<string, number>();

	const given = (name: string, at: number, copied: number) => {
		box.set(name, Math.min(box.get(name) ?? at, at));
		copy.set(name, Math.min(copy.get(name) ?? copied, copied));
	};

	for (const statement of canvas.statements) {
		const text = canvas.text.textOf(statement);
		const inBlock = statement.parent !== null;
		const definition = canvas.type === "classDiagram" ? defined(text) : undefined;

		// A classDef the box's class took its styles from, which the copy's comes too late for.
		if (definition !== undefined && inside(statement.from)) {
			for (const name of definition.names) {
				const was = box.get(name);
				const now = copy.get(name);

				if (
					was !== undefined &&
					now !== undefined &&
					was < statement.from &&
					now > statement.from
				) {
					later.push(`style ${canvas.writer.end(to)} ${definition.styles}`);
				}
			}

			continue;
		}

		if (definition !== undefined) {
			continue;
		}

		// A class's or an entity's block opens with its own statement, which may give it a class.
		if (
			statement.kind === "open" ||
			(statement.kind === "statement" && statement.declares.length > 0)
		) {
			if (
				window === undefined &&
				declaring(statement, { kind: "box", id }) &&
				canvas.writer.applies(text, true, inBlock)
			) {
				for (const name of canvas.writer.classesOf(text, id)) {
					const line = canvas.writer.classed(to, name);

					if (line !== undefined) {
						later.push(line);
						given(name, statement.from, land);
					}
				}
			}

			continue;
		}

		if (statement.kind !== "statement") {
			continue;
		}

		const listed = canvas.writer.listed(text);
		const styled = canvas.writer.styledFor(text, id, to);

		const applies = canvas.writer.applies(
			text,
			met !== undefined && met.from < statement.from,
			inBlock,
		);

		// A moved box needs again only the lines that would pass it over now, not those that make it.
		const still = window !== undefined && canvas.writer.applies(text, false, inBlock);

		if (
			!applies ||
			still ||
			!inside(statement.from) ||
			(styled === undefined && (listed === undefined || !listed.ids.includes(id)))
		) {
			continue;
		}

		const before = statement.to <= place || window !== undefined;

		if (listed !== undefined && listed.ids.includes(id)) {
			// The class it gives: the word after the list.
			const names = (/\S+$/.exec(text)?.[0] ?? "").split(",");

			for (const name of names) {
				given(name, statement.from, before ? land : statement.from);
			}

			if (before) {
				later.push(
					`${text.slice(0, listed.span.from)}${canvas.writer.end(to)}${text.slice(listed.span.to)}`,
				);
				take(statement);
			} else {
				canvas.text.change(
					statement.from + listed.span.from,
					statement.from + listed.span.to,
					listed.ids.flatMap((each) => (each === id ? [each, to] : [each])).join(listed.separator),
				);
			}
		} else if (styled !== undefined && before) {
			later.push(styled);
			take(statement);
		} else if (styled !== undefined) {
			canvas.text.after(statement, `${canvas.text.indentOf(statement)}${styled}`);
		}
	}

	return later;
};

/**
 * The block a copy's own styling lines go after, where its group is a class namespace or a state's
 * composite, whose block holds no such line (Mermaid refuses one in a namespace, and applies none in
 * a composite): the outermost block it is in, at the top of the diagram. Else they go after it.
 */
export const outside = (canvas: Canvas, container: Container): Statement | undefined => {
	const open = container.open === null ? undefined : canvas.statements[container.open];

	return open === undefined || (canvas.type !== "classDiagram" && canvas.type !== "stateDiagram")
		? undefined
		: canvas.endOf(canvas.outermost(open));
};
