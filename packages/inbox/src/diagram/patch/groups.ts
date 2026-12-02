import type { CanvasModel, Group } from "../model.ts";
import { statementsOf } from "../statements.ts";
import type { Statement } from "../statements.ts";
import { subgraphNamed } from "../write/flow.ts";
import { isDirection } from "../write/graph.ts";
import { FLOWCHARTS, REGION, removeBlock } from "./graph.ts";
import type { Canvas, Container } from "./graph.ts";
import { canvasIds, newId } from "./ids.ts";
import { copyStyles, outside } from "./naming.ts";
import { declaring, refuse, said } from "./text.ts";

/**
 * A canvas's groups, as patches change them (spec §4.3): a box moved into or out of a group, a new
 * group round boxes, a group taken away, each a change to the blocks that name them.
 */

/** A flowchart's subgraphs, in the order their blocks end, as Mermaid numbers `subGraphN`. */
export const subgraphOrder = (canvas: Canvas): Array<number> =>
	canvas.statements.flatMap((each) =>
		each.kind === "close" &&
		each.parent !== null &&
		canvas.statements[each.parent]?.declares.some((part) => part.kind === "group") === true
			? [each.parent]
			: [],
	);

/**
 * A flowchart subgraph that gives only its title takes `subGraphN` from its place among every
 * subgraph (in the order their blocks end), so a subgraph added or taken away before it would give
 * it another id, and perhaps one the source writes out for another. Each whose place changes keeps
 * its id, written out: `subgraph subGraph1 ["Billing Area"]`.
 */
export const keepSubgraphIds = (
	canvas: Canvas,
	before: ReadonlyArray<number>,
	after: ReadonlyArray<number | "new">,
): void => {
	if (!FLOWCHARTS.has(canvas.type)) {
		return;
	}

	for (const [rank, open] of before.entries()) {
		const statement = canvas.statements[open];
		const group = statement?.declares.find((part) => part.kind === "group");

		if (statement === undefined || group === undefined || !/^subGraph\d+$/.test(group.id)) {
			continue;
		}

		// Only a subgraph that gives a title alone has a number for an id.
		const named =
			after.indexOf(open) === rank
				? undefined
				: subgraphNamed(canvas.text.textOf(statement), group.id);

		if (named !== undefined) {
			canvas.text.replace(statement, named);
		}
	}
};

/** Where a moved statement goes out of its block: after the block it was in, at the top of the diagram. */
/**
 * Where a regroup put text that names boxes: its offset, the container it is in, the indent of
 * that container's lines, whether it went after a line (or before one, or at the end), and the
 * boxes it names.
 */
interface Landing {
	readonly at: number;
	readonly container: Container;
	readonly indent: string;
	readonly after: boolean;
	readonly boxes: ReadonlyArray<string>;
}

/** The boxes the statements of a span declare. */
const boxesIn = (canvas: Canvas, from: number, to: number): Array<string> =>
	canvas.statements.flatMap((each) =>
		each.from >= from && each.to <= to
			? each.declares.flatMap((part) => (part.kind === "box" ? [part.id] : []))
			: [],
	);

/** Where `putAtEnd` puts lines in a container: before its close, or at the source's end. */
const endLanding = (
	canvas: Canvas,
	container: Container,
	boxes: ReadonlyArray<string>,
): Landing => {
	const end = canvas.containerEnd(container);

	return {
		at: end === undefined ? canvas.text.source.length : canvas.text.lineStart(end.from),
		container,
		indent: canvas.indentIn(container),
		after: false,
		boxes,
	};
};

