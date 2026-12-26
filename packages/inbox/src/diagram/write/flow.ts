import type { Arrow, Box, Group } from "../model.ts";
import { decodedSource } from "../read/db.ts";
import {
	applied,
	block,
	BREAK,
	classListed,
	firstNamed,
	indexOf,
	labelOf,
	readsAs,
	styleLineFor,
	writableId,
} from "./graph.ts";
import type { ArrowPiece, Declared, GraphWriter, Listed, NodePiece, Pieces } from "./graph.ts";
import { insideQuotes, quotedLabel, splice, Unwritable } from "./text.ts";
import type { Span } from "./text.ts";

/**
 * The flowchart writer, for flowchart, flowchart-elk and swimlane (whose lanes are subgraphs): a box
 * as `id["label"]` in its outline's brackets, an arrow as `from -->|label| to`, a group as a
 * `subgraph … end` block. It reads a statement the source has as Mermaid's lexer does, far enough to
 * find each box's label, each link and each link's label, so an edit replaces that span only.
 */

const TYPE = "flowchart";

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

/**
 * A link's length as Mermaid counts it: the token less its last character (and its first, where
 * both ends have heads), and of that, the dots of a dotted line, else its characters less one.
 * `-->` and `-.->` are 1, `--->` and `-..->` are 2.
 */
const lengthOf = (token: string): number => {
	const line =
		/^[xo<]/.test(token) && /[xo>]$/.test(token) ? token.slice(1, -1) : token.slice(0, -1);

	// A link token is ASCII: one character a code unit.
	const dots = line.split("").filter((character) => character === ".").length;

	return dots > 0 ? dots : Math.max(1, line.length - 1);
};

/** A link as one token for an arrow's kind and stroke, `length` long: `-->`, `-..->`, `==>`, `<-->`, `~~~`. */
const linkToken = (kind: string, stroke: Stroke, length: number): string => {
	if (kind === "invisible") {
		return "~".repeat(length + 2);
	}

	const heads = HEADS.get(kind);

	if (heads === undefined) {
		throw new Unwritable(`A ${TYPE} has no link for the arrow kind ${JSON.stringify(kind)}.`);
	}

	const [left, right] = heads;

	switch (stroke) {
		case "normal":
			return `${left}${"-".repeat(length + 1)}${right === "" ? "-" : right}`;
		case "thick":
			return `${left}${"=".repeat(length + 1)}${right === "" ? "=" : right}`;
		case "dotted":
			return `${left}-${".".repeat(length)}-${right}`;
	}
};

/** A link written round its text (`-- text -->`), `length` long: the token before the text, and the one after. */
const textTokens = (kind: string, stroke: Stroke, length: number): readonly [string, string] => {
	const heads = HEADS.get(kind);

	if (heads === undefined) {
		throw new Unwritable(
			`A ${TYPE} link written round its text can't be of the kind ${JSON.stringify(kind)}.`,
		);
	}

	const [left, right] = heads;

	switch (stroke) {
		case "normal":
			return [`${left}--`, `${"-".repeat(length + 1)}${right === "" ? "-" : right}`];
		case "thick":
			return [`${left}==`, `${"=".repeat(length + 1)}${right === "" ? "=" : right}`];
		case "dotted":
			return [`${left}-.`, `${".".repeat(length)}-${right}`];
	}
};

/** What a link reads as. */
interface Link {
	readonly kind: string;
	readonly stroke: Stroke;
}

/** The kind and stroke a link reads as, from the token it starts with and the one it ends with. */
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

/** A label in a statement: the span an edit replaces, the text as written there, and how it is written. */
interface LabelAt {
	readonly span: Span;
	/** The text as the source writes it, inside its quotes (and a markdown string's backticks), trimmed. */
	readonly written: string;
	/** In `"…"`, so the span is what is inside the quotes (and inside a markdown string's backticks). */
	readonly quoted: boolean;
	/** A markdown string's, so the span is inside its backticks. */
	readonly markdown: boolean;
	/** An `@{ label: … }`'s, which Mermaid reads as YAML, where a `\` starts an escape. */
	readonly yaml?: true;
}

/** A box where a statement names it. */
interface NodeAt {
	readonly id: string;
	/** Where its id starts. */
	readonly start: number;
	/** Where its id ends, and an added label goes. */
	readonly named: number;
	readonly end: number;
	readonly label: LabelAt | undefined;
	/** Its `@{ … }`, where it has one: the place just inside its closing brace, the whole of it, and what it gives. */
	readonly properties:
		| {
				readonly last: number;
				readonly empty: boolean;
				readonly span: Span;
				readonly given: ReadonlyArray<Property>;
		  }
		| undefined;
	/** Its outline's brackets, where it is written in them: the opener and the closer. */
	readonly brackets: { readonly open: Span; readonly close: Span } | undefined;
}

