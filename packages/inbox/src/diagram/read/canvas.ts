import { Schema } from "effect";
import type { Types } from "effect";
import type { Arrow, Box, CanvasModel, Group } from "../model.ts";
import { ask, decoded, Maybe, Text } from "./db.ts";
import type { Db } from "./db.ts";

/** Mermaid's directions, each as the model says it: top down is `TD`, however the source says it. */
const DIRECTIONS = new Map<string, CanvasModel["direction"]>([
	["TB", "TD"],
	["TD", "TD"],
	["LR", "LR"],
	["RL", "RL"],
	["BT", "BT"],
]);

const directionOf = (db: Db): CanvasModel["direction"] => {
	const said = ask(db, "getDirection", Schema.String);
	const direction = DIRECTIONS.get(said);

	if (direction === undefined) {
		throw new Error(`Mermaid read the direction ${said}, which the canvas has no word for.`);
	}

	return direction;
};

/** One of `getData`'s nodes: a box, or a group (`isGroup`), as Mermaid lays it out. */
const Node = Schema.Struct({
	id: Schema.String,
	label: Maybe(Schema.String),
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the field Mermaid's layout data gives each node
	shape: Maybe(Schema.String),
	parentId: Maybe(Schema.String),
	isGroup: Maybe(Schema.Boolean),
	icon: Maybe(Schema.String),
	description: Maybe(Schema.Array(Schema.String)),
});

/** Mermaid's layout data, which every box-and-arrow type but architecture and c4 gives. */
const Data = Schema.Struct({
	nodes: Schema.Array(Node),
	edges: Schema.Array(
		Schema.Struct({ start: Schema.String, end: Schema.String, label: Maybe(Schema.String) }),
	),
});

type Node = (typeof Node)["Type"];

/** What a node's outline is called; every node Mermaid lays out has one. */
const outlineOf = (node: Node): string => {
	const outline = node.shape;

	if (outline === undefined || outline === null) {
		throw new Error(`Mermaid laid out ${node.id} with no outline.`);
	}

	return outline;
};

/**
 * A box with what every type gives one, its name as the person sees it (Mermaid's entity
 * placeholders decoded); the rest is added where its type has it.
 */
const boxOf = (id: string, name: string, outline: string): Types.Mutable<Box> => ({
	id,
	name: decoded(name),
	lines: [],
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
	shape: outline,
});

/** A box in the group it is in, where it is in one. */
const placed = (box: Types.Mutable<Box>, group: string | null | undefined): Box => {
	if (group !== undefined && group !== null) {
		box.group = group;
	}

	return box;
};

/** A line break in a label, however the source spells it: Mermaid reads each as `<br>`. */
const BREAK = /<br\s*\/?>/i;

/** A box whose label is its name, and after its first line break, its second line. */
const labelled = (id: string, label: string, outline: string): Types.Mutable<Box> => {
	const [name = "", ...rest] = label.split(BREAK);
	const box = boxOf(id, name, outline);

	if (rest.length > 0) {
		box.second = decoded(rest.join("<br>"));
	}

	return box;
};

const groupOf = (id: string, name: string, parent: string | null | undefined): Group => {
	const group: Types.Mutable<Group> = { id, name: decoded(name) };

	if (parent !== undefined && parent !== null) {
		group.parent = parent;
	}

	return group;
};

/** Counts the arrows between each pair of ends, so each knows how many came before it. */
const counter = () => {
	const seen = new Map<string, number>();

	return (from: string, to: string): number => {
		const key = JSON.stringify([from, to]);
		const nth = seen.get(key) ?? 0;

		seen.set(key, nth + 1);

		return nth;
	};
};

/** An arrow, numbered by `nth` among those between the same ends, with its label where it has one. */
const arrowOf = (
	nth: (from: string, to: string) => number,
	ends: readonly [from: string, to: string],
	label: string | null | undefined,
	stroke: Arrow["stroke"],
	kind: string,
): Types.Mutable<Arrow> => {
	const [from, to] = ends;
	const arrow: Types.Mutable<Arrow> = { from, to, nth: nth(from, to), stroke, kind };

	if (label !== undefined && label !== null && label !== "") {
		arrow.label = decoded(label);
	}

	return arrow;
};

/** Each group `getData` lays out, by the id the source gives it. */
const groupsOf = (nodes: ReadonlyArray<Node>, rename: (id: string) => string = (id) => id) =>
	nodes.flatMap((node) =>
		node.isGroup === true
			? [
					groupOf(
						rename(node.id),
						node.label ?? "",
						node.parentId === undefined || node.parentId === null
							? undefined
							: rename(node.parentId),
					),
				]
			: [],
	);