const moveOut = (canvas: Canvas, statement: Statement, to: Container): Landing => {
	// The statement's text, its block's lines with it where it opens one.
	const block = canvas.text.source.slice(statement.from, canvas.endOf(statement).to);
	const indent = canvas.text.indentOf(statement);

	if (statement.kind === "open") {
		removeBlock(canvas, statement);
	} else {
		canvas.text.remove(statement);
	}

	// Its lines as written, moved to the indent of where they go.
	const target =
		to.open === null ? canvas.text.indentOf(canvas.outermost(statement)) : canvas.indentIn(to);

	const lines = block
		.split("\n")
		.map((line, index) =>
			index === 0
				? `${target}${line}`
				: line.startsWith(indent)
					? `${target}${line.slice(indent.length)}`
					: line,
		)
		.join("\n");

	// The arrows it draws go with it, in order: its own, and those of its block.
	const last = canvas.endOf(statement);

	const arrows = canvas.statements
		.filter((each) => each.from >= statement.from && each.to <= last.to)
		.flatMap((each) => canvas.arrowsIn(each));

	const boxes = boxesIn(canvas, statement.from, last.to);

	if (to.open === null) {
		const anchor = canvas.endOf(canvas.outermost(statement));

		canvas.text.after(anchor, lines, { arrows });

		return {
			at: canvas.text.lineEnd(anchor.to),
			container: to,
			indent: target,
			after: true,
			boxes,
		};
	}

	canvas.putAtEnd(to, lines, { arrows });

	return endLanding(canvas, to, boxes);
};

/**
 * The lines that style a box, moved after its first mention where a regroup moved that mention past
 * them: Mermaid passes over a box it hasn't met, so a class or a style line that gave it its look
 * before would give it none (ruling U6-R12). Each goes, or loses the box's id where it lists others,
 * so a move back gives the box no second one. The answer is the lines that go whole.
 */
const keepLooks = (
	canvas: Canvas,
	landings: ReadonlyArray<Landing>,
	moved: ReadonlySet<Statement>,
): Array<Statement> => {
	const taken = new Map<Statement, Set<string>>();

	const gone = (each: Statement) =>
		[...moved].some(
			(statement) => statement.from <= each.from && each.to <= canvas.endOf(statement).to,
		);

	for (const id of new Set(landings.flatMap((each) => each.boxes))) {
		const all = statementsOf(canvas.text.map, { kind: "box", id }).filter(
			(each) => each.kind !== "close",
		);

		const [was] = all;
		const stays = all.find((each) => !gone(each));

		const landing = landings
			.filter((each) => each.boxes.includes(id))
			.sort((a, b) => a.at - b.at)[0];

		const now = Math.min(stays?.from ?? Infinity, landing?.at ?? Infinity);

		if (was === undefined || now <= was.from || now === Infinity) {
			continue;
		}

		const container =
			stays !== undefined && stays.from === now
				? canvas.placeOf(stays)
				: (landing?.container ?? { open: null });

		const block = outside(canvas, container);
		const land = block === undefined ? now : canvas.text.lineEnd(block.to);
		const lines = copyStyles(canvas, id, id, Infinity, land, { from: was.from, to: now, taken });

		if (lines.length === 0) {
			continue;
		}

		if (block !== undefined) {
			const indent = canvas.text.indentOf(canvas.outermost(block));

			canvas.text.after(block, lines.map((line) => `${indent}${line}`).join(canvas.text.eol));
		} else if (stays !== undefined && stays.from === now) {
			const indent = canvas.text.indentOf(stays);

			canvas.text.after(stays, lines.map((line) => `${indent}${line}`).join(canvas.text.eol));
		} else if (landing !== undefined) {
			const written = lines.map((line) => `${landing.indent}${line}`).join(canvas.text.eol);

			canvas.text.change(
				landing.at,
				landing.at,
				landing.after
					? `${canvas.text.eol}${written}`
					: landing.at === canvas.text.source.length && !canvas.text.source.endsWith("\n")
						? `${canvas.text.eol}${written}`
						: `${written}${canvas.text.eol}`,
			);
		}
	}

	const whole: Array<Statement> = [];

	for (const [statement, ids] of taken) {
		const listed = canvas.writer.listed(canvas.text.textOf(statement));
		const rest = listed?.ids.filter((each) => !ids.has(each)) ?? [];

		if (listed === undefined || rest.length === 0) {
			canvas.text.remove(statement);
			whole.push(statement);
		} else {
			canvas.text.change(
				statement.from + listed.span.from,
				statement.from + listed.span.to,
				rest.join(listed.separator),
			);
		}
	}

	return whole;
};

