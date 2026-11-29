import { diagramPositions } from "@loopbacktools/client";
import type { CanvasModel } from "../model.ts";
import { RESERVED_IDS } from "../write/graph.ts";

/** The ids a patch gives what an edit adds (spec §4.3). */

/** The grammar each canvas type's keywords are read in (`write/graph.ts`'s `RESERVED_IDS`). */
const RESERVED_FOR = new Map([
	["flowchart-v2", "flowchart"],
	["flowchart-elk", "flowchart"],
	["swimlane", "flowchart"],
	["classDiagram", "classDiagram"],
	["stateDiagram", "stateDiagram"],
	["er", "er"],
	["architecture", "architecture"],
]);

/** A label as an id: its letters and digits, lowercase, with `_` between (spec §4.3). */
const slugOf = (label: string): string => {
	const slug = label
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, "_")
		.replaceAll(/^_+|_+$/g, "");

	return slug === "" ? "box" : /^\d/.test(slug) ? `_${slug}` : slug;
};

/**
 * A new box's (or group's) id: its name as a slug, made unique (`alert_on_call`, `alert_on_call_2`).
 * Every id the diagram has, every id under `positions` from an earlier round, and every id the
 * type's grammar refuses as a keyword (`end`) count as taken.
 */
export const newId = (name: string, type: string, taken: Iterable<string>, source = ""): string => {
	const used = new Set([
		...taken,
		...diagramPositions(source).keys(),
		...(RESERVED_IDS.get(RESERVED_FOR.get(type) ?? "") ?? []),
	]);

	const base = slugOf(name);

	if (!used.has(base)) {
		return base;
	}

	for (let n = 2; ; n += 1) {
		if (!used.has(`${base}_${n}`)) {
			return `${base}_${n}`;
		}
	}
};

/** Every id a canvas model holds: its boxes' and its groups'. */
export const canvasIds = (model: CanvasModel): Array<string> => [
	...model.boxes.map((box) => box.id),
	...model.groups.map((group) => group.id),
];

/** The id a new box of a model gets (spec §4.3), as `patch` gives it. */
export const newBoxId = (source: string, model: CanvasModel, name: string): string =>
	newId(name, model.type, canvasIds(model), source);