/** A flowchart's edge, as `getEdges` gives it: its stroke and kind, which `getData` keeps apart. */
const FlowEdges = Schema.Array(
	Schema.Struct({
		start: Schema.String,
		end: Schema.String,
		text: Maybe(Schema.String),
		type: Schema.String,
		stroke: Schema.Literals(["normal", "dotted", "thick", "invisible"]),
	}),
);

/** flowchart, flowchart-elk and swimlane (whose lanes are groups): one db among them. */
const flow = (type: string, db: Db): CanvasModel => {
	const data = ask(db, "getData", Data);
	const nth = counter();

	return {
		family: "canvas",
		type,
		direction: directionOf(db),
		boxes: data.nodes.flatMap((node) => {
			if (node.isGroup === true) {
				return [];
			}

			const box = labelled(node.id, node.label ?? node.id, outlineOf(node));

			if (node.icon !== undefined && node.icon !== null) {
				box.icon = node.icon;
			}

			return [placed(box, node.parentId)];
		}),
		groups: groupsOf(data.nodes),
		arrows: ask(db, "getEdges", FlowEdges).map((edge) =>
			edge.stroke === "invisible"
				? arrowOf(nth, [edge.start, edge.end], edge.text, "normal", "invisible")
				: arrowOf(nth, [edge.start, edge.end], edge.text, edge.stroke, edge.type),
		),
	};
};

/** A class's attribute or method, as Mermaid splits it up. */
const Member = Schema.Struct({
	memberType: Schema.String,
	visibility: Schema.String,
	classifier: Schema.String,
	id: Schema.String,
	parameters: Maybe(Schema.String),
	returnType: Maybe(Schema.String),
});

const Classes = Schema.ReadonlyMap(
	Schema.String,
	Schema.Struct({
		label: Schema.String,
		members: Schema.Array(Member),
		methods: Schema.Array(Member),
		annotations: Schema.Array(Schema.String),
	}),
);

/** Each end of a class relation: Mermaid's numbers for its heads, or `none`. */
const End = Schema.Union([Schema.Number, Schema.Literal("none")]);

const Relations = Schema.Array(
	Schema.Struct({
		id1: Schema.String,
		id2: Schema.String,
		relation: Schema.Struct({ type1: End, type2: End, lineType: Schema.Number }),
		relationTitle1: Maybe(Schema.String),
		relationTitle2: Maybe(Schema.String),
		title: Maybe(Schema.String),
	}),
);

/** A member as the source writes it: `+String id`, `+apply() bool`, `-retry(int n)$ void`. */
const memberLine = (member: (typeof Member)["Type"]): string =>
	member.memberType === "method"
		? `${member.visibility}${member.id}(${member.parameters ?? ""})${member.classifier}${
				member.returnType === undefined || member.returnType === null || member.returnType === ""
					? ""
					: ` ${member.returnType}`
			}`
		: `${member.visibility}${member.id}${member.classifier}`;

/** The heads Mermaid numbers (aggregation, extension, composition, dependency, lollipop), at each end. */
const STARTS = ["o", "<|", "*", "<", "()"];
const ENDS = ["o", "|>", "*", ">", "()"];

const headOf = (heads: ReadonlyArray<string>, end: (typeof End)["Type"]): string => {
	if (end === "none") {
		return "";
	}

	const head = heads[end];

	if (head === undefined) {
		throw new Error(`Mermaid read a class relation's end as ${end}, which has no arrow head here.`);
	}

	return head;
};

/** A cardinality beside a class relation's end, quoted as the source writes it, or nothing. */
const cardinality = (title: string | null | undefined): string | undefined =>
	title === undefined || title === null || title === "none" ? undefined : `"${decoded(title)}"`;