/** A line that styles a part by its id, or says what a click on it does. */
const NAMES_PART = /^(?:style|class|click)\s/;

/**
 * The flowchart groups a box moved from its group to `group` leaves with nothing in them, from the
 * one it was in outwards, by the statements that open them. A group stays that holds anything else, a
 * comment included, or that an arrow or a style names; one that held nothing before isn't left by
 * this move, so it stays too. A swimlane's lane stays, empty or not: it is the chart's own.
 */
const leftEmpty = (
	canvas: Canvas,
	id: string,
	group: string | undefined,
): ReadonlyArray<Statement> => {
	if (!FLOWCHARTS.has(canvas.type) || canvas.type === "swimlane") {
		return [];
	}

	const { boxes, groups, arrows } = canvas.model;
	const parentOf = (of: string) => groups.find((each) => each.id === of)?.parent;
	const kept = new Set<string>();

	for (let at = group; at !== undefined; at = parentOf(at)) {
		kept.add(at);
	}

	const gone = new Set<string>();
	const opens: Array<Statement> = [];

	for (let at = canvas.box(id).group; at !== undefined && !kept.has(at); at = parentOf(at)) {
		const of = at;
		const { open } = canvas.containerOf(of);
		const opening = open === null ? undefined : canvas.statements[open];

		const held =
			boxes.some((each) => each.group === of && each.id !== id) ||
			groups.some((each) => each.parent === of && !gone.has(each.id)) ||
			arrows.some((each) => each.from === of || each.to === of) ||
			canvas.inside({ open }).some((each) => each.kind === "comment") ||
			canvas.statements.some((each) => {
				const text = canvas.text.textOf(each);

				return NAMES_PART.test(text) && text.split(/[\s,]+/).includes(of);
			});

		if (held || opening === undefined || open === null || canvas.closeOf(open) === undefined) {
			break;
		}

		gone.add(of);
		opens.push(opening);
	}

	return opens;
};

/**
 * Takes away groups' lines: what opens and closes each, and its own direction. What else is in them
 * stays where it is (`staying`), or has been moved out already.
 */
const dropGroups = (
	canvas: Canvas,
	opens: ReadonlyArray<Statement>,
	{ staying }: { readonly staying: boolean },
): void => {
	const at = new Set(opens.map((each) => canvas.statements.indexOf(each)));
	const before = subgraphOrder(canvas);

	keepSubgraphIds(
		canvas,
		before,
		before.filter((each) => !at.has(each)),
	);

	for (const open of at) {
		const opening = canvas.statements[open];
		const close = canvas.closeOf(open);

		if (opening === undefined || close === undefined) {
			continue;
		}

		canvas.text.remove(opening);
		canvas.text.remove(close);

		for (const statement of canvas.inside({ open })) {
			if (isDirection(canvas.text.textOf(statement))) {
				canvas.text.remove(statement);
			} else if (staying && statement.kind !== "open" && statement.kind !== "close") {
				// What was in the block is at the top now, at its indent.
				const indent = canvas.text.indentOf(statement);
				const top = canvas.text.indentOf(canvas.outermost(statement));

				canvas.text.change(statement.from - indent.length, statement.from, top);
			}
		}
	}
};

/**
 * A box moved into a group, or out to the top (spec §4.3): every statement in another block that
 * declares it leaves that block (into the group it goes to where it is the box alone, else to the
 * top), what else such a statement declares keeps its group by a mention, and the group it goes
 * to gains a mention of it where nothing there declares it. A flowchart's group it leaves with
 * nothing in it goes (`leftEmpty`).
 */