/** A link between two runs of boxes, with its text where it has one. */
interface LinkAt extends Link {
	/** Where it starts: at its edge id, where it has one. */
	readonly start: number;
	/** Its edge id (`e1` of `e1@-->`), and the span of `e1@`. */
	readonly id: { readonly name: string; readonly span: Span } | undefined;
	/** The token, or the two tokens round its text. */
	readonly tokens: ReadonlyArray<Span>;
	readonly label: LabelAt | undefined;
	/** Where its text is written: in `|…|` after the token, or between two tokens. */
	readonly form: "pipe" | "text" | "none";
	/** The `|…|`, spaces before it included, where it has one. */
	readonly pipe: Span | undefined;
	/** Its length, as Mermaid counts it from its (last) token. */
	readonly length: number;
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

/** The end of a `"…"` string that starts at `from`, past its closing quote; or -1 with none. */
const quoteEnd = (text: string, from: number): number => {
	const closing = text.indexOf('"', from + 1);

	return closing === -1 ? -1 : closing + 1;
};

/** The label between `from` and `to`: its span inside its quotes and a markdown string's backticks. */
const labelAt = (text: string, from: number, to: number): LabelAt => {
	const raw = text.slice(from, to);
	const start = from + (raw.length - raw.trimStart().length);
	const stop = to - (raw.length - raw.trimEnd().length);

	if (text.charAt(start) === '"' && stop - start >= 2 && text.charAt(stop - 1) === '"') {
		const markdown =
			stop - start >= 4 && text.charAt(start + 1) === "`" && text.charAt(stop - 2) === "`";

		const span = markdown ? { from: start + 2, to: stop - 2 } : { from: start + 1, to: stop - 1 };

		return { span, written: text.slice(span.from, span.to).trim(), quoted: true, markdown };
	}

	return {
		span: { from: start, to: stop },
		written: text.slice(start, stop),
		quoted: false,
		markdown: false,
	};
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

/** The `}` that closes the `@{` at `from`, past any string in double quotes, as Mermaid ends it; or -1. */
const propertiesEnd = (text: string, from: number): number => {
	let at = from + 2;

	while (at < text.length) {
		const character = text.charAt(at);

		if (character === "}") {
			return at;
		}

		if (character === '"') {
			at = quoteEnd(text, at);

			if (at === -1) {
				return -1;
			}
		} else {
			at += 1;
		}
	}

	return -1;
};

/** One `key: value` of an `@{ … }`: its key without quotes, and its value's span with them. */
interface Property {
	readonly key: string;
	readonly value: Span;
}

/**
 * A value of YAML that may hold a comma, at the start of a text: a string in double quotes, or in single
 * ones, where two stand for one, or a list in brackets.
 */
const YAML_VALUE = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|\[[^\]]*\])/;

/**
 * A key and its colon, in quotes or plain. After a plain one the colon ends the key only before a space
 * or at the end; one in quotes ends with them. The spaces before the colon come with a plain key, so that
 * each letter is read once, however many spaces there are and no colon after them.
 */