/** classDiagram: classes, their namespaces as groups, their relations as arrows. */
const classes = (db: Db): CanvasModel => {
	const found = ask(db, "getClasses", Classes);
	const data = ask(db, "getData", Data);

	// A lollipop's interface (`A --() I`) is a node Mermaid numbers (`interface0`), one for each
	// lollipop: the source names it, and one name is one box, whichever lollipops share it, or a
	// class of that name.
	const interfaces = new Map(
		data.nodes.flatMap((node) =>
			node.isGroup !== true && !found.has(node.id) && node.shape !== "note"
				? [[node.id, node.label ?? node.id] as const]
				: [],
		),
	);

	const named = (id: string) => interfaces.get(id) ?? id;
	const nth = counter();
	const boxed = new Set(found.keys());

	return {
		family: "canvas",
		type: "classDiagram",
		direction: directionOf(db),
		boxes: data.nodes.flatMap((node) => {
			const entry = found.get(node.id);
			const lollipop = interfaces.get(node.id);

			if (entry === undefined) {
				if (lollipop === undefined || boxed.has(lollipop)) {
					return [];
				}

				boxed.add(lollipop);

				return [placed(boxOf(lollipop, lollipop, outlineOf(node)), node.parentId)];
			}

			const box = boxOf(node.id, entry.label, outlineOf(node));
			const [annotation] = entry.annotations;

			box.lines = [...entry.members, ...entry.methods].map((member) => decoded(memberLine(member)));

			if (annotation !== undefined) {
				box.kind = decoded(annotation);
			}

			return [placed(box, node.parentId)];
		}),
		groups: groupsOf(data.nodes),
		arrows: ask(db, "getRelations", Relations).map((relation) => {
			const { type1, type2, lineType } = relation.relation;

			const kind = [
				cardinality(relation.relationTitle1),
				`${headOf(STARTS, type1)}${lineType === 1 ? ".." : "--"}${headOf(ENDS, type2)}`,
				cardinality(relation.relationTitle2),
			]
				.filter((part) => part !== undefined)
				.join(" ");

			return arrowOf(
				nth,
				[named(relation.id1), named(relation.id2)],
				relation.title,
				lineType === 1 ? "dotted" : "normal",
				kind,
			);
		}),
	};
};

/**
 * stateDiagram: states as boxes, composite states and their concurrent regions as groups,
 * transitions as arrows. A start or an end (`[*]`) is an arrow's end, named as the source names it,
 * not a box; notes stay in the source.
 */
const states = (db: Db): CanvasModel => {
	const data = ask(db, "getData", Data);

	const ends = new Set(
		data.nodes.flatMap((node) =>
			node.shape === "stateStart" || node.shape === "stateEnd" ? [node.id] : [],
		),
	);

	const notes = new Set(
		data.nodes.flatMap((node) =>
			node.shape === "note" || node.shape === "noteGroup" ? [node.id] : [],
		),
	);

	// A composite state's concurrent regions (split by `--`) have no names in the source. Mermaid
	// numbers all but the last and names that one at random, so each is named here by its place in
	// its state: `Active/region-1`, `Active/region-2`.
	const regions = new Map<string, string>();
	const counted = new Map<string, number>();

	for (const node of data.nodes) {
		if (node.isGroup === true && node.shape === "divider") {
			const state = node.parentId;

			if (state === undefined || state === null) {
				throw new Error(`Mermaid laid out the region ${node.id} in no state.`);
			}

			const place = (counted.get(state) ?? 0) + 1;

			counted.set(state, place);
			regions.set(node.id, `${state}/region-${place}`);
		}
	}

	const renamed = (id: string) => regions.get(id) ?? id;
	const parents = new Map(data.nodes.map((node) => [node.id, node.parentId ?? undefined]));

	// The group a state is drawn in, past the frame Mermaid draws round a state and its note.
	const parentOf = (id: string): string | undefined => {
		const parent = parents.get(id);

		if (parent === undefined) {
			return undefined;
		}

		return notes.has(parent) ? parentOf(parent) : renamed(parent);
	};

	const named = (id: string) => (ends.has(id) ? "[*]" : id);
	const nth = counter();

	return {
		family: "canvas",
		type: "stateDiagram",
		direction: directionOf(db),
		boxes: data.nodes.flatMap((node) => {
			if (node.isGroup === true || ends.has(node.id) || notes.has(node.id)) {
				return [];
			}

			const box = boxOf(node.id, node.label ?? node.id, outlineOf(node));

			box.lines = (node.description ?? []).map(decoded);

			return [placed(box, parentOf(node.id))];
		}),
		groups: data.nodes.flatMap((node) =>
			node.isGroup === true && !notes.has(node.id)
				? [groupOf(renamed(node.id), node.label ?? node.id, parentOf(node.id))]
				: [],
		),
		arrows: data.edges.flatMap((edge) =>
			notes.has(edge.start) || notes.has(edge.end)
				? []
				: [arrowOf(nth, [named(edge.start), named(edge.end)], edge.label, "normal", "transition")],
		),
	};
};