export const regroup = (canvas: Canvas, id: string, group: string | undefined): void => {
	const box = canvas.box(id);

	if (canvas.type === "architecture") {
		const [statement] = statementsOf(canvas.text.map, { kind: "box", id });
		const { group: _group, ...rest } = box;

		const edited =
			statement === undefined
				? null
				: canvas.writer.editStatement(
						canvas.text.textOf(statement),
						{ kind: "box", box },
						{ kind: "box", box: group === undefined ? rest : { ...rest, group } },
					);

		if (statement === undefined || edited === null) {
			return refuse(`The box ${id} can't move group on the drawing.`);
		}

		canvas.text.replace(statement, edited);

		return;
	}

	if (canvas.type === "er") {
		return refuse("An er diagram has no groups.");
	}

	if (
		group !== undefined &&
		canvas.model.groups.some((each) => each.parent === group && REGION.test(each.id))
	) {
		return refuse("Put it in one of the state's regions.");
	}

	const empty = leftEmpty(canvas, id, group);

	// Out to the top, from groups that all go: their lines going leaves the box there.
	if (group === undefined && empty.length > 0 && empty.at(-1)?.parent === null) {
		const blocks = new Set(empty.map((each) => canvas.statements.indexOf(each)));

		const elsewhere = statementsOf(canvas.text.map, { kind: "box", id }).some(
			(each) => each.parent !== null && !blocks.has(each.parent),
		);

		if (!elsewhere) {
			dropGroups(canvas, empty, { staying: true });

			return;
		}
	}

	const to = canvas.containerOf(group);
	const mention = canvas.writer.mention(id);
	const moved = new Set<Statement>();
	const landings: Array<Landing> = [];
	let placed = false;

	for (const statement of statementsOf(canvas.text.map, { kind: "box", id })) {
		// A box a block names is in it; where a type names none (c4), its own statement moves, from
		// the top as from a block.
		const top = statement.parent === null;

		if (
			(top && (mention !== undefined || to.open === null)) ||
			statement.kind === "close" ||
			moved.has(statement)
		) {
			continue;
		}

		const here = statement.parent === null ? undefined : canvas.statements[statement.parent];
		const hereGroup = here?.declares.find((part) => part.kind === "group");
		const target = group === undefined ? undefined : (REGION.exec(group)?.[1] ?? group);

		// Already in the block it goes to.
		if (
			hereGroup !== undefined &&
			hereGroup.id === target &&
			(to.region === undefined || canvas.inside(to).includes(statement))
		) {
			placed = true;
			continue;
		}

		const alone = statement.declares.every((part) => part.kind === "box" && part.id === id);

		moved.add(statement);
		landings.push(moveOut(canvas, statement, alone && to.open !== null ? to : { open: null }));

		if (alone && to.open !== null) {
			placed = true;
		}

		// What else it declares stays where it is: by a mention in its group.
		for (const part of statement.declares) {
			if (part.kind !== "box" || part.id === id) {
				continue;
			}

			const other = canvas.box(part.id);
			const stays = canvas.containerOf(other.group);
			const still = canvas.inside(stays).some((each) => !moved.has(each) && declaring(each, part));

			if (other.group !== undefined && !still) {
				const name = canvas.writer.mention(part.id);

				if (name !== undefined) {
					landings.push(endLanding(canvas, stays, [part.id]));
					canvas.putAtEnd(stays, `${canvas.indentIn(stays)}${name}`);
				}
			}
		}
	}

	if (to.open !== null && !placed) {
		if (mention === undefined) {
			return refuse(`A ${canvas.type} box moves group with its own statement.`);
		}

		landings.push(endLanding(canvas, to, [id]));
		canvas.putAtEnd(to, `${canvas.indentIn(to)}${mention}`);
	}

	const styling = keepLooks(canvas, landings, moved);

	dropGroups(canvas, empty, { staying: false });

	// Mermaid refuses a class namespace, a c4 boundary or a state's region with nothing in it.
	if (canvas.emptied([...moved, ...styling])) {
		return refuse(
			`Moving ${said(box.name)} out would leave its group empty, which Mermaid refuses: ungroup it instead.`,
		);
	}
};

/**
 * A new group's id. A class diagram's namespace shows its id, so it is the name where Mermaid reads
 * the name as one and it is free; any other group's id is its name's slug, as a box's is.
 */
