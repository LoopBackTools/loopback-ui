import type { Arrow, Box, Group } from "../model.ts";
import {
	block,
	BREAK,
	encoded,
	inQuotes,
	labelOf,
	quoted,
	quoteEnd,
	readsAs,
	replaced,
} from "./graph.ts";
import type { ArrowIn, Declared, GraphWriter, Span } from "./graph.ts";

/**
 * The flowchart writer, for flowchart, flowchart-elk and swimlane (whose lanes are subgraphs): a box
 * as `id["label"]` in its outline's brackets, an arrow as `from -->|label| to`, a group as a
 * `subgraph … end` block. It reads a statement the source has as Mermaid's lexer does, far enough to
 * find each box's label, each link and each link's label, so an edit replaces that span only.
 */

/** Each outline that has brackets of its own, by Mermaid's name for it: its opener and its closer. */
const BRACKETS = new Map<string, readonly [string, string]>([
	["squareRect", ["[", "]"]],
	["roundedRect", ["(", ")"]],
	["stadium", ["([", "])"]],
	["subroutine", ["[[", "]]"]],
	["cylinder", ["[(", ")]"]],
	["circle", ["((", "))"]],
	["doublecircle", ["(((", ")))"]],
	["ellipse", ["(-", "-)"]],
	["diamond", ["{", "}"]],
	["hexagon", ["{{", "}}"]],
	["lean_right", ["[/", "/]"]],
	["lean_left", ["[\\", String.raw`\]`]],
	["trapezoid", ["[/", String.raw`\]`]],
	["inv_trapezoid", ["[\\", "/]"]],
	["odd", [">", "]"]],
]);

/** The openers a box's label can follow, longest first, each with the closers that may end it. */
const OPENERS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
	["(((", [")))"]],
	["((", ["))"]],
	["([", ["])"]],
	["(-", ["-)"]],
	["(", [")"]],
	["[[", ["]]"]],
	["[(", [")]"]],
	["[/", ["/]", String.raw`\]`]],
	["[\\", [String.raw`\]`, "/]"]],
	["[", ["]"]],
	["{{", ["}}"]],
	["{", ["}"]],
	[">", ["]"]],
];

/** An icon box's outline, by the `form` its `@{}` gives. */
const FORMS = new Map([
	["icon", undefined],
	["iconSquare", "square"],
	["iconCircle", "circle"],
	["iconRounded", "rounded"],
]);

type Stroke = Arrow["stroke"];

/** A link's heads: what is at its start (`<`, `x`, `o`), and at its end (`>`, `x`, `o`). */
const HEADS = new Map<string, readonly [string, string]>([
	["arrow_point", ["", ">"]],
	["arrow_open", ["", ""]],
	["arrow_cross", ["", "x"]],
	["arrow_circle", ["", "o"]],
	["double_arrow_point", ["<", ">"]],
	["double_arrow_cross", ["x", "x"]],
	["double_arrow_circle", ["o", "o"]],
]);

/** The line between a link's heads, by stroke: what it starts with, and what it ends with when it has no head. */
const LINES: Readonly<Record<Stroke, readonly [string, string]>> = {
	normal: ["--", "-"],
	dotted: ["-.-", ""],
	thick: ["==", "="],
};

/** A link as one token, `-->`, `-.->`, `==>`, `<-->`, `~~~`, for an arrow's kind and stroke. */
const linkToken = (kind: string, stroke: Stroke): string | undefined => {
	if (kind === "invisible") {
		return "~~~";
	}

	const heads = HEADS.get(kind);

	if (heads === undefined) {
		return undefined;
	}

	const [line, open] = LINES[stroke];

	return `${heads[0]}${line}${heads[1] === "" ? open : heads[1]}`;
};

/** A link written round its text (`-- text -->`): the token before the text, and the one after it. */
const textTokens = (kind: string, stroke: Stroke): readonly [string, string] | undefined => {
	const heads = HEADS.get(kind);

	if (heads === undefined) {
		return undefined;
	}

	const end = heads[1];

	switch (stroke) {
		case "normal":
			return [`${heads[0]}--`, end === "" ? "---" : `--${end}`];
		case "thick":
			return [`${heads[0]}==`, end === "" ? "===" : `==${end}`];
		case "dotted":
			return [`${heads[0]}-.`, `.-${end}`];
	}
};