const Entities = Schema.ReadonlyMap(
	Schema.String,
	Schema.Struct({
		id: Schema.String,
		label: Schema.String,
		alias: Maybe(Schema.String),
		attributes: Schema.Array(
			Schema.Struct({
				type: Schema.String,
				name: Schema.String,
				keys: Schema.Array(Schema.String),
				comment: Maybe(Schema.String),
			}),
		),
	}),
);

const Cardinality = Schema.Literals([
	"ONLY_ONE",
	"ZERO_OR_ONE",
	"ONE_OR_MORE",
	"ZERO_OR_MORE",
	"MD_PARENT",
]);

const Relationships = Schema.Array(
	Schema.Struct({
		entityA: Schema.String,
		roleA: Maybe(Schema.String),
		entityB: Schema.String,
		relSpec: Schema.Struct({
			cardA: Cardinality,
			cardB: Cardinality,
			relType: Schema.Literals(["IDENTIFYING", "NON_IDENTIFYING"]),
		}),
	}),
);

type Cardinality = (typeof Cardinality)["Type"];

/** A cardinality as written at a relationship's left end (Mermaid keeps it as `cardB`) and its right (`cardA`). */
const LEFT: Readonly<Record<Cardinality, string>> = {
	ONLY_ONE: "||",
	ZERO_OR_ONE: "|o",
	ONE_OR_MORE: "}|",
	ZERO_OR_MORE: "}o",
	MD_PARENT: "u",
};

const RIGHT: Readonly<Record<Cardinality, string>> = {
	ONLY_ONE: "||",
	ZERO_OR_ONE: "o|",
	ONE_OR_MORE: "|{",
	ZERO_OR_MORE: "o{",
	MD_PARENT: "u",
};

/** er: entities by their names (Mermaid's ids, `entity-NAME-0`, read back to them), relationships as arrows. */
const entities = (db: Db): CanvasModel => {
	const found = ask(db, "getEntities", Entities);
	const data = ask(db, "getData", Data);
	const names = new Map([...found].map(([name, entity]) => [entity.id, name]));
	const named = (id: string) => names.get(id) ?? id;
	const nth = counter();

	return {
		family: "canvas",
		type: "er",
		direction: directionOf(db),
		boxes: data.nodes.flatMap((node) => {
			const name = names.get(node.id);
			const entity = name === undefined ? undefined : found.get(name);

			if (name === undefined || entity === undefined) {
				return [];
			}

			const box = boxOf(
				name,
				entity.alias === undefined || entity.alias === null || entity.alias === ""
					? entity.label
					: entity.alias,
				outlineOf(node),
			);

			box.lines = entity.attributes.map((attribute) =>
				decoded(
					[
						attribute.type,
						attribute.name,
						attribute.keys.length === 0 ? undefined : attribute.keys.join(", "),
						attribute.comment === undefined ||
						attribute.comment === null ||
						attribute.comment === ""
							? undefined
							: `"${attribute.comment}"`,
					]
						.filter((part) => part !== undefined)
						.join(" "),
				),
			);

			return [
				placed(
					box,
					node.parentId === undefined || node.parentId === null ? undefined : named(node.parentId),
				),
			];
		}),
		groups: groupsOf(data.nodes, named),
		arrows: ask(db, "getRelationships", Relationships).map((relationship) => {
			const { cardA, cardB, relType } = relationship.relSpec;

			return arrowOf(
				nth,
				[named(relationship.entityA), named(relationship.entityB)],
				relationship.roleA,
				relType === "IDENTIFYING" ? "normal" : "dotted",
				`${LEFT[cardB]}${relType === "IDENTIFYING" ? "--" : ".."}${RIGHT[cardA]}`,
			);
		}),
	};
};

const Sides = Schema.Literals(["L", "R", "T", "B"]);

const Services = Schema.Array(
	Schema.Struct({
		id: Schema.String,
		icon: Maybe(Schema.String),
		title: Maybe(Schema.String),
		in: Maybe(Schema.String),
	}),
);

const Junctions = Schema.Array(Schema.Struct({ id: Schema.String, in: Maybe(Schema.String) }));

const ArchitectureGroups = Schema.Array(
	Schema.Struct({ id: Schema.String, title: Maybe(Schema.String), in: Maybe(Schema.String) }),
);

const ArchitectureEdges = Schema.Array(
	Schema.Struct({
		lhsId: Schema.String,
		lhsDir: Sides,
		lhsInto: Maybe(Schema.Boolean),
		lhsGroup: Maybe(Schema.Boolean),
		rhsId: Schema.String,
		rhsDir: Sides,
		rhsInto: Maybe(Schema.Boolean),
		rhsGroup: Maybe(Schema.Boolean),
		title: Maybe(Schema.String),
	}),
);