export const groupId = (
	type: string,
	model: CanvasModel,
	source: string,
	name: string,
	parent?: string,
): string => {
	const taken = canvasIds(model);

	if (type !== "classDiagram") {
		return newId(name, type, taken, source);
	}

	// A namespace in another is named by its path: `Billing.Retries`.
	const within = parent === undefined ? "" : `${parent}.`;

	if (/^[A-Za-z_]\w*$/.test(name) && !taken.includes(`${within}${name}`)) {
		return `${within}${name}`;
	}

	return `${within}${newId(
		name,
		type,
		taken.flatMap((id) => (id.startsWith(within) ? [id.slice(within.length)] : [])),
		source,
	)}`;
};

/** A new group's block round boxes that share a group, after the last statement of the group it is in. */
export const groupBoxes = (canvas: Canvas, ids: ReadonlyArray<string>, name: string): string => {
	const boxes = ids.map((id) => canvas.box(id));
	const parents = new Set(boxes.map((box) => box.group));

	if (boxes.length === 0 || parents.size !== 1) {
		return refuse("Group boxes that are in the same group.");
	}

	if (canvas.type === "er") {
		return refuse("An er diagram has no groups.");
	}

	const [parent] = parents;
	const id = groupId(canvas.type, canvas.model, canvas.text.source, name, parent);

	// A class namespace's own name is the last part of its id (`Billing.Retries`).
	const group: Group =
		parent === undefined
			? { id, name: canvas.type === "classDiagram" ? id : name }
			: { id, name: canvas.type === "classDiagram" ? id.slice(parent.length + 1) : name, parent };

	if (canvas.type === "architecture") {
		const lastGroup = canvas.statements
			.filter((each) => each.declares.some((part) => part.kind === "group"))
			.at(-1);

		const line = canvas.writer.writeStatement(
			{ kind: "group", group },
			canvas.indentIn({ open: null }),
		);

		if (lastGroup === undefined) {
			const header = canvas.statements.find((each) => each.kind === "header");

			if (header === undefined) {
				return refuse("The diagram has no header.");
			}

			canvas.text.after(header, line);
		} else {
			canvas.text.after(lastGroup, line);
		}

		for (const box of boxes) {
			const [statement] = statementsOf(canvas.text.map, { kind: "box", id: box.id });

			const edited =
				statement === undefined
					? null
					: canvas.writer.editStatement(
							canvas.text.textOf(statement),
							{ kind: "box", box },
							{ kind: "box", box: { ...box, group: id } },
						);

			if (statement === undefined || edited === null) {
				return refuse(`The box ${box.id} can't move group on the drawing.`);
			}

			canvas.text.replace(statement, edited);
		}

		return id;
	}

	// A class namespace in another is a block of its own at the top, named by its whole id
	// (`namespace Billing.Retries`): Mermaid keeps a class in the last namespace that names it, and
	// a namespace written inside another doesn't take the classes the outer one names.
	const container = canvas.type === "classDiagram" ? { open: null } : canvas.containerOf(parent);

	const indent = canvas.indentIn(container);
	let inside: Array<string>;

	if (canvas.type === "c4") {
		// A c4 element is declared in its boundary's block: its statements move into the new one.
		inside = boxes.flatMap((box) =>
			statementsOf(canvas.text.map, { kind: "box", id: box.id }).flatMap((statement) => {
				canvas.text.remove(statement);

				return [canvas.text.textOf(statement)];
			}),
		);
	} else {
		inside = boxes.map((box) => canvas.writer.mention(box.id) ?? box.id);
	}

	const before = subgraphOrder(canvas);
	const end = canvas.containerEnd(container);

	const after =
		end === undefined
			? [...before, "new" as const]
			: (() => {
					// The new block ends just before the block it is in, so it comes before that block in the order.
					const at = before.indexOf(container.open ?? -1);

					return at === -1
						? [...before, "new" as const]
						: [...before.slice(0, at), "new" as const, ...before.slice(at)];
				})();

	keepSubgraphIds(canvas, before, after);
	canvas.putAtEnd(
		container,
		canvas.writer.writeStatement({ kind: "group", group, inside }, indent),
	);

	return id;
};