/** What a link reads as. */
interface Link {
	readonly kind: string;
	readonly stroke: Stroke;
}

/** The kind and stroke a link token reads as. */
const linkOf = (start: string, end: string): Link => {
	const whole = `${start}${end}`;

	if (whole.includes("~")) {
		return { kind: "invisible", stroke: "normal" };
	}

	const stroke: Stroke = whole.includes("=") ? "thick" : whole.includes(".") ? "dotted" : "normal";
	const left = /^[xo<]/.exec(start)?.[0] ?? "";
	const right = /[xo>]$/.exec(end)?.[0] ?? "";

	const kind =
		left === "<" && right === ">"
			? "double_arrow_point"
			: left === "x" && right === "x"
				? "double_arrow_cross"
				: left === "o" && right === "o"
					? "double_arrow_circle"
					: right === ">"
						? "arrow_point"
						: right === "x"
							? "arrow_cross"
							: right === "o"
								? "arrow_circle"
								: "arrow_open";

	return { kind, stroke };
};

/** A label in a statement: the span an edit replaces, what Mermaid reads there, and how it is written. */
interface LabelAt {
	readonly span: Span;
	readonly read: string;
	/** In `"…"`, so the span is what is inside the quotes (and inside a markdown string's backticks). */
	readonly quoted: boolean;
}

/** A box where a statement names it. */
interface NodeAt {
	readonly id: string;
	/** Where its id ends, and an added label goes. */
	readonly named: number;
	readonly end: number;
	readonly label: LabelAt | undefined;
	/** Its `@{ … }`, where it has one: the place just inside its closing brace. */
	readonly properties: { readonly last: number; readonly empty: boolean } | undefined;
}

/** A link between two runs of boxes, with its text where it has one. */
interface LinkAt {
	readonly kind: string;
	readonly stroke: Stroke;
	/** The token, or the two tokens round its text. */
	readonly tokens: ReadonlyArray<Span>;
	readonly label: LabelAt | undefined;
	/** Where its text is written: in `|…|` after the token, or between two tokens. */
	readonly form: "pipe" | "text" | "none";
	/** The `|…|`, spaces before it included, where it has one. */
	readonly pipe: Span | undefined;
	readonly end: number;
}

/** A statement of boxes and links: `a & b --> c -->|x| d`, a run of boxes either side of each link. */
interface Chain {
	readonly runs: ReadonlyArray<ReadonlyArray<NodeAt>>;
	readonly links: ReadonlyArray<LinkAt>;
}

const skipSpace = (text: string, from: number): number => {
	let at = from;

	while (at < text.length && /\s/.test(text.charAt(at))) {
		at += 1;
	}

	return at;
};

/** A label's text as Mermaid reads it: its quotes and a markdown string's backticks gone, trimmed. */
const labelAt = (text: string, from: number, to: number): LabelAt => {
	const raw = text.slice(from, to);
	const start = from + (raw.length - raw.trimStart().length);
	const stop = to - (raw.length - raw.trimEnd().length);

	if (text.charAt(start) === '"' && stop - start >= 2 && text.charAt(stop - 1) === '"') {
		const markdown =
			stop - start >= 4 && text.charAt(start + 1) === "`" && text.charAt(stop - 2) === "`";

		const span = markdown ? { from: start + 2, to: stop - 2 } : { from: start + 1, to: stop - 1 };

		return { span, read: encoded(text.slice(span.from, span.to).trim()), quoted: true };
	}

	return { span: { from: start, to: stop }, read: encoded(text.slice(start, stop)), quoted: false };
};