/**
 * architecture: services and junctions as boxes, groups, and edges with the sides they leave and
 * meet. Its kind marks each end with a head (`<`, `>`) and an end at a group's edge (`{group}`).
 */
const architecture = (db: Db): CanvasModel => {
	const nth = counter();

	return {
		family: "canvas",
		type: "architecture",
		direction: "TD",
		boxes: [
			...ask(db, "getServices", Services).map((service) => {
				const box = boxOf(service.id, service.title ?? "", "service");

				if (service.icon !== undefined && service.icon !== null) {
					box.icon = service.icon;
				}

				return placed(box, service.in);
			}),
			...ask(db, "getJunctions", Junctions).map((junction) =>
				placed(boxOf(junction.id, "", "junction"), junction.in),
			),
		],
		groups: ask(db, "getGroups", ArchitectureGroups).map((group) =>
			groupOf(group.id, group.title ?? "", group.in),
		),
		arrows: ask(db, "getEdges", ArchitectureEdges).map((edge) => {
			const arrow = arrowOf(
				nth,
				[edge.lhsId, edge.rhsId],
				edge.title,
				"normal",
				[
					edge.lhsGroup === true ? "{group}" : "",
					edge.lhsInto === true ? "<" : "",
					"--",
					edge.rhsInto === true ? ">" : "",
					edge.rhsGroup === true ? "{group}" : "",
				].join(""),
			);

			arrow.sides = { from: edge.lhsDir, to: edge.rhsDir };

			return arrow;
		}),
	};
};

const Elements = Schema.Array(
	Schema.Struct({
		alias: Schema.String,
		// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the field Mermaid's c4 db names each element's macro by
		typeC4Shape: Text,
		label: Text,
		descr: Maybe(Text),
		techn: Maybe(Text),
		parentBoundary: Maybe(Schema.String),
	}),
);

const Boundaries = Schema.Array(
	Schema.Struct({ alias: Schema.String, label: Text, parentBoundary: Maybe(Schema.String) }),
);

const Rels = Schema.Array(
	Schema.Struct({ type: Schema.String, from: Schema.String, to: Schema.String, label: Text }),
);

/** The boundary every c4 element and boundary is in when the source puts it in none. */
const GLOBAL = "global";

const inBoundary = (parent: string | null | undefined): string | undefined =>
	parent === undefined || parent === null || parent === GLOBAL ? undefined : parent;

/** c4: elements as boxes, boundaries as groups, relations as arrows. */
const c4 = (db: Db): CanvasModel => {
	const nth = counter();

	return {
		family: "canvas",
		type: "c4",
		direction: "TD",
		boxes: ask(db, "getC4ShapeArray", Elements).map((element) => {
			const outline = element.typeC4Shape.text;
			const box = boxOf(element.alias, element.label.text, outline);
			const description = element.descr?.text ?? "";
			const technology = element.techn?.text ?? "";
			const group = inBoundary(element.parentBoundary);

			box.kind = outline.replace(/^external_/, "").replace(/_(db|queue)$/, "");

			if (outline.startsWith("external_")) {
				box.external = true;
			}

			if (description !== "") {
				box.second = decoded(description);
			}

			if (technology !== "") {
				box.lines = [decoded(technology)];
			}

			if (group !== undefined) {
				box.group = group;
			}

			return box;
		}),
		groups: ask(db, "getBoundaries", Boundaries).flatMap((boundary) =>
			boundary.alias === GLOBAL
				? []
				: [groupOf(boundary.alias, boundary.label.text, inBoundary(boundary.parentBoundary))],
		),
		arrows: ask(db, "getRels", Rels).map((rel) =>
			arrowOf(nth, [rel.from, rel.to], rel.label.text, "normal", rel.type),
		),
	};
};

/** A box-and-arrow diagram's model, read from its type's db. */
export const readCanvas = (type: string, db: Db): CanvasModel => {
	switch (type) {
		case "flowchart-v2":
		case "flowchart-elk":
		case "swimlane":
			return flow(type, db);
		case "classDiagram":
			return classes(db);
		case "stateDiagram":
			return states(db);
		case "er":
			return entities(db);
		case "architecture":
			return architecture(db);
		case "c4":
			return c4(db);
		default:
			throw new Error(`No canvas reader for the diagram type ${type}.`);
	}
};