export const ungroup = (canvas: Canvas, id: string): void => {
	const group = canvas.groupOf(id);

	if (
		REGION.test(id) ||
		canvas.model.groups.some((each) => each.parent === id && REGION.test(each.id))
	) {
		return refuse("A state with regions keeps its frame on the drawing.");
	}

	if (canvas.model.arrows.some((arrow) => arrow.from === id || arrow.to === id)) {
		return refuse(`Arrows join ${said(group.name)}, so it keeps its frame.`);
	}

	// Mermaid names a class namespace in another by its path (`Billing.Retries`), which keeps it there.
	const held =
		canvas.type === "classDiagram"
			? canvas.model.groups.find((each) => each.parent === id)
			: undefined;

	if (held !== undefined) {
		return refuse(
			`${said(group.name)} holds ${said(held.name)}, which can't leave it: ungroup ${said(held.name)} first.`,
		);
	}

	if (canvas.type === "architecture") {
		const [statement] = statementsOf(canvas.text.map, { kind: "group", id });

		if (statement === undefined) {
			return refuse(`No statement declares the group ${id}.`);
		}

		canvas.text.remove(statement);

		for (const box of canvas.model.boxes.filter((each) => each.group === id)) {
			const { group: _was, ...rest } = box;
			const moved = group.parent === undefined ? rest : { ...rest, group: group.parent };
			const [line] = statementsOf(canvas.text.map, { kind: "box", id: box.id });

			const edited =
				line === undefined
					? null
					: canvas.writer.editStatement(
							canvas.text.textOf(line),
							{ kind: "box", box },
							{ kind: "box", box: moved },
						);

			if (line === undefined || edited === null) {
				return refuse(`The box ${box.id} can't move group on the drawing.`);
			}

			canvas.text.replace(line, edited);
		}

		for (const child of canvas.model.groups.filter((each) => each.parent === id)) {
			const { parent: _was, ...rest } = child;
			const moved = group.parent === undefined ? rest : { ...rest, parent: group.parent };
			const [line] = statementsOf(canvas.text.map, { kind: "group", id: child.id });

			const edited =
				line === undefined
					? null
					: canvas.writer.editStatement(
							canvas.text.textOf(line),
							{ kind: "group", group: child },
							{ kind: "group", group: moved },
						);

			if (line === undefined || edited === null) {
				return refuse(`The group ${child.id} can't move on the drawing.`);
			}

			canvas.text.replace(line, edited);
		}

		return;
	}

	const { open } = canvas.containerOf(id);
	const opening = open === null ? undefined : canvas.statements[open];
	const close = open === null ? undefined : canvas.closeOf(open);

	if (opening === undefined || close === undefined) {
		return refuse(`The group ${id} has no block.`);
	}

	// A class's or an entity's block is a box, not a group.
	if (opening.declares.some((part) => part.kind === "box")) {
		return refuse(`The group ${id} is a box's block.`);
	}

	// A box another block names too would go to that block's group once this one's lines go.
	for (const box of canvas.model.boxes.filter((each) => each.group === id)) {
		const elsewhere = statementsOf(canvas.text.map, { kind: "box", id: box.id }).find(
			(each) => each.kind !== "close" && each.parent !== null && each.parent !== open,
		);

		const other = canvas.statements[elsewhere?.parent ?? -1]?.declares.find(
			(part) => part.kind === "group",
		);

		if (elsewhere !== undefined) {
			const there =
				other?.kind === "group"
					? (canvas.model.groups.find((each) => each.id === other.id)?.name ?? other.id)
					: "another group";

			return refuse(
				`Ungrouping ${said(group.name)} would put ${said(box.name)} in ${said(there)}: move ${said(box.name)} out of ${said(group.name)} first.`,
			);
		}
	}

	const before = subgraphOrder(canvas);

	keepSubgraphIds(
		canvas,
		before,
		before.filter((each) => each !== open),
	);
	canvas.text.remove(opening);
	canvas.text.remove(close);

	// The block's own direction goes with it.
	for (const statement of canvas.inside({ open })) {
		if (isDirection(canvas.text.textOf(statement))) {
			canvas.text.remove(statement);
		}
	}
};