/** Where a box's id ends: at a space, a bracket, a `&`, a `:::` or the start of a link. */
const idEnd = (text: string, from: number): number => {
	let at = from;

	while (at < text.length) {
		const character = text.charAt(at);
		const after = text.charAt(at + 1);

		if (
			/[\s[\](){}<>&|;"@~=,`]/.test(character) ||
			(character === ":" && text.startsWith(":::", at)) ||
			(character === "-" && /[-.>]/.test(after)) ||
			(character === "." && after === "-")
		) {
			break;
		}

		at += 1;
	}

	return at;
};

/** The `}` that closes the `@{` at `from`, past any quoted string; or -1. */
const propertiesEnd = (text: string, from: number): number => {
	let at = from + 2;

	while (at < text.length) {
		const character = text.charAt(at);

		if (character === '"' || character === "'") {
			const closing = text.indexOf(character, at + 1);

			if (closing === -1) {
				return -1;
			}

			at = closing + 1;
			continue;
		}

		if (character === "}") {
			return at;
		}

		at += 1;
	}

	return -1;
};

/** The `label:` of an `@{ … }` from `from` to its `}` at `to`, where it gives one. */
const propertyLabel = (text: string, from: number, to: number): LabelAt | undefined => {
	const found = /(?:^|[{,\s])label\s*:\s*/.exec(text.slice(from, to));

	if (found === null) {
		return undefined;
	}

	const start = from + found.index + found[0].length;
	const quote = text.charAt(start);

	if (quote === '"') {
		const end = quoteEnd(text, start);

		return end === -1 ? undefined : labelAt(text, start, end);
	}

	if (quote === "'") {
		const end = text.indexOf("'", start + 1);

		return end === -1
			? undefined
			: {
					span: { from: start, to: end + 1 },
					read: encoded(text.slice(start + 1, end).trim()),
					quoted: false,
				};
	}

	const comma = text.indexOf(",", start);
	const stop = comma === -1 || comma > to ? to : comma;

	return labelAt(text, start, stop);
};

/** A box named at `from`, with its label, its `@{ … }` and its `:::name`, as the source writes them. */
const nodeAt = (text: string, from: number): NodeAt | undefined => {
	const named = idEnd(text, from);

	if (named === from) {
		return undefined;
	}

	const id = text.slice(from, named);
	let at = named;
	let label: LabelAt | undefined;
	let properties: NodeAt["properties"];

	if (text.startsWith("@{", at)) {
		const closing = propertiesEnd(text, at);

		if (closing === -1) {
			return undefined;
		}

		label = propertyLabel(text, at + 2, closing);

		let last = closing;

		while (last > at + 2 && /\s/.test(text.charAt(last - 1))) {
			last -= 1;
		}

		properties = { last, empty: last === at + 2 };
		at = closing + 1;
	} else {
		const opener = OPENERS.find(([open]) => text.startsWith(open, at));

		if (opener !== undefined) {
			const [open, closers] = opener;
			const start = at + open.length;
			const content = skipSpace(text, start);
			const quoteStop = text.charAt(content) === '"' ? quoteEnd(text, content) : start;

			if (quoteStop === -1) {
				return undefined;
			}

			const ends = closers
				.map((close) => [text.indexOf(close, quoteStop), close.length] as const)
				.filter(([found]) => found !== -1)
				.sort(([a], [b]) => a - b);

			const [closing, length] = ends[0] ?? [-1, 0];

			if (closing === -1) {
				return undefined;
			}

			label = labelAt(text, start, closing);
			at = closing + length;
		}
	}

	const classed = /^:::[\w-]+/.exec(text.slice(at));

	if (classed !== null) {
		at += classed[0].length;
	}

	return { id, named, end: at, label, properties };
};

/** A link token, with its edge id (`e1@`) where it has one. */
const LINK = /(?:[A-Za-z0-9_]+@)?([xo<]?--+[-xo>]|[xo<]?==+[=xo>]|[xo<]?-?\.+-[xo>]?|~~~+)/y;

/** The token that opens a link written round its text, and the one that closes it. */
const OPENING = /(?:[A-Za-z0-9_]+@)?([xo<]?--(?![->])|[xo<]?==(?![=>])|[xo<]?-\.(?![-.]))/y;

/** The token that closes a link written round its text, by the stroke its opening token gives. */
const CLOSINGS: Readonly<Record<Stroke, RegExp>> = {
	normal: /--+[-xo>]/g,
	thick: /==+[=xo>]/g,
	dotted: /\.+-[xo>]?/g,
};

/** The link at `from`: a token with its `|text|`, or a token, its text, and the token closing it. */
const linkAt = (text: string, from: number): LinkAt | undefined => {
	LINK.lastIndex = from;

	const whole = LINK.exec(text);

	if (whole !== null) {
		const token = { from: from + whole[0].length - (whole[1] ?? "").length, to: LINK.lastIndex };
		const read = linkOf(whole[1] ?? "", whole[1] ?? "");
		const pipeAt = skipSpace(text, token.to);

		if (text.charAt(pipeAt) === "|") {
			const content = skipSpace(text, pipeAt + 1);
			const after = text.charAt(content) === '"' ? quoteEnd(text, content) : pipeAt + 1;
			const closing = after === -1 ? -1 : text.indexOf("|", after);

			if (closing === -1) {
				return undefined;
			}

			return {
				...read,
				tokens: [token],
				label: labelAt(text, pipeAt + 1, closing),
				form: "pipe",
				pipe: { from: token.to, to: closing + 1 },
				end: closing + 1,
			};
		}

		return {
			...read,
			tokens: [token],
			label: undefined,
			form: "none",
			pipe: undefined,
			end: token.to,
		};
	}

	OPENING.lastIndex = from;

	const opening = OPENING.exec(text);

	if (opening === null) {
		return undefined;
	}

	const start = {
		from: from + opening[0].length - (opening[1] ?? "").length,
		to: OPENING.lastIndex,
	};

	const closingPattern = CLOSINGS[linkOf(opening[1] ?? "", "").stroke];
	const content = skipSpace(text, start.to);
	const after = text.charAt(content) === '"' ? quoteEnd(text, content) : start.to;

	if (after === -1) {
		return undefined;
	}

	closingPattern.lastIndex = after;

	const closing = closingPattern.exec(text);

	if (closing === null) {
		return undefined;
	}

	const end = { from: closing.index, to: closing.index + closing[0].length };

	return {
		...linkOf(opening[1] ?? "", closing[0]),
		tokens: [start, end],
		label: labelAt(text, start.to, end.from),
		form: "text",
		pipe: undefined,
		end: end.to,
	};
};

/** Statements no box or arrow comes from. */
const SKIPPED =
	/^(classDef|class|style|linkStyle|click|direction|accTitle|accDescr|callback|href|subgraph|end)(\s|:|$)/;

/** A statement of boxes and links, read as Mermaid's lexer reads it; or nothing, for any other. */
const chainOf = (text: string): Chain | undefined => {
	if (SKIPPED.test(text)) {
		return undefined;
	}

	const runs: Array<Array<NodeAt>> = [];
	const links: Array<LinkAt> = [];
	let run: Array<NodeAt> = [];
	let at = skipSpace(text, 0);

	for (;;) {
		const node = nodeAt(text, at);

		if (node === undefined) {
			return undefined;
		}

		run.push(node);
		at = skipSpace(text, node.end);

		if (text.charAt(at) === "&") {
			at = skipSpace(text, at + 1);
			continue;
		}

		runs.push(run);
		run = [];

		if (at >= text.length) {
			return { runs, links };
		}

		const link = linkAt(text, at);

		if (link === undefined) {
			return undefined;
		}

		links.push(link);
		at = skipSpace(text, link.end);
	}
};

/** The link a statement holds an arrow on, and whether that link holds other arrows too. */
const linkFor = (
	chain: Chain,
	arrow: ArrowIn,
): { readonly link: LinkAt; readonly shared: boolean } | undefined => {
	let seen = 0;

	for (const [index, link] of chain.links.entries()) {
		const starts = chain.runs[index] ?? [];
		const ends = chain.runs[index + 1] ?? [];

		for (const start of starts) {
			for (const end of ends) {
				if (start.id === arrow.from && end.id === arrow.to) {
					if (seen === (arrow.index ?? 0)) {
						return { link, shared: starts.length * ends.length > 1 };
					}

					seen += 1;
				}
			}
		}
	}

	return undefined;
};

/** Text Mermaid reads unquoted as it is: words, digits and plain punctuation, no brackets or quotes. */
const PLAIN = /^[\p{L}\p{N}](?:[\p{L}\p{N} _.,!?]*[\p{L}\p{N}_.!?])?$/u;

/** A label written into a span that held one: inside its quotes as it was, or plain, or quoted. */
const labelInto = (label: LabelAt, text: string): string =>
	label.quoted ? inQuotes(text) : PLAIN.test(text) ? text : quoted(text);

/**
 * A box's label put in place of the one a statement gives. Where only its name or only its second
 * line changes, only that part of a quoted label is replaced, so the source's own line break
 * (`<br/>`) and the lines after it stay as written.
 */
const relabelled = (text: string, label: LabelAt, box: Box): string => {
	const content = text.slice(label.span.from, label.span.to);
	const broken = /<br\s*\/?>/i.exec(content);
	const [name = "", ...rest] = label.read.split(BREAK);
	const second = rest.length === 0 ? undefined : rest.join("<br>");

	if (label.quoted && broken !== null) {
		const split = label.span.from + broken.index;
		const after = split + broken[0].length;

		if (box.second !== undefined && second === box.second) {
			return replaced(text, { from: label.span.from, to: split }, inQuotes(box.name));
		}

		if (name === box.name) {
			return box.second === undefined
				? replaced(text, { from: split, to: label.span.to }, "")
				: replaced(text, { from: after, to: label.span.to }, inQuotes(box.second));
		}
	}

	if (label.quoted && broken === null && name === box.name && box.second !== undefined) {
		const end = label.span.to;

		return replaced(text, { from: end, to: end }, `<br>${inQuotes(box.second)}`);
	}

	return replaced(text, label.span, labelInto(label, labelOf(box)));
};

/** A box's label in its outline: in its brackets, or in `@{}` with its outline's name. */
const outlined = (box: Box): string => {
	const brackets = BRACKETS.get(box.shape);

	if (box.icon !== undefined) {
		const form = FORMS.get(box.shape);

		return `@{ icon: ${quoted(box.icon)}${form === undefined ? "" : `, form: ${quoted(form)}`}, label: ${quoted(labelOf(box))} }`;
	}

	return brackets === undefined
		? `@{ shape: ${box.shape}, label: ${quoted(labelOf(box))} }`
		: `${brackets[0]}${quoted(labelOf(box))}${brackets[1]}`;
};

/** Mermaid's ids for a subgraph that gives only a title. */
const GENERATED = /^subGraph\d+$/;

const writeGroup = (group: Group, inside: ReadonlyArray<string>, indent: string): string => {
	const title = PLAIN.test(group.name) ? group.name : quoted(group.name);

	const open = GENERATED.test(group.id)
		? `subgraph ${quoted(group.name)}`
		: group.name === group.id
			? `subgraph ${group.id}`
			: `subgraph ${group.id} [${title}]`;

	return block(open, inside, "end", indent);
};

const writeArrow = (arrow: Arrow): string => {
	const token = linkToken(arrow.kind, arrow.stroke);

	if (token === undefined) {
		throw new Error(`A flowchart has no link for the arrow kind ${arrow.kind}.`);
	}

	const label =
		arrow.label === undefined
			? ""
			: `|${PLAIN.test(arrow.label) ? arrow.label : quoted(arrow.label)}|`;

	return `${arrow.from} ${token}${label} ${arrow.to}`;
};

/**
 * One statement for what it declares: a box as `id["label"]` (`[("label")]` for a cylinder, and
 * `@{ shape: name, label: "…" }` for an outline with no brackets of its own), its label always
 * quoted; an arrow as `from -->|label| to`, the label quoted where it is more than plain words; a
 * group as `subgraph id [Name]`, what is inside it, and `end`.
 */
export const writeStatement = (declared: Declared, indent: string): string => {
	switch (declared.kind) {
		case "box":
			return `${declared.box.id}${outlined(declared.box)}`;
		case "arrow":
			return writeArrow(declared.arrow);
		case "group":
			return writeGroup(declared.group, declared.inside ?? [], indent);
	}
};

/** A box named inside a subgraph, by its id. */
export const mention = (id: string): string => id;

export const labels = (text: string, id: string): boolean =>
	chainOf(text)?.runs.some((run) =>
		run.some((node) => node.id === id && node.label !== undefined),
	) ?? false;

/** Mermaid draws the label the last statement gives. */
export const labelledBy = "last";

export const relabelBox = (text: string, box: Box): string | undefined => {
	const nodes =
		chainOf(text)
			?.runs.flat()
			.filter((node) => node.id === box.id) ?? [];

	const labelled = nodes.filter((node) => node.label !== undefined).at(-1);

	if (labelled?.label !== undefined) {
		return readsAs(labelled.label.read, box) ? text : relabelled(text, labelled.label, box);
	}

	const [first] = nodes;

	if (first === undefined) {
		return undefined;
	}

	if (box.name === box.id && box.second === undefined) {
		return text;
	}

	if (first.properties !== undefined) {
		const at = first.properties.last;

		return replaced(
			text,
			{ from: at, to: at },
			`${first.properties.empty ? " " : ", "}label: ${quoted(labelOf(box))}`,
		);
	}

	return replaced(text, { from: first.named, to: first.named }, outlined(box));
};

export const relabelArrow = (
	text: string,
	arrow: ArrowIn,
	label: string | undefined,
): string | undefined => {
	const chain = chainOf(text);
	const found = chain === undefined ? undefined : linkFor(chain, arrow);

	if (found === undefined) {
		return undefined;
	}

	const { link } = found;

	if ((link.label?.read === "" ? undefined : link.label?.read) === label) {
		return text;
	}

	// One label for every arrow of an `&` list: changing it would change the others too.
	if (found.shared) {
		return undefined;
	}

	if (link.label === undefined || link.label.read === "") {
		if (label === undefined) {
			return text;
		}

		const [token] = link.tokens;

		return link.kind === "invisible" || token === undefined
			? undefined
			: replaced(
					text,
					{ from: token.to, to: link.pipe?.to ?? token.to },
					`|${PLAIN.test(label) ? label : quoted(label)}|`,
				);
	}

	if (label !== undefined) {
		return replaced(text, link.label.span, labelInto(link.label, label));
	}

	if (link.form === "pipe" && link.pipe !== undefined) {
		return replaced(text, link.pipe, "");
	}

	const [start] = link.tokens;
	const token = linkToken(link.kind, link.stroke);

	return start === undefined || token === undefined
		? undefined
		: replaced(text, { from: start.from, to: link.end }, token);
};

export const relabelGroup = (text: string, group: Group): string | undefined => {
	const opened = /^subgraph(\s+)(.*)$/s.exec(text);

	if (opened === null) {
		return undefined;
	}

	const rest = 8 + (opened[1] ?? "").length;
	const after = opened[2] ?? "";
	const bracket = /^([^\s[]+)(\s*)\[(.*)\]\s*$/s.exec(after);

	if (bracket !== null) {
		const open = rest + (bracket[1] ?? "").length + (bracket[2] ?? "").length + 1;
		const title = labelAt(text, open, open + (bracket[3] ?? "").length);

		return title.read === group.name
			? text
			: replaced(text, title.span, labelInto(title, group.name));
	}

	if (/^[^\s"]+$/.test(after) && !GENERATED.test(group.id)) {
		return group.name === after
			? text
			: replaced(
					text,
					{ from: text.length, to: text.length },
					` [${PLAIN.test(group.name) ? group.name : quoted(group.name)}]`,
				);
	}

	const title = labelAt(text, rest, text.length);

	return title.read === group.name
		? text
		: replaced(text, title.span, labelInto(title, group.name));
};

export const restroke = (text: string, arrow: ArrowIn, to: Arrow): string | undefined => {
	const chain = chainOf(text);
	const found = chain === undefined ? undefined : linkFor(chain, arrow);

	if (found === undefined) {
		return undefined;
	}

	const { link } = found;

	if (link.kind === to.kind && link.stroke === to.stroke) {
		return text;
	}

	if (found.shared) {
		return undefined;
	}

	const [start, end] = link.tokens;

	if (link.form === "text" && start !== undefined && end !== undefined) {
		const tokens = textTokens(to.kind, to.stroke);

		return tokens === undefined
			? undefined
			: replaced(replaced(text, end, tokens[1]), start, tokens[0]);
	}

	const token = linkToken(to.kind, to.stroke);

	return start === undefined ||
		token === undefined ||
		(to.kind === "invisible" && link.label !== undefined)
		? undefined
		: replaced(text, start, token);
};

/** The flowchart writer (flowchart, flowchart-elk and swimlane), as one object. */
export const flowWriter: GraphWriter = {
	writeStatement,
	mention,
	labels,
	labelledBy,
	relabelBox,
	relabelArrow,
	relabelGroup,
	restroke,
};