const PROPERTY_KEY =
	/^(?:("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')\s*:|([^\s,"'](?:[^,:]|:(?!\s|$))*):(?=\s|$))\s*/;

/** What an `@{ … }` gives from `from` to its `}` at `to`, in order, as YAML reads it: no key inside a value. */
const propertiesIn = (text: string, from: number, to: number): ReadonlyArray<Property> => {
	const found: Array<Property> = [];
	let at = from;

	while (at < to) {
		at += /^[\s,]*/.exec(text.slice(at, to))?.[0].length ?? 0;

		const key = PROPERTY_KEY.exec(text.slice(at, to));
		const start = at + (key?.[0].length ?? 0);
		const rest = text.slice(start, to);
		const whole = YAML_VALUE.exec(rest);
		const comma = rest.indexOf(",");

		const length =
			whole?.[0].length ?? (comma === -1 ? rest : rest.slice(0, comma)).trimEnd().length;

		if (key !== null) {
			found.push({
				key: key[1]?.slice(1, -1) ?? key[2]?.trimEnd() ?? "",
				value: { from: start, to: start + length },
			});
		}

		// Past the value, and whatever stands between it and the next comma.
		const next = text.indexOf(",", start + length);
		at = next === -1 || next > to ? to : next + 1;
	}

	return found;
};

/** The label an `@{ … }` gives, where it gives one. */
const propertyLabel = (text: string, properties: ReadonlyArray<Property>): LabelAt | undefined => {
	const span = properties.find(({ key }) => key === "label")?.value;

	if (span === undefined) {
		return undefined;
	}

	// In single quotes, all of it is written anew: its own escape is `''`, for one.
	return text.charAt(span.from) === "'"
		? {
				span,
				written: text
					.slice(span.from + 1, span.to - 1)
					.replaceAll("''", "'")
					.trim(),
				quoted: false,
				markdown: false,
				yaml: true,
			}
		: { ...labelAt(text, span.from, span.to), yaml: true };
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
	let brackets: NodeAt["brackets"];

	if (text.startsWith("@{", at)) {
		const closing = propertiesEnd(text, at);

		if (closing === -1) {
			return undefined;
		}

		const given = propertiesIn(text, at + 2, closing);
		label = propertyLabel(text, given);

		let last = closing;

		while (last > at + 2 && /\s/.test(text.charAt(last - 1))) {
			last -= 1;
		}

		properties = { last, empty: last === at + 2, span: { from: at, to: closing + 1 }, given };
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
			brackets = {
				open: { from: at, to: start },
				close: { from: closing, to: closing + length },
			};
			at = closing + length;
		}
	}

	const classed = /^:::[\w-]+/.exec(text.slice(at));

	if (classed !== null) {
		at += classed[0].length;
	}

	return { id, start: from, named, end: at, label, properties, brackets };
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

/** The edge id a link's token is written with (`e1@-->`), where it has one: its name, and the span of `e1@`. */
const edgeId = (whole: string, token: string, from: number): LinkAt["id"] => {
	const prefix = whole.slice(0, whole.length - token.length);

	return prefix === ""
		? undefined
		: { name: prefix.slice(0, -1), span: { from, to: from + prefix.length } };
};

/** The link at `from`: a token with its `|text|`, or a token, its text, and the token closing it. */
const linkAt = (text: string, from: number): LinkAt | undefined => {
	LINK.lastIndex = from;

	const whole = LINK.exec(text);

	if (whole !== null) {
		const written = whole[1] ?? "";
		const token = { from: from + whole[0].length - written.length, to: LINK.lastIndex };

		const read = {
			...linkOf(written, written),
			length: lengthOf(written),
			start: from,
			id: edgeId(whole[0], written, from),
		};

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

	const opened = opening[1] ?? "";
	const start = { from: from + opening[0].length - opened.length, to: OPENING.lastIndex };
	const id = edgeId(opening[0], opened, from);
	const closingPattern = CLOSINGS[linkOf(opened, "").stroke];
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
		...linkOf(opened, closing[0]),
		start: from,
		id,
		tokens: [start, end],
		label: labelAt(text, start.to, end.from),
		form: "text",
		pipe: undefined,
		length: lengthOf(closing[0]),
		end: end.to,
	};
};

/** Statements no box or arrow comes from. */
const SKIPPED =
	/^(classDef|class|style|linkStyle|click|direction|accTitle|accDescr|callback|href|subgraph|end)(\s|:|$)/;

/** A statement of boxes and links, read as Mermaid's lexer reads it; or nothing, for any other. */
const chainOf = (text: string): Chain | undefined => {
	let at = skipSpace(text, 0);

	if (SKIPPED.test(text.slice(at))) {
		return undefined;
	}

	const runs: Array<Array<NodeAt>> = [];
	const links: Array<LinkAt> = [];
	let run: Array<NodeAt> = [];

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
interface LinkFor {
	readonly link: LinkAt;
	readonly shared: boolean;
}

const linkFor = (chain: Chain, arrow: Arrow, index: number): LinkFor | undefined => {
	let seen = 0;

	for (const [at, link] of chain.links.entries()) {
		const starts = chain.runs[at] ?? [];
		const ends = chain.runs[at + 1] ?? [];

		for (const start of starts) {
			for (const end of ends) {
				if (start.id === arrow.from && end.id === arrow.to) {
					if (seen === index) {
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

/** Text a flowchart reads plain: plain, and no keyword of its grammar. */
const plain = (text: string): boolean => PLAIN.test(text) && text !== "end";

/**
 * A label's text for inside its quotes. A quoted label that starts with a backtick is read as a
 * markdown string (and refused where it doesn't end with one), so that first backtick goes as the
 * entity `#96;`, which Mermaid reads back as a backtick.
 */
const labelText = (label: string): string => {
	const text = insideQuotes(label, TYPE);

	return text.startsWith("`") ? `#96;${text.slice(1)}` : text;
};

const quoted = (label: string): string => `"${labelText(label)}"`;

/** A label for an `@{ label: "…" }`, which Mermaid reads as YAML: a backslash there goes as the entity `#92;`. */
const yamlQuoted = (label: string): string => quoted(label).replaceAll("\\", "#92;");

/** Text for inside a markdown string's backticks, where a backtick of its own would end it: as `#96;`. */
const markdownText = (text: string): string => insideQuotes(text, TYPE).replaceAll("`", "#96;");

/**
 * A label written into a span that held one: inside its quotes (or backticks) as it was, or plain,
 * or quoted. An `@{ label }` is YAML, which reads plain text as other values (`null`, `123`, `true`)
 * and treats a single-quoted string's escapes as its own: there the label is always in double quotes.
 */
const labelInto = (label: LabelAt, text: string): string => {
	if (label.yaml === true) {
		return label.quoted ? labelText(text).replaceAll("\\", "#92;") : yamlQuoted(text);
	}

	return label.markdown
		? markdownText(text)
		: label.quoted
			? labelText(text)
			: plain(text)
				? text
				: quoted(text);
};

/**
 * A box's label put in place of the one a statement gives. Where only its name or only its second
 * line changes, only that part of a quoted label is replaced, so the source's own line break
 * (`<br/>`) and the lines after it stay as written.
 */
const relabelled = (text: string, label: LabelAt, box: Box): string => {
	const content = text.slice(label.span.from, label.span.to);
	const broken = /<br\s*\/?>/i.exec(content);
	const [name = "", ...rest] = decodedSource(label.written).split(BREAK);
	const second = rest.length === 0 ? undefined : rest.join("<br>");

	// A part of a quoted label as its span writes it: in a markdown string's backticks, at the
	// label's start (where a backtick would open one), or after it; and in an `@{}`, a backslash as
	// YAML doesn't read it.
	const piece = (part: string, leading: boolean): string => {
		const put = label.markdown
			? markdownText(part)
			: leading
				? labelText(part)
				: insideQuotes(part, TYPE);

		return label.yaml === true ? put.replaceAll("\\", "#92;") : put;
	};

	if (label.quoted && broken !== null) {
		const split = label.span.from + broken.index;
		const after = split + broken[0].length;

		if (box.second !== undefined && second === box.second) {
			return splice(text, [{ from: label.span.from, to: split, text: piece(box.name, true) }]);
		}

		if (name === box.name) {
			return box.second === undefined
				? splice(text, [{ from: split, to: label.span.to, text: "" }])
				: splice(text, [{ from: after, to: label.span.to, text: piece(box.second, false) }]);
		}
	}

	if (label.quoted && broken === null && name === box.name && box.second !== undefined) {
		const end = label.span.to;

		return splice(text, [{ from: end, to: end, text: `<br>${piece(box.second, false)}` }]);
	}

	return splice(text, [{ ...label.span, text: labelInto(label, labelOf(box)) }]);
};

/** A box's label in its outline: in its brackets, or in `@{}` with its outline's name. */
const outlined = (box: Box): string => {
	if (box.icon !== undefined) {
		const form = FORMS.get(box.shape);

		return `@{ icon: ${quotedLabel(box.icon, TYPE)}${form === undefined ? "" : `, form: ${quotedLabel(form, TYPE)}`}, label: ${yamlQuoted(labelOf(box))} }`;
	}

	// An image box is drawn from its `img`, which the model doesn't hold.
	if (box.shape.startsWith("image")) {
		throw new Unwritable(
			`A ${TYPE} image box (${box.id}, ${box.shape}) can't be written: its picture's address is not in the model.`,
		);
	}

	const brackets = BRACKETS.get(box.shape);

	return brackets === undefined
		? `@{ shape: ${box.shape}, label: ${yamlQuoted(labelOf(box))} }`
		: `${brackets[0]}${quoted(labelOf(box))}${brackets[1]}`;
};

/** Mermaid's ids for a subgraph that gives only a title, numbered by its place among them all. */
const GENERATED = /^subGraph\d+$/;

/** A subgraph's title in brackets, plain where it can be. */
const titled = (name: string): string => `[${plain(name) ? name : quoted(name)}]`;

const writeGroup = (group: Group, inside: ReadonlyArray<string>, indent: string): string => {
	const id = writableId(group.id, TYPE);

	// A subgraph that gives only its title takes its id from it, so Mermaid's own id is written out.
	return block(
		group.name === group.id ? `subgraph ${id}` : `subgraph ${id} ${titled(group.name)}`,
		inside,
		"end",
		indent,
	);
};

const writeArrow = (arrow: Arrow): string => {
	const label =
		arrow.label === undefined ? "" : `|${plain(arrow.label) ? arrow.label : quoted(arrow.label)}|`;

	if (arrow.kind === "invisible" && label !== "") {
		throw new Unwritable(`A ${TYPE} invisible link (~~~) can't have a label.`);
	}

	return `${writableId(arrow.from, TYPE)} ${linkToken(arrow.kind, arrow.stroke, 1)}${label} ${writableId(arrow.to, TYPE)}`;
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
			return `${indent}${writableId(declared.box.id, TYPE)}${outlined(declared.box)}`;
		case "arrow":
			return `${indent}${writeArrow(declared.arrow)}`;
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

/**
 * Where a statement names each box and draws each arrow (`graph.ts`'s `Pieces`): each box where it
 * is named, and for each link an arrow from each box before it to each box after it, in the order
 * Mermaid adds them. A link's edge id is the one arrow's Mermaid gives it to: from the last box
 * before the link to the first after it.
 */
export const pieces = (text: string): Pieces | undefined => {
	const chain = chainOf(text);

	if (chain === undefined) {
		return undefined;
	}

	const nodes: Array<NodePiece> = [];

	const places = chain.runs.map((run) =>
		run.map((node) => {
			nodes.push({ id: node.id, span: { from: node.start, to: node.end } });

			return nodes.length - 1;
		}),
	);

	const arrows = chain.links.flatMap((link, at): Array<ArrowPiece> => {
		const starts = places[at] ?? [];
		const ends = places[at + 1] ?? [];
		const before = nodes[starts.at(-1) ?? -1]?.span.to ?? link.start;
		const after = nodes[ends[0] ?? -1]?.span.from ?? link.end;
		const span = { from: before, to: after };

		return starts.flatMap((from, start) =>
			ends.map((to, end): ArrowPiece => {
				const piece = { from, to, link: span, tail: { from: after, to: after } };

				if (link.id === undefined) {
					return piece;
				}

				return start === starts.length - 1 && end === 0
					? { ...piece, id: link.id }
					: { ...piece, otherId: link.id.span };
			}),
		);
	});

	return { nodes, arrows };
};

/** A box's text where a statement names it, as a statement of its own: as it is. */
export const alone = (node: string): ReadonlyArray<string> => [node];

/** A box as an arrow's end: its id. */
export const end = (id: string): string => writableId(id, TYPE);

/** The box a `style` or `click` line names, which goes with it. */
export const names = (text: string): string | undefined =>
	/^(?:style|click)\s/.test(text) ? firstNamed(text) : undefined;

/** The ids a `class a,b hot` line lists. */
export const listed = (text: string): Listed | undefined => classListed(text);

/** A `style` line for box `id`, written for box `to`. */
export const styledFor = (text: string, id: string, to: string): string | undefined =>
	styleLineFor(text, id, end(to));

/**
 * Whether a styling line styles its box: a `style` line makes a box Mermaid hasn't met, and a
 * `class` line passes over one.
 */
export const applies = (text: string, met: boolean): boolean => met || /^style\s/.test(text);

/** A flowchart's classes are in a box's own text, which a copy writes whole. */
export const classesOf = (): ReadonlyArray<string> => [];

/** A `class id name` line. */
export const classed = (id: string, name: string): string => `class ${end(id)} ${name}`;

/** The arrows a `linkStyle 0,2 …` line numbers, and the span of its numbers. */
export const linkStyleOf = (
	text: string,
): { readonly numbers: ReadonlyArray<number>; readonly span: Span } | undefined => {
	const found = /^(linkStyle\s+)([\d\s,]+?)(\s+\S)/d.exec(text);
	const span = found?.indices?.[2];

	return found === null || span === undefined
		? undefined
		: {
				numbers: (found[2] ?? "").split(",").map((each) => Number(each.trim())),
				span: { from: span[0], to: span[1] },
			};
};

/**
 * A subgraph's opening line with Mermaid's own id (`subGraph1`) written out before its title,
 * `subgraph subGraph1 ["Billing Area"]`, so it keeps that id wherever it comes among the
 * subgraphs; undefined where the line writes the id already.
 */
export const subgraphNamed = (text: string, id: string): string | undefined => {
	const title = /^subgraph\s+(.*)$/s.exec(text)?.[1]?.trim() ?? "";

	if (new RegExp(String.raw`^${id}(\s|\[|$)`).test(title)) {
		return undefined;
	}

	return `subgraph ${id} [${/^".*"$/s.test(title) ? title : `"${insideQuotes(title, TYPE)}"`}]`;
};

/**
 * A box's texts, as a copy of it writes them (each its whole text where a statement names it), with
 * its label written in where none of them gives one: in the last `@{…}` among them, else in
 * brackets on the last, as a label goes on a box's first mention. Mermaid then reads the copy's
 * label, outline, classes and properties from them as it reads the box's.
 */
export const withLabel = (texts: ReadonlyArray<string>, box: Box): Array<string> => {
	const nodes = texts.map((text) => chainOf(text)?.runs[0]?.[0]);

	if (nodes.some((node) => node?.label !== undefined)) {
		return [...texts];
	}

	const outlined = nodes.findLastIndex((node) => node?.properties !== undefined);
	const at = outlined === -1 ? texts.length - 1 : outlined;

	return texts.map((text, index) => (index === at ? (relabelBox(text, box) ?? text) : text));
};

/** The edge an `e1@{ … }` statement gives properties to (an `animate`, a `curve`): its id, where it is one. */
export const propertiesOf = (text: string): string | undefined => {
	const chain = chainOf(text);
	const [run] = chain?.runs ?? [];
	const [node] = run ?? [];

	return chain?.links.length === 0 && run?.length === 1 && node?.properties !== undefined
		? node.id
		: undefined;
};

/** The statement with a box's label as `box`'s: where it gives one, or else at its first mention. */
const relabelBox = (text: string, box: Box): string | null => {
	const nodes =
		chainOf(text)
			?.runs.flat()
			.filter((node) => node.id === box.id) ?? [];

	const labelled = nodes.filter((node) => node.label !== undefined).at(-1);

	if (labelled?.label !== undefined) {
		return readsAs(labelled.label.written, box) ? text : relabelled(text, labelled.label, box);
	}

	const [first] = nodes;

	if (first === undefined) {
		return null;
	}

	if (box.name === box.id && box.second === undefined) {
		return text;
	}

	if (first.properties !== undefined) {
		const at = first.properties.last;

		return splice(text, [
			{
				from: at,
				to: at,
				text: `${first.properties.empty ? " " : ", "}label: ${yamlQuoted(labelOf(box))}`,
			},
		]);
	}

	return splice(text, [{ from: first.named, to: first.named, text: outlined(box) }]);
};

/** Whether a box's mention gives it an outline (brackets, or an `@{ … }`), as a box's last one Mermaid draws it in. */
const outlining = (node: NodeAt): boolean =>
	node.brackets !== undefined || node.properties !== undefined;

/**
 * A label as a box's outline writes it, quotes and all: the one its mention gives, where it gives
 * one, kept as written where it is quoted, else the box's own. In an `@{ … }` (`yaml`), which
 * Mermaid reads as YAML, a backslash goes as the entity `#92;`; a YAML label's own escapes are
 * YAML's, so one with a backslash is written from the box's label instead.
 */
const outlineLabel = (label: LabelAt | undefined, box: Box, yaml: boolean): string => {
	if (label === undefined || (label.yaml === true && !yaml && label.written.includes("\\"))) {
		return yaml ? yamlQuoted(labelOf(box)) : quoted(labelOf(box));
	}

	if (label.quoted) {
		const written = yaml ? label.written.replaceAll("\\", "#92;") : label.written;

		return label.markdown ? `"\`${written}\`"` : `"${written}"`;
	}

	const text = decodedSource(label.written);

	return yaml ? yamlQuoted(text) : quoted(text);
};

/**
 * A statement with box `box.id` drawn in another outline, `outline` (its short name, as
 * `@{ shape: … }` takes it, and every name it goes by): at its last mention there that gives it
 * one, else its first. Its id, its label, its `:::name` and its `@{ … }`'s other properties stay as
 * written. An outline with brackets of its own is written in them, a label kept as written between
 * them; any other is an `@{ shape: … }`, or the `shape` of the `@{ … }` the mention has, where it
 * gives more than a shape and a label, which brackets can't carry. Mermaid takes no `:::name` after
 * an `@{ … }`: a mention with one keeps it, its brackets taken off, and `after` is a statement of
 * its own that gives the outline, to go on the line after it. Null where the statement doesn't
 * name the box.
 */
export const reoutlined = (
	text: string,
	box: Box,
	outline: { readonly id: string; readonly names: ReadonlyArray<string> },
): { readonly text: string; readonly after?: string } | null => {
	const nodes =
		chainOf(text)
			?.runs.flat()
			.filter((node) => node.id === box.id) ?? [];

	const node = nodes.findLast(outlining) ?? nodes[0];

	if (node === undefined) {
		return null;
	}

	const name = outline.names.find((each) => BRACKETS.has(each));
	const brackets = name === undefined ? undefined : BRACKETS.get(name);
	const { label } = node;
	const named = `@{ shape: ${outline.id}, label: ${outlineLabel(label, box, true)} }`;

	if (node.brackets !== undefined && brackets !== undefined) {
		const [open, close] = brackets;
		const kept = label === undefined || label.quoted || plain(label.written);

		return {
			text: splice(text, [
				{ ...node.brackets.open, text: open },
				...(kept ? [] : [{ ...label.span, text: quoted(decodedSource(label.written)) }]),
				{ ...node.brackets.close, text: close },
			]),
		};
	}

	if (node.properties !== undefined) {
		const { span, given } = node.properties;
		const more = given.some(({ key }) => key !== "shape" && key !== "label");

		if (brackets !== undefined && !more) {
			return {
				text: splice(text, [
					{ ...span, text: `${brackets[0]}${outlineLabel(label, box, false)}${brackets[1]}` },
				]),
			};
		}

		const drawnAs = given.find(({ key }) => key === "shape")?.value;

		if (drawnAs !== undefined) {
			return { text: splice(text, [{ ...drawnAs, text: outline.id }]) };
		}

		const inside = skipSpace(text, span.from + 2);

		return {
			text: node.properties.empty
				? splice(text, [{ ...span, text: `@{ shape: ${outline.id} }` }])
				: splice(text, [{ from: inside, to: inside, text: `shape: ${outline.id}, ` }]),
		};
	}

	if (brackets !== undefined) {
		return {
			text: splice(text, [
				{
					from: node.named,
					to: node.named,
					text: `${brackets[0]}${quoted(labelOf(box))}${brackets[1]}`,
				},
			]),
		};
	}

	const classed = text.startsWith(":::", node.brackets?.close.to ?? node.named);

	if (classed) {
		return {
			text:
				node.brackets === undefined
					? text
					: splice(text, [{ from: node.brackets.open.from, to: node.brackets.close.to, text: "" }]),
			after: `${end(box.id)}${named}`,
		};
	}

	return {
		text: splice(text, [
			{
				from: node.brackets?.open.from ?? node.named,
				to: node.brackets?.close.to ?? node.named,
				text: named,
			},
		]),
	};
};

/** Whether a statement draws box `id` in an outline of its own: brackets, or an `@{ … }`. */
export const outlines = (text: string, id: string): boolean =>
	chainOf(text)
		?.runs.flat()
		.some((node) => node.id === id && outlining(node)) ?? false;

/** The link an arrow is on in a statement, and whether other arrows are on it too. */
const linkIn = (text: string, arrow: Arrow, index: number): LinkFor | undefined => {
	const chain = chainOf(text);

	return chain === undefined ? undefined : linkFor(chain, arrow, index);
};

/** The label a link reads as, as Mermaid decodes it; none for an empty one. */
const labelRead = (link: LinkAt): string | undefined =>
	link.label === undefined || link.label.written === ""
		? undefined
		: decodedSource(link.label.written);

const relabelArrow = (text: string, link: LinkAt, label: string | undefined): string | null => {
	if (link.label === undefined || link.label.written === "") {
		if (label === undefined) {
			return text;
		}

		const [token] = link.tokens;

		if (link.kind === "invisible" || token === undefined) {
			return null;
		}

		return splice(text, [
			{
				from: token.to,
				to: link.pipe?.to ?? token.to,
				text: `|${plain(label) ? label : quoted(label)}|`,
			},
		]);
	}

	if (label !== undefined) {
		return splice(text, [{ ...link.label.span, text: labelInto(link.label, label) }]);
	}

	if (link.form === "pipe" && link.pipe !== undefined) {
		return splice(text, [{ ...link.pipe, text: "" }]);
	}

	const [start] = link.tokens;

	return start === undefined
		? null
		: splice(text, [
				{ from: start.from, to: link.end, text: linkToken(link.kind, link.stroke, link.length) },
			]);
};

/** The link's line and heads as `to`'s, at the length it had. */
const restroke = (text: string, link: LinkAt, to: Arrow): string | null => {
	if (link.kind === to.kind && link.stroke === to.stroke) {
		return text;
	}

	const [start, end] = link.tokens;

	if (start === undefined) {
		return null;
	}

	if (link.form === "text" && end !== undefined) {
		if (to.kind === "invisible") {
			return null;
		}

		const [opening, closing] = textTokens(to.kind, to.stroke, link.length);

		return splice(text, [
			{ ...start, text: opening },
			{ ...end, text: closing },
		]);
	}

	return to.kind === "invisible" && link.label !== undefined
		? null
		: splice(text, [{ ...start, text: linkToken(to.kind, to.stroke, link.length) }]);
};

const relabelGroup = (text: string, group: Group): string | null => {
	const opened = /^(\s*subgraph\s+)(.*)$/s.exec(text);

	if (opened === null) {
		return null;
	}

	const rest = (opened[1] ?? "").length;
	const after = opened[2] ?? "";
	const bracket = /^([^\s[]+)(\s*)\[(.*)\]\s*$/s.exec(after);

	if (bracket !== null) {
		const open = rest + (bracket[1] ?? "").length + (bracket[2] ?? "").length + 1;
		const title = labelAt(text, open, open + (bracket[3] ?? "").length);

		return decodedSource(title.written) === group.name
			? text
			: splice(text, [{ ...title.span, text: labelInto(title, group.name) }]);
	}

	if (!GENERATED.test(group.id)) {
		// `subgraph billing`: its id is its name, and a name of its own goes in brackets after it.
		return group.name === group.id
			? text
			: splice(text, [{ from: text.length, to: text.length, text: ` ${titled(group.name)}` }]);
	}

	// A subgraph that gives only its title: Mermaid takes a title with no space in it for the id, so
	// such a title is written with Mermaid's own id before it, which keeps the group's id.
	const title = labelAt(text, rest, text.length);

	if (decodedSource(title.written) === group.name) {
		return text;
	}

	return /\s/.test(group.name.trim())
		? splice(text, [{ ...title.span, text: labelInto(title, group.name) }])
		: splice(text, [{ from: rest, to: text.length, text: `${group.id} ${titled(group.name)}` }]);
};

/**
 * An edit to a statement the source has, changing only the spans it edits: a box's label, an
 * arrow's label, its line and heads (at the length it had), a subgraph's title. The rest stays as
 * written: a `:::name`, an `@{}`'s other properties, an edge's id, its `|…|` or `-- … -->` form.
 */
export const editStatement = (text: string, was: Declared, now: Declared): string | null => {
	if (was.kind === "box" && now.kind === "box") {
		const { box: before } = was;
		const { box: after } = now;

		if (
			before.id !== after.id ||
			before.shape !== after.shape ||
			before.icon !== after.icon ||
			before.group !== after.group ||
			before.lines.join("\n") !== after.lines.join("\n")
		) {
			return null;
		}

		return before.name === after.name && before.second === after.second
			? text
			: relabelBox(text, after);
	}

	if (was.kind === "arrow" && now.kind === "arrow") {
		const { arrow: before } = was;
		const { arrow: after } = now;
		const index = indexOf(was);
		const found = linkIn(text, before, index);

		if (found === undefined || before.from !== after.from || before.to !== after.to) {
			return null;
		}

		const { link } = found;

		if (
			labelRead(link) === after.label &&
			link.kind === after.kind &&
			link.stroke === after.stroke
		) {
			return text;
		}

		// One label and one line for every arrow of an `&` list: changing them would change the others.
		if (found.shared) {
			return null;
		}

		return applied(text, [
			(statement) =>
				labelRead(link) === after.label ? statement : relabelArrow(statement, link, after.label),
			(statement) => {
				const again = linkIn(statement, before, index);

				return again === undefined ? null : restroke(statement, again.link, after);
			},
		]);
	}

	if (was.kind === "group" && now.kind === "group") {
		if (was.group.id !== now.group.id || was.group.parent !== now.group.parent) {
			return null;
		}

		return was.group.name === now.group.name ? text : relabelGroup(text, now.group);
	}

	return null;
};

/** The flowchart writer (flowchart, flowchart-elk and swimlane), as one object. */
export const flowWriter: GraphWriter = {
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
