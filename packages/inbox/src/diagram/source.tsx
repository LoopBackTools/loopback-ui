import { defaultKeymap } from "@codemirror/commands";
import {
	codeFolding,
	foldedRanges,
	foldEffect,
	foldKeymap,
	foldService,
	unfoldEffect,
} from "@codemirror/language";
import {
	Annotation,
	Compartment,
	EditorState,
	Prec,
	RangeSet,
	StateEffect,
	StateField,
	Text,
	Transaction,
} from "@codemirror/state";
import type { Extension, Range } from "@codemirror/state";
import {
	Decoration,
	EditorView,
	gutter,
	GutterMarker,
	gutterLineClass,
	highlightSpecialChars,
	keymap,
	lineNumbers,
	MatchDecorator,
	ViewPlugin,
	WidgetType,
} from "@codemirror/view";
import type { BlockInfo, DecorationSet, PluginValue, ViewUpdate } from "@codemirror/view";
import {
	diagramPositionsLines,
	isDiagramPositionLine,
	isDiagramSidesLine,
	MAX_ASK_BYTES,
	MAX_EDIT_INSERT_BYTES,
} from "@loopbacktools/client";
import { X } from "@phosphor-icons/react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { isNumber, isString } from "../guards.ts";
import { STANDS_FOR_ATTRIBUTE } from "../hast.ts";
import { personTone } from "../people.tsx";
import { codePoint, markedText, UNSEEN } from "../unseen.tsx";
import { TOGETHER } from "../sight.ts";
import { parsed } from "./mermaid.ts";
import type { LinePin } from "./pins.tsx";
import { partsAt, statementMap, statementsOf } from "./statements.ts";
import type { Part, StatementMap } from "./statements.ts";
import { changesBetween } from "./working.ts";
import type { Author, WorkingDocument } from "./working.ts";

/**
 * The source panel (spec §7.2): a diagram's Mermaid source in CodeMirror, beside its drawing. It reads
 * the diagram's working document (`working.ts`), so what is typed in it is an edit of the working
 * source, as a drawing edit is, with one history for both; a drawing edit, the room's and an Undo
 * show in it as they land. It is set as the inbox's code is: its sans at 14px on 20px lines, numbered
 * in a 52-wide gutter, long lines wrapped, and no syntax colours.
 */

// ---------------------------------------------------------------------------------------------
// What Mermaid made of the source, 300 ms after the last key.
// ---------------------------------------------------------------------------------------------

/** Spec §4.7: Mermaid parses what is typed 300 ms after the last key. */
const SETTLE_MS = 300;

/** Mermaid's refusal of a source: the source's line it names, where it names one, and its words. */
export interface Refusal {
	readonly line: number | null;
	readonly message: string;
}

/**
 * What Mermaid made of a source once typing paused: its refusal, or none; the last source it took,
 * this one or one before it, which the drawing shows; and once it is built, the statement map of
 * `source`, through which a selection follows between the drawing and the panel.
 */
export interface Settled {
	readonly source: string;
	readonly error: Refusal | null;
	readonly good: string | undefined;
	readonly map: StatementMap | undefined;
}

/** A `%%` comment line and a blank one, as Mermaid's own preprocessing finds them. */
const COMMENT = /^[ \t]*%%(?!\{)./;
const BLANK = /^\s*$/;

/**
 * The line of `source` Mermaid means by a line it names in a refusal. Mermaid counts the lines of
 * the text it parses, which is the source less its front matter, less each `%%` comment line with
 * the blank lines just before it, less a directive's text (its line stays), and less the blank lines
 * that then begin it.
 */
export const sourceLine = (source: string, line: number): number | undefined => {
	const lines = source.split("\n");

	const close =
		lines[0]?.trim() === "---"
			? lines.findIndex((text, index) => index > 0 && text.trim() === "---")
			: -1;

	const kept: Array<number> = [];
	let blanks: Array<number> = [];

	for (let index = close + 1; index < lines.length; index += 1) {
		let text = lines[index] ?? "";
		const number = index + 1;

		if (COMMENT.test(text)) {
			blanks = [];
			continue;
		}

		// A directive's text goes, over as many lines as it runs; what is around it stays on its line.
		const directive = text.indexOf("%%{");

		if (directive !== -1) {
			let end = index;
			let rest = text.slice(directive);

			while (!rest.includes("}%%") && end + 1 < lines.length) {
				end += 1;
				rest = lines[end] ?? "";
			}

			const after = rest.includes("}%%") ? rest.slice(rest.indexOf("}%%") + 3) : "";
			text = `${text.slice(0, directive)}${after}`;
			index = end;
		}

		if (BLANK.test(text)) {
			blanks.push(number);
			continue;
		}

		// The blank lines it starts with go.
		if (kept.length > 0) {
			kept.push(...blanks);
		}

		kept.push(number);
		blanks = [];
	}

	return kept[line - 1];
};

/** Mermaid's refusal, its line counted as the panel numbers the source, its words saying so too. */
const refusalIn = (source: string, refused: Refusal): Refusal => {
	const line = refused.line === null ? undefined : sourceLine(source, refused.line);

	return line === undefined
		? { line: null, message: refused.message }
		: {
				line,
				message: refused.message.replace(/(error on line )\d+/, `$1${line}`),
			};
};

/**
 * What Mermaid makes of a source, as typing pauses: parsed at once the first time, then 300 ms after
 * each change, the last one only. A refusal is known as soon as the parse answers; the statement map
 * follows it, since it parses each statement alone.
 */
export const useSettled = (source: string): Settled | undefined => {
	const [settled, setSettled] = useState<Settled | undefined>(undefined);
	const first = useRef(true);
	// The last source Mermaid took whole, its map included: what the drawing falls back on.
	const good = useRef<string | undefined>(undefined);

	useEffect(() => {
		let current = true;

		const refused = (refusal: Refusal) => {
			if (current) {
				setSettled({
					source,
					error: refusalIn(source, refusal),
					good: good.current,
					map: undefined,
				});
			}
		};

		const run = async () => {
			const answer = await parsed(source, () => undefined);

			if (!answer.ok) {
				refused(answer);

				return;
			}

			if (!current) {
				return;
			}

			setSettled({ source, error: null, good: source, map: undefined });
			const map = await statementMap(source, answer.type);

			if (map.refused !== undefined) {
				refused(map.refused);

				return;
			}

			good.current = source;

			if (current) {
				setSettled({ source, error: null, good: source, map });
			}
		};

		const settle = () => {
			run().catch(() => {
				// Mermaid didn't answer (its chunk didn't load): the next change asks again.
			});
		};

		if (first.current) {
			first.current = false;
			settle();

			return () => {
				current = false;
			};
		}

		const timer = setTimeout(settle, SETTLE_MS);

		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [source]);

	return settled;
};

// ---------------------------------------------------------------------------------------------
// Whether the panel is open.
// ---------------------------------------------------------------------------------------------

const OPEN_KEY = "loopback.diagram.source";

/** Whether the person left the panel open on this device; closed where storage can't say. */
const keptOpen = (): boolean => {
	try {
		return localStorage.getItem(OPEN_KEY) === "open";
	} catch {
		return false;
	}
};

/**
 * Whether the source panel is open, and the way to open or close it (the rail's Source, its ×, and
 * S). It opens at first where the source is the only editor: the types the source alone edits, and a
 * diagram Mermaid can't parse (`only`). Elsewhere it is one press of S away, as the person last left
 * it on this device. Every choice is kept; `undefined` while the diagram's type isn't known yet.
 */
export const useSourceOpen = (only: boolean | undefined) => {
	const [choice, setChoice] = useState<boolean | undefined>(undefined);
	const [stored] = useState(keptOpen);
	const open = choice ?? (only === undefined ? false : only || stored);

	const toggle = () => {
		const next = !open;
		setChoice(next);

		try {
			localStorage.setItem(OPEN_KEY, next ? "open" : "closed");
		} catch {
			// Kept for this view only.
		}
	};

	return [open, toggle] as const;
};

// ---------------------------------------------------------------------------------------------
// The editor's parts.
// ---------------------------------------------------------------------------------------------

/** Lines end only at `\n`, as the working document's do, so every offset is the room's. */
const LINES = EditorState.lineSeparator.of("\n");

/** A change the panel made to follow the working document: not the person typing. */
const Followed = Annotation.define<boolean>();

const bytesOf = (text: string): number => new TextEncoder().encode(text).length;

/** The room's caps, checked before a typed change goes (spec §7.2, §11.2). */
const PASTE_WORDS = "Paste at most 32 KiB at a time.";
const SIZE_WORDS = "A diagram's source holds at most 256 KiB.";

/** Why a typed change can't go, in the panel's words, or `null` while it can. */
const capOf = (transaction: Transaction): string | null => {
	let inserted = 0;

	transaction.changes.iterChanges((_fromA, _toA, _fromB, _toB, text) => {
		inserted += bytesOf(text.toString());
	});

	if (inserted > MAX_EDIT_INSERT_BYTES) {
		return PASTE_WORDS;
	}

	// UTF-8 takes at most three bytes for each UTF-16 unit: a shorter source is under the cap.
	return transaction.newDoc.length * 3 > MAX_ASK_BYTES &&
		bytesOf(transaction.newDoc.toString()) > MAX_ASK_BYTES
		? SIZE_WORDS
		: null;
};

// The `positions` block (spec §4.6), folded to one chip.

interface Positions {
	readonly from: number;
	readonly to: number;
	readonly count: number;
}

/**
 * How a box's line starts where its id is written as an id is: as it is, or quoted with no blank and
 * no escape in it. The contract reads any quoted words as an id; the panel folds none that could be a
 * sentence, which only ever shows more.
 */
const PLAIN_ID = /^ {2}(?:[A-Za-z0-9_-]+|"[^\s"\\]+"):/;

/**
 * Where the front matter's `positions` block is, from its `positions:` line to its last line, and how
 * many boxes it places: the block the contract takes out of what the agent reads, where the contract
 * says it is, and only while every line in it is a box's or a line's sides in a form the inbox
 * writes. A block holding anything else isn't folded at all, so nothing the agent reads sits behind
 * the chip.
 */
const positionsIn = (doc: Text): Positions | undefined => {
	const block = diagramPositionsLines(doc.toString());

	if (block === undefined) {
		return undefined;
	}

	let last = block.head;
	let boxes = 0;

	for (let number = block.head + 1; number < block.stop; number += 1) {
		const { text } = doc.line(number);

		if (text.trim() === "") {
			continue;
		}

		if (isDiagramPositionLine(text) && PLAIN_ID.test(text)) {
			boxes += 1;
		} else if (!isDiagramSidesLine(text)) {
			return undefined;
		}

		last = number;
	}

	return last === block.head
		? undefined
		: { from: doc.line(block.head).from, to: doc.line(last).to, count: boxes };
};

/** The chip `positions` folds to: "› positions · 7 boxes", a button that unfolds it. */
const chipFor = (count: number, onclick: (event: Event) => void): HTMLElement => {
	const chip = document.createElement("button");
	chip.type = "button";
	chip.setAttribute("aria-expanded", "false");
	chip.className =
		"mx-0.5 inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md border border-(--loopback-lines-edge,var(--color-kumo-hairline)) px-2 align-middle text-[14px] leading-5 text-kumo-subtle hover:text-kumo-default";

	const caret = document.createElement("span");
	caret.setAttribute("aria-hidden", "true");
	caret.textContent = "›";
	chip.append(caret, `positions · ${count} ${count === 1 ? "box" : "boxes"}`);
	chip.addEventListener("click", onclick);

	return chip;
};

const FOLDING: Extension = [
	foldService.of((state, lineStart) => {
		const block = positionsIn(state.doc);

		return block !== undefined && block.from === lineStart
			? { from: block.from, to: block.to }
			: null;
	}),
	codeFolding({
		preparePlaceholder: (state, range) => {
			const block = positionsIn(state.doc);

			return block !== undefined && block.from === range.from ? block.count : 0;
		},
		placeholderDOM: (_view, onclick, prepared) =>
			chipFor(isNumber(prepared) ? prepared : 0, onclick),
	}),
];

/** Whether `positions` is folded. It is the only thing the panel folds. */
const folded = (state: EditorState): boolean => foldedRanges(state).size > 0;

/** `positions` folded, whole, unless it is already; nothing where there is none. */
const foldPositions = (view: EditorView): void => {
	const block = positionsIn(view.state.doc);

	if (block === undefined) {
		return;
	}

	const effects: Array<StateEffect<unknown>> = [];
	let whole = false;

	foldedRanges(view.state).between(block.from, block.to, (from, to) => {
		if (from === block.from && to === block.to) {
			whole = true;
		} else {
			effects.push(unfoldEffect.of({ from, to }));
		}
	});

	if (!whole) {
		effects.push(foldEffect.of({ from: block.from, to: block.to }));
	}

	if (effects.length > 0) {
		view.dispatch({ effects });
	}
};

/** Enter with the caret at the chip unfolds `positions`, and breaks no line. */
const unfoldAtCaret = (view: EditorView): boolean => {
	const { head } = view.state.selection.main;
	let found: { from: number; to: number } | undefined;

	foldedRanges(view.state).between(head, head, (from, to) => {
		if (from === head || to === head) {
			found = { from, to };
		}
	});

	if (found === undefined) {
		return false;
	}

	view.dispatch({ effects: unfoldEffect.of(found) });

	return true;
};

// The marks on lines: the statement selected, and the line Mermaid refused.

const showStatements = StateEffect.define<ReadonlyArray<number>>();
const showError = StateEffect.define<number | null>();

/** Line marks on lines by number, in `doc`, with `className`. */
const lineMarks = (doc: Text, lines: ReadonlyArray<number>, className: string): DecorationSet => {
	const mark = Decoration.line({ class: className });

	const starts = [...new Set(lines)]
		.filter((line) => line >= 1 && line <= doc.lines)
		.sort((a, b) => a - b)
		.map((line) => mark.range(doc.line(line).from));

	return Decoration.set(starts);
};

const statementLines = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(marks, transaction) {
		let next = marks.map(transaction.changes);

		for (const effect of transaction.effects) {
			if (effect.is(showStatements)) {
				next = lineMarks(transaction.newDoc, effect.value, "cm-statement");
			}
		}

		return next;
	},
	provide: (field) => EditorView.decorations.from(field),
});

const errorLine = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(marks, transaction) {
		let next = marks.map(transaction.changes);

		for (const effect of transaction.effects) {
			if (effect.is(showError)) {
				next = lineMarks(
					transaction.newDoc,
					effect.value === null ? [] : [effect.value],
					"cm-error",
				);
			}
		}

		return next;
	},
	provide: (field) => EditorView.decorations.from(field),
});

/** A class on a line's gutter cells, its number's among them, as on the line itself. */
class LineClass extends GutterMarker {
	override readonly elementClass: string;

	constructor(elementClass: string) {
		super();
		this.elementClass = elementClass;
	}
}

const STATEMENT_CELL = new LineClass("cm-statement");
const ERROR_CELL = new LineClass("cm-error");

const lineCells = gutterLineClass.compute([statementLines, errorLine], (state) => {
	const cells: Array<Range<GutterMarker>> = [];

	for (const [field, cell] of [
		[statementLines, STATEMENT_CELL],
		[errorLine, ERROR_CELL],
	] as const) {
		state.field(field).between(0, state.doc.length, (from) => {
			cells.push(cell.range(from));
		});
	}

	return RangeSet.of(cells, true);
});

// The notes' pins, each at the right of its first line (spec §7.3, d1).

const showPins = StateEffect.define<ReadonlyArray<LinePin>>();

/** A note's pin on a line: its number, in its author's colours; pressing it shows the note. */
class PinsWidget extends WidgetType {
	readonly pins: ReadonlyArray<LinePin>;
	readonly press: (id: string) => void;

	constructor(pins: ReadonlyArray<LinePin>, press: (id: string) => void) {
		super();
		this.pins = pins;
		this.press = press;
	}

	override eq(other: PinsWidget): boolean {
		return JSON.stringify(other.pins) === JSON.stringify(this.pins);
	}

	override toDOM(): HTMLElement {
		const holder = document.createElement("span");
		holder.contentEditable = "false";
		holder.className = "absolute top-[-2px] right-2 flex items-center gap-1";

		for (const pin of this.pins) {
			const button = document.createElement("button");
			button.type = "button";
			button.setAttribute("aria-label", `Comment ${pin.number}`);
			button.className = `flex size-6 cursor-pointer items-center justify-center rounded-full text-[14px] leading-5 font-bold shadow-[0_2px_8px_#00000066] ${personTone(pin.mine)}`;
			button.textContent = String(pin.number);
			button.addEventListener("mousedown", (event) => event.preventDefault());
			button.addEventListener("click", () => this.press(pin.id));
			holder.append(button);
		}

		return holder;
	}

	// The pin takes its own presses: the editor neither moves its caret nor selects for them.
	override ignoreEvent(): boolean {
		return true;
	}
}

/** The pins on the lines, and the room each pinned line keeps at its right for them. */
const pinMarks = (doc: Text, pins: ReadonlyArray<LinePin>, press: (id: string) => void) => {
	const byLine = new Map<number, Array<LinePin>>();

	for (const pin of pins) {
		if (pin.line >= 1 && pin.line <= doc.lines) {
			byLine.set(pin.line, [...(byLine.get(pin.line) ?? []), pin]);
		}
	}

	const pinned = Decoration.line({ class: "cm-pinned" });

	return Decoration.set(
		[...byLine]
			.sort(([a], [b]) => a - b)
			.flatMap(([line, here]) => {
				const from = doc.line(line).from;

				return [
					pinned.range(from),
					Decoration.widget({ widget: new PinsWidget(here, press), side: -1 }).range(from),
				];
			}),
		true,
	);
};

// The edge left of a changed line's number, in the colour of who changed it.

/** Who changed a line, as its edge draws it: the person, another person in their room tone, or no one present. */
type Edge =
	| { readonly kind: "me" }
	| { readonly kind: "peer"; readonly tone: number }
	| { readonly kind: "unknown" };

/**
 * Each room tone's edge (spec §7.9), `--loopback-tone-<slot>` with its colour where a page has no
 * tokens. Written out whole, so the stylesheet has each.
 */
const TONES = [
	"bg-(--loopback-tone-0,#4da3ff)",
	"bg-(--loopback-tone-1,#f472b6)",
	"bg-(--loopback-tone-2,#2dd4bf)",
	"bg-(--loopback-tone-3,#a78bfa)",
	"bg-(--loopback-tone-4,#a3e635)",
	"bg-(--loopback-tone-5,#e879f9)",
	"bg-(--loopback-tone-6,#facc15)",
	"bg-(--loopback-tone-7,#67e8f9)",
] as const;

const EDGE = "block h-full w-[3px]";

const UNKNOWN_WORDS = "Changed before you opened it";

class EdgeMarker extends GutterMarker {
	readonly edge: Edge;
	readonly line: number;

	constructor(edge: Edge, line: number) {
		super();
		this.edge = edge;
		this.line = line;
	}

	override eq(other: GutterMarker): boolean {
		// oxlint-disable-next-line @nkzw/no-instanceof -- a marker is this module's own class
		if (!(other instanceof EdgeMarker) || other.line !== this.line) {
			return false;
		}

		const [a, b] = [this.edge, other.edge];

		return a.kind === "peer" && b.kind === "peer" ? a.tone === b.tone : a.kind === b.kind;
	}

	override toDOM(): Node {
		const edge = document.createElement("span");
		edge.dataset.line = String(this.line);

		switch (this.edge.kind) {
			case "me":
				edge.className = `${EDGE} bg-(--loopback-avatar-me)`;
				break;
			case "peer":
				edge.className = `${EDGE} ${TONES[this.edge.tone % TONES.length] ?? TONES[0]}`;
				break;
			case "unknown":
				edge.className = `${EDGE} bg-[#a1a1a6]`;
				edge.title = UNKNOWN_WORDS;
				break;
		}

		return edge;
	}
}

const setEdges = StateEffect.define<ReadonlyMap<number, Edge>>();

const edges = StateField.define<ReadonlyMap<number, Edge>>({
	create: () => new Map(),
	update(value, transaction) {
		let next = value;

		for (const effect of transaction.effects) {
			if (effect.is(setEdges)) {
				next = effect.value;
			}
		}

		return next;
	},
});

/** Where a line holds changes by several, the edge shows another's before the person's own. */
const RANK: Readonly<Record<Edge["kind"], number>> = { peer: 2, unknown: 1, me: 0 };

/**
 * Who changed a line, as its edge draws it: a person the room has no tone for is no one present.
 */
const edgeOf = (author: Author, toneOf: (person: string) => number | undefined): Edge => {
	if (author.kind !== "peer") {
		return { kind: author.kind };
	}

	const tone = toneOf(author.id);

	return tone === undefined ? { kind: "unknown" } : { kind: "peer", tone };
};

/** A box's line under `positions`: its id, quoted or not, and where its top left is. */
const POSITION_LINE = /^\s+(?:"[^"]*"|[\w-]+):\s*\[\s*-?\d+\s*,\s*-?\d+\s*\]\s*$/;

/**
 * The lines of a source's front matter that only say where boxes sit (spec §4.6): its fences, its
 * `positions` heading and each box's line under it. Where a box sits is no edit (a move counts as
 * none), so no edge marks them, as d1 marks none.
 */
const placingLines = (doc: Text): ReadonlySet<number> => {
	const found = new Set<number>();

	if (doc.lines < 2 || doc.line(1).text.trim() !== "---") {
		return found;
	}

	for (let number = 2; number <= doc.lines; number += 1) {
		const text = doc.line(number).text;

		if (text.trim() === "---") {
			found.add(1);
			found.add(number);

			return found;
		}

		if (text.trim() === "positions:" || POSITION_LINE.test(text)) {
			found.add(number);
		}
	}

	return new Set();
};

/**
 * The edge of each changed line, by number: the lines each run of the working document's `authors`
 * covers, but for those that only say where boxes sit (`placingLines`). A run that starts at a line's
 * end, as a new line put after it does, leaves that line be.
 */
const edgesOf = (
	runs: ReadonlyArray<{ readonly from: number; readonly to: number; readonly author: Author }>,
	doc: Text,
	toneOf: (person: string) => number | undefined,
): ReadonlyMap<number, Edge> => {
	const found = new Map<number, Edge>();
	const placing = placingLines(doc);

	for (const { from, to, author } of runs) {
		const edge = edgeOf(author, toneOf);

		const start = doc.lineAt(Math.min(from, doc.length));
		const end = doc.lineAt(Math.min(to, doc.length));

		const first =
			from < to && from === start.to && start.number < end.number ? start.number + 1 : start.number;

		const last = from < to && to === end.from && end.number > first ? end.number - 1 : end.number;

		for (let line = first; line <= last; line += 1) {
			const was = found.get(line);

			if (placing.has(line)) {
				continue;
			}

			if (was === undefined || RANK[edge.kind] > RANK[was.kind]) {
				found.set(line, edge);
			}
		}
	}

	return found;
};

const authorsGutter = gutter({
	class: "cm-authors",
	lineMarker: (view, block) => {
		const line = view.state.doc.lineAt(block.from).number;
		const edge = view.state.field(edges).get(line);

		return edge === undefined ? null : new EdgeMarker(edge, line);
	},
	lineMarkerChange: (update) =>
		update.docChanged ||
		update.transactions.some((each) => each.effects.some((effect) => effect.is(setEdges))),
});

/**
 * The panel's look: the inbox's sans at 14px on 20px lines (CodeMirror's own face is overridden, on
 * its scroller and its content), numbers in a 52-wide column as `CodeLines` sets them, no syntax
 * colours, and dark, as Loopback is.
 */
const THEME: Extension = EditorView.theme(
	{
		"&": {
			color: "var(--loopback-line-text, var(--text-color-kumo-default))",
			backgroundColor: "transparent",
			fontSize: "14px",
		},
		"&.cm-focused": { outline: "none" },
		".cm-scroller": { fontFamily: "inherit", lineHeight: "20px" },
		".cm-content": {
			fontFamily: "inherit",
			padding: "8px 0 16px",
			caretColor: "var(--text-color-kumo-strong, #ffffff)",
		},
		".cm-line": { padding: "0 16px 0 0" },
		".cm-gutters": {
			backgroundColor: "transparent",
			border: "none",
			color: "var(--loopback-line-number, var(--text-color-kumo-subtle))",
			fontFamily: "inherit",
		},
		".cm-gutter.cm-authors": { width: "3px" },
		".cm-authors .cm-gutterElement": { padding: "0", width: "3px" },
		".cm-lineNumbers .cm-gutterElement": {
			minWidth: "52px",
			boxSizing: "border-box",
			padding: "0 14px 0 0",
			textAlign: "right",
			fontVariantNumeric: "tabular-nums",
		},
		".cm-line.cm-statement, .cm-gutterElement.cm-statement": {
			backgroundColor: "var(--loopback-line-marked, var(--color-kumo-tint))",
		},
		".cm-lineNumbers .cm-gutterElement.cm-statement": {
			color: "var(--loopback-line-marked-text, var(--text-color-kumo-default))",
		},
		".cm-line.cm-error, .cm-gutterElement.cm-error": {
			backgroundColor: "color-mix(in srgb, var(--loopback-danger, #ff6b5e) 14%, transparent)",
		},
		".cm-lineNumbers .cm-gutterElement.cm-error": { color: "var(--loopback-danger, #ff6b5e)" },
		".cm-line.cm-pinned": { position: "relative", paddingRight: "44px" },
	},
	{ dark: true },
);

/** Filling its card or sheet. */
const FILLING: Extension = [THEME, EditorView.theme({ "&": { height: "100%" } })];

/** In place under a drawing: as tall as its lines, up to 360, then scrolling. */
const INLINE: Extension = [
	THEME,
	EditorView.theme({ ".cm-scroller": { maxHeight: "360px", overflowY: "auto" } }),
];

/**
 * A mark of a character that draws nothing, as `Characters` draws one everywhere else a person reads
 * what an agent or another person wrote: its code point, in the hidden line's style, named to a
 * screen reader, standing for the character it marks.
 */
const UNSEEN_MARK =
	"mx-px rounded-[4px] border border-(--loopback-caution-line-edge,#f2b65a59) bg-(--loopback-caution-line,#f2b65a1f) px-1 text-[14px] leading-5 whitespace-nowrap text-(--loopback-caution-text,#f7d8a0)";

const markOf = (character: string): HTMLElement => {
	const mark = document.createElement("span");
	mark.setAttribute(STANDS_FOR_ATTRIBUTE, character);
	mark.setAttribute("role", "img");
	mark.setAttribute("aria-label", `hidden character ${codePoint(character)}`);
	mark.className = UNSEEN_MARK;
	mark.textContent = codePoint(character);

	return mark;
};

class UnseenWidget extends WidgetType {
	readonly character: string;

	constructor(character: string) {
		super();
		this.character = character;
	}

	override eq(other: UnseenWidget): boolean {
		return other.character === this.character;
	}

	override toDOM(): HTMLElement {
		return markOf(this.character);
	}

	// A press on a mark puts the caret beside it, as one on a letter does.
	override ignoreEvent(): boolean {
		return false;
	}
}

/**
 * Each character in the source that draws nothing (`UNSEEN`: a bidi control, a zero-width space, a
 * tag character) drawn as its mark, so the source reads as it runs and nothing in it is reordered.
 * Only what is drawn changes: the document, and what copies from it, keep the character. A changed
 * line is read whole again, as a letter typed beside a non-joiner makes it part of a word's spelling;
 * `highlightSpecialChars` reads only what changed.
 */
const unseenIn = new MatchDecorator({
	regexp: new RegExp(UNSEEN.source, "gu"),
	decoration: ([character]) => Decoration.replace({ widget: new UnseenWidget(character) }),
});

class UnseenMarks implements PluginValue {
	marks: DecorationSet;

	constructor(view: EditorView) {
		this.marks = unseenIn.createDeco(view);
	}

	update(update: ViewUpdate): void {
		this.marks = unseenIn.updateDeco(update, this.marks);
	}
}

const UNSEEN_MARKS: Extension = [
	ViewPlugin.fromClass(UnseenMarks, { decorations: ({ marks }) => marks }),
	// The separators end no line here and aren't in `UNSEEN`: CodeMirror's own drawing names them.
	highlightSpecialChars({ specialChars: /[\r\u2028\u2029]/gu }),
];

/** What the panel says it is to a screen reader: not "Source", the rail's button. */
const NAMED = EditorView.contentAttributes.of({ "aria-label": "Mermaid source" });

/** Read only: no caret, nothing typed, but still reached with Tab and read. */
const editability = (readOnly: boolean): Extension =>
	readOnly
		? [
				EditorState.readOnly.of(true),
				EditorView.editable.of(false),
				EditorView.contentAttributes.of({ tabindex: "0" }),
			]
		: [];

const sameParts = (a: ReadonlyArray<Part>, b: ReadonlyArray<Part>): boolean =>
	a.length === b.length &&
	a.every((part, index) => JSON.stringify(part) === JSON.stringify(b[index]));

/**
 * What joins boxes: an arrow, or a sequence's message row. A statement that draws one names its ends
 * too, so the map has it declare them as well; it is the arrow the person means by it.
 */
const joins = (part: Part): boolean => part.kind === "arrow" || part.kind === "row";

/** What a statement selects: what it joins, where it joins any; else all it declares. */
const selects = (declares: ReadonlyArray<Part>): ReadonlyArray<Part> => {
	const joined = declares.filter(joins);

	return joined.length > 0 ? joined : declares;
};

/**
 * What the caret selects: what the statement at `offset` selects, or failing that, the first on
 * its line that declares any.
 */
const partsOn = (map: StatementMap, doc: Text, offset: number): ReadonlyArray<Part> => {
	const at = partsAt(map, offset);

	if (at.length > 0) {
		return selects(at);
	}

	const line = doc.lineAt(offset).number;

	return selects(
		map.statements.find(
			(each) => each.line <= line && line <= each.endLine && each.declares.length > 0,
		)?.declares ?? [],
	);
};

/**
 * The lines a selected part is marked on: an arrow's statements; a box's own, those that join
 * nothing, or where every one joins, the first that names it.
 */
const linesOf = (map: StatementMap, parts: ReadonlyArray<Part>): Array<number> =>
	parts.flatMap((part) => {
		const all = statementsOf(map, part);
		const own = joins(part) ? all : all.filter((each) => !each.declares.some(joins));

		return (own.length > 0 ? own : all.slice(0, 1)).flatMap((statement) =>
			Array.from(
				{ length: statement.endLine - statement.line + 1 },
				(_, index) => statement.line + index,
			),
		);
	});

/**
 * Mermaid's message as the panel shows it: its words, without the excerpt and the caret under it
 * that point at a column, since no column lines up in the inbox's sans.
 */
const messageOf = (message: string): string => {
	const lines = message.split("\n");
	const pointer = lines.findIndex((line) => /^-*\^$/.test(line.trim()));

	return (pointer > 0 ? [...lines.slice(0, pointer - 1), ...lines.slice(pointer + 1)] : lines).join(
		"\n",
	);
};

/** Whether the panel's source can be typed in: a compartment, so a change of move retypes none of it. */
const EDITING = new Compartment();

/** Another person's caret in the source, while their source panel has focus (spec §11.6). */
export interface PeerCaret {
	/** Their connection's id: two tabs of one person are two carets. */
	readonly key: string;
	/** An offset into the source, as their tab had it. */
	readonly offset: number;
	readonly name: string;
	/** Their room tone. */
	readonly color: string;
}

/** A peer's caret: a bar in their tone, named in full on hover. */
class CaretWidget extends WidgetType {
	readonly caret: PeerCaret;

	constructor(caret: PeerCaret) {
		super();
		this.caret = caret;
	}

	override eq(other: WidgetType): boolean {
		return (
			// oxlint-disable-next-line @nkzw/no-instanceof -- a widget is this module's own class
			other instanceof CaretWidget && JSON.stringify(other.caret) === JSON.stringify(this.caret)
		);
	}

	override toDOM(): HTMLElement {
		const bar = document.createElement("span");
		bar.dataset.peerCaret = this.caret.key;
		bar.title = markedText(this.caret.name);
		bar.setAttribute("aria-hidden", "true");
		bar.className = "pointer-events-none relative -mx-px inline-block h-5 align-text-bottom";
		bar.style.borderLeft = `2px solid ${this.caret.color}`;

		return bar;
	}

	override ignoreEvent(): boolean {
		return true;
	}
}

const setCarets = StateEffect.define<ReadonlyArray<PeerCaret>>();

/** The others' carets, kept where their text is as the source changes. */
const peerCarets = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(value, transaction) {
		let next = value.map(transaction.changes);

		for (const effect of transaction.effects) {
			if (effect.is(setCarets)) {
				const length = transaction.state.doc.length;

				next = Decoration.set(
					effect.value.map((caret) =>
						Decoration.widget({ widget: new CaretWidget(caret), side: 1 }).range(
							Math.max(0, Math.min(caret.offset, length)),
						),
					),
					true,
				);
			}
		}

		return next;
	},
	provide: (field) => EditorView.decorations.from(field),
});

/** What the editor reads of the panel as it is drawn now. */
interface Now {
	readonly settled: Settled | undefined;
	readonly onSelect: (parts: ReadonlyArray<Part>) => void;
	readonly toneOf: (person: string) => number | undefined;
	/** Hears where the caret is while the panel has focus, and `undefined` as it loses it. */
	readonly onCaret: ((offset: number | undefined) => void) | undefined;
	readonly onLeave: (() => void) | undefined;
	/** Whether nothing can be typed: read only, or no working document. */
	readonly fixed: boolean;
	/** Why a typed change didn't go, in the panel's words, or `null` once one did. */
	readonly onRefused: (words: string | null) => void;
	/** A line picked by its number, Shift held to run the open note on to it: where notes can be made. */
	readonly onLine: ((line: number, extend: boolean) => void) | undefined;
	/** A note's pin pressed. */
	readonly onPin: (id: string) => void;
}

/** An editor the panel made, and the way to let it go. */
interface Opened {
	readonly view: EditorView;
	readonly close: () => void;
}

/**
 * The panel's editor in `parent`, over `shown`: its view, and the way to let it go. What it reads of
 * the panel (`now`) is read as each thing happens, so it is never made again but for another
 * document: a sheet that becomes a card as the window changes keeps its caret and the focus.
 */
const openEditor = (
	parent: HTMLElement,
	shown: WorkingDocument | string,
	inline: boolean,
	now: () => Now,
): Opened => {
	const working = isString(shown) ? undefined : shown;
	// Whether the person unfolded `positions`: then it stays as they left it.
	let opened = false;
	let reported: ReadonlyArray<Part> | undefined;

	/** What the caret selects, through the statement map of the source as it stands, told once. */
	const report = (view: EditorView) => {
		const { settled, onSelect } = now();

		if (settled?.map === undefined || settled.source !== view.state.doc.toString()) {
			return;
		}

		const parts = partsOn(settled.map, view.state.doc, view.state.selection.main.head);

		if (reported === undefined || !sameParts(parts, reported)) {
			reported = parts;
			onSelect(parts);
		}
	};

	/** The one history's Undo or Redo, the person's own steps alone. */
	const step = (side: "undo" | "redo") => () => {
		if (working === undefined || now().fixed) {
			return false;
		}

		if (side === "undo") {
			working.undo();
		} else {
			working.redo();
		}

		return true;
	};

	const leave = () => {
		const { onLeave } = now();
		onLeave?.();

		return onLeave !== undefined;
	};

	/** A transaction taken; where it folds or unfolds `positions`, the person's own, kept as their choice. */
	const take = (view: EditorView, transaction: Transaction, following: boolean) => {
		const had = folded(view.state);
		view.update([transaction]);

		if (!following && had !== folded(view.state)) {
			opened = had;
		}
	};

	/** Typed: an edit of the working source, made on its state, unless it is past the room's caps. */
	const typed = (view: EditorView, transaction: Transaction) => {
		if (working === undefined || now().fixed) {
			return;
		}

		const cap = capOf(transaction);

		if (cap !== null) {
			now().onRefused(cap);

			return;
		}

		const base = working.state();

		// Typed on a source the working document has moved on from: it shows that one instead.
		if (!base.doc.eq(transaction.startState.doc)) {
			follow(view);

			return;
		}

		const userEvent = transaction.annotation(Transaction.userEvent);
		const time = transaction.annotation(Transaction.time);

		const edit = base.update({
			changes: transaction.changes,
			selection: transaction.newSelection,
			scrollIntoView: transaction.scrollIntoView,
			annotations: [
				...(userEvent === undefined ? [] : [Transaction.userEvent.of(userEvent)]),
				...(time === undefined ? [] : [Transaction.time.of(time)]),
			],
		});

		take(view, transaction, false);
		now().onRefused(null);
		working.dispatch(edit);
	};

	/** The working document's source and authors, shown: by lines, where it changed. */
	const follow = (view: EditorView) => {
		if (working === undefined) {
			return;
		}

		const target = working.state().doc;
		const effects = setEdges.of(edgesOf(working.authors(), target, now().toneOf));

		if (view.state.doc.eq(target)) {
			view.dispatch({ effects });

			return;
		}

		view.dispatch({
			changes: changesBetween(view.state.doc, target),
			effects,
			annotations: Followed.of(true),
		});

		if (!opened) {
			foldPositions(view);
		}
	};

	/** A line's number pressed: a note on that line, or with Shift, the open one run on to it. */
	const picked = (target: EditorView, block: BlockInfo, event: Event): boolean => {
		const { onLine } = now();

		if (onLine === undefined) {
			return false;
		}

		// The number pressed, as its cell shows it; where it shows none, the line the press is level with.
		// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
		const cell = event.target instanceof Element ? event.target.closest(".cm-gutterElement") : null;
		const shown = Number(cell?.textContent ?? "");

		const line =
			Number.isInteger(shown) && shown >= 1 ? shown : target.state.doc.lineAt(block.from).number;

		onLine(line, "shiftKey" in event && event.shiftKey === true);

		return true;
	};

	const pins = StateField.define<DecorationSet>({
		create: () => Decoration.none,
		update(marks, transaction) {
			let next = marks.map(transaction.changes);

			for (const effect of transaction.effects) {
				if (effect.is(showPins)) {
					next = pinMarks(transaction.newDoc, effect.value, (id) => now().onPin(id));
				}
			}

			return next;
		},
		provide: (field) => EditorView.decorations.from(field),
	});

	const view = new EditorView({
		parent,
		state: EditorState.create({
			doc: isString(shown) ? Text.of(shown.split("\n")) : shown.state().doc,
			extensions: [
				LINES,
				NAMED,
				EDITING.of(editability(now().fixed)),
				inline ? INLINE : FILLING,
				EditorView.lineWrapping,
				UNSEEN_MARKS,
				authorsGutter,
				lineNumbers({ domEventHandlers: { mousedown: picked } }),
				edges,
				pins,
				statementLines,
				errorLine,
				lineCells,
				peerCarets,
				FOLDING,
				Prec.high(
					keymap.of([
						{ key: "Mod-z", run: step("undo"), preventDefault: true },
						{ key: "Mod-Shift-z", run: step("redo"), preventDefault: true },
						{ key: "Mod-y", run: step("redo"), preventDefault: true },
						{ key: "Enter", run: unfoldAtCaret },
						{ key: "Escape", run: leave },
					]),
				),
				keymap.of([...defaultKeymap, ...foldKeymap]),
				EditorView.focusChangeEffect.of((state, focusing) => {
					// Typing held while it doesn't parse goes as it stands once the panel is left.
					if (!focusing) {
						working?.release();
					}

					// The room hears the caret while the panel has focus, and that it has none once it is left.
					now().onCaret?.(focusing ? state.selection.main.head : undefined);

					return null;
				}),
			],
		}),
		dispatchTransactions: (transactions, target) => {
			for (const transaction of transactions) {
				const following = transaction.annotation(Followed) === true;

				if (following || !transaction.docChanged) {
					take(target, transaction, following);

					if (!following && transaction.isUserEvent("select")) {
						report(target);
					}
				} else {
					typed(target, transaction);
				}
			}

			if (target.hasFocus) {
				now().onCaret?.(target.state.selection.main.head);
			}
		},
	});

	follow(view);
	foldPositions(view);
	const stop = working?.subscribe(() => follow(view));

	return {
		view,
		close: () => {
			stop?.();
			// Closing the panel leaves it: typing held while it didn't parse goes as it stands.
			working?.release();
			view.destroy();
		},
	};
};

const FIRST_TONE = (): number | undefined => 0;
const NO_CARETS: ReadonlyArray<PeerCaret> = [];
const NO_PARTS: ReadonlyArray<Part> = [];
const NO_PINS: ReadonlyArray<LinePin> = [];
const unheard = () => {};

/** The panel's look in each place: the same elements in all, so a window's change makes none anew. */
const LOOKS: Readonly<Record<SourcePanelProps["place"], string>> = {
	card: "surface-card flex h-full w-full flex-col overflow-y-auto",
	sheet: "surface-sheet absolute inset-x-0 bottom-0 z-30 flex h-[30dvh] flex-col overflow-y-auto",
	inline:
		"flex flex-col overflow-hidden rounded-xl border border-(--loopback-lines-edge,var(--color-kumo-hairline)) bg-(--loopback-lines,var(--color-kumo-recessed))",
};

export interface SourcePanelProps {
	/**
	 * The diagram's working document; or a source shown as it stands, read only: a closed review's,
	 * an update's.
	 */
	readonly document: WorkingDocument | string;
	/** Whether the person can't change the diagram now: the same panel, with no caret. */
	readonly readOnly: boolean;
	/** What Mermaid made of the source, once typing paused: its refusal, and the statement map. */
	readonly settled?: Settled | undefined;
	/** What is selected on the drawing: its statements' lines are marked. */
	readonly selected?: ReadonlyArray<Part>;
	/** The caret put in a statement selects on the drawing what it declares. */
	readonly onSelect?: (parts: ReadonlyArray<Part>) => void;
	/**
	 * A person's room tone, a slot 0 to 7, for the edge of the lines they changed; none for someone
	 * no one present, whose lines are edged grey.
	 */
	readonly toneOf?: (person: string) => number | undefined;
	/** The others' carets, while their source panels have focus. */
	readonly carets?: ReadonlyArray<PeerCaret>;
	/** Hears where the person's caret is while the panel has focus, and `undefined` once it hasn't. */
	readonly onCaret?: (offset: number | undefined) => void;
	readonly onClose: () => void;
	/** Escape in the source: focus goes back to the rail. */
	readonly onLeave?: () => void;
	/**
	 * A line picked by its number, where notes can be made: a note on it, or with Shift, the open
	 * note's lines run on to it.
	 */
	readonly onLine?: ((line: number, extend: boolean) => void) | undefined;
	/** The notes' pins, each at the right of its first line. */
	readonly pins?: ReadonlyArray<LinePin>;
	/** A pin pressed: its note shown. */
	readonly onPin?: (id: string) => void;
	/**
	 * Where it is drawn: a card beside the rail on a wide screen, a sheet over the dock on a phone,
	 * or in place under a drawing (an update's).
	 */
	readonly place: "card" | "sheet" | "inline";
}

/**
 * The source panel: "Source" and "Mermaid" over the source, with × to close it, and under it, what
 * Mermaid said of a source it refused, or why a typed change didn't go.
 *
 * - **Typing** is a transaction made on the working document's state and handed to its `dispatch`,
 *   so it joins the one history; ⌘Z and ⇧⌘Z here are its Undo and Redo. A change past the room's
 *   caps is refused here, before it is sent, and the panel says so.
 * - **The working document's own changes** (a drawing edit, the room's, an Undo) show as they land,
 *   by lines, so the caret and what is folded stay where they were.
 * - **`positions`** folds to one chip, and stays folded as boxes move or come, until the person
 *   unfolds it: a click, or Enter with the caret at it.
 * - **Selection** follows both ways through the statement map of the source as it stands.
 * - **Changed lines** are edged by who changed them (spec §7.2, §11.4): the person white, another
 *   person in their tone, grey for no one present.
 * - **The others' carets** show in their tone while their panels have focus, and the person's caret
 *   is told to the room while this one has it (`onCaret`, spec §11.6).
 * - **Read only** where the person can't change the diagram, and for a source with no working
 *   document: no caret, but read, and reached with Tab.
 */
export function SourcePanel({
	document: shown,
	readOnly,
	settled,
	selected = NO_PARTS,
	onSelect = unheard,
	toneOf = FIRST_TONE,
	carets = NO_CARETS,
	onCaret,
	onClose,
	onLeave,
	onLine,
	pins = NO_PINS,
	onPin = unheard,
	place,
}: SourcePanelProps) {
	const host = useRef<HTMLDivElement>(null);
	const editor = useRef<EditorView | null>(null);
	const heading = useId();
	const [refused, setRefused] = useState<string | null>(null);
	const fixed = readOnly || isString(shown);
	const inline = place === "inline";
	// The pins the editor shows, and how many editors were made: a new one shows none until told.
	const pinned = useRef<string | undefined>(undefined);
	const [made, setMade] = useState(0);

	const now: Now = {
		settled,
		onSelect,
		toneOf,
		onCaret,
		onLeave,
		fixed,
		onRefused: setRefused,
		onLine,
		onPin,
	};

	const latest = useRef(now);

	// What the editor reads, as of the last render: kept before the editor is made, on the first.
	useLayoutEffect(() => {
		latest.current = now;
	});

	useLayoutEffect(() => {
		const parent = host.current;

		if (parent === null) {
			return undefined;
		}

		const opened = openEditor(parent, shown, inline, () => latest.current);
		editor.current = opened.view;
		pinned.current = undefined;
		setMade((was) => was + 1);

		return () => {
			opened.close();
			editor.current = null;
		};
	}, [shown, inline]);

	// The notes' pins, on the editor as it is made and again whenever they change.
	const pinsKey = JSON.stringify(pins);

	useEffect(() => {
		const view = editor.current;

		if (view === null || pinned.current === pinsKey) {
			return;
		}

		pinned.current = pinsKey;
		view.dispatch({ effects: showPins.of(pins) });
	}, [made, pinsKey, pins]);

	useEffect(() => {
		editor.current?.dispatch({ effects: EDITING.reconfigure(editability(fixed)) });
	}, [fixed]);

	// The others' carets, as they move; and the edges again as who is in the room changes.
	useEffect(() => {
		editor.current?.dispatch({ effects: setCarets.of(carets) });
	}, [carets, shown, inline]);

	useEffect(() => {
		const view = editor.current;

		if (view !== null && !isString(shown)) {
			view.dispatch({ effects: setEdges.of(edgesOf(shown.authors(), shown.state().doc, toneOf)) });
		}
	}, [toneOf, shown, inline]);

	// The marks Mermaid's answer and the drawing's selection put on lines.
	useEffect(() => {
		const view = editor.current;

		if (view === null) {
			return;
		}

		const source = view.state.doc.toString();
		const effects: Array<StateEffect<unknown>> = [];

		if (settled === undefined || settled.source === source) {
			effects.push(showError.of(settled?.error?.line ?? null));
		}

		if (settled?.map !== undefined && settled.source === source) {
			const lines = linesOf(settled.map, selected);
			effects.push(showStatements.of(lines));
			const [first] = lines;

			// Selected on the drawing: its statement brought into view.
			if (first !== undefined && !view.hasFocus) {
				effects.push(EditorView.scrollIntoView(view.state.doc.line(first).from, { y: "nearest" }));
			}
		}

		if (effects.length > 0) {
			view.dispatch({ effects });
		}
	}, [settled, selected]);

	const error = settled?.error ?? null;

	const header = (
		<div className="flex h-14 shrink-0 items-center gap-2 border-b border-(--loopback-rule,var(--color-kumo-hairline)) pr-3 pl-5">
			<h2 id={heading} className="text-[15px] leading-[22px] font-semibold text-kumo-strong">
				Source
			</h2>
			<span className="text-[14px] leading-5 text-kumo-subtle">Mermaid</span>
			<span className="flex-1" />
			<button
				type="button"
				aria-label="Close the source"
				onClick={onClose}
				className="flex size-8 items-center justify-center rounded-lg text-kumo-subtle transition-colors hover:bg-(--loopback-row-on,#ffffff17) hover:text-kumo-default"
			>
				<X size={18} />
			</button>
		</div>
	);

	const said =
		refused === null && error === null ? null : (
			<div
				role="status"
				className="shrink-0 border-t border-(--loopback-rule,var(--color-kumo-hairline)) bg-kumo-recessed px-5 py-3 text-[14px] leading-5 whitespace-pre-wrap text-kumo-subtle [overflow-wrap:anywhere]"
			>
				{refused === null ? null : <p>{refused}</p>}
				{error === null ? null : <p>{messageOf(error.message)}</p>}
			</div>
		);

	return (
		<section aria-labelledby={heading} {...{ [TOGETHER]: "" }} className={LOOKS[place]}>
			{place === "sheet" ? (
				<div key="handle" aria-hidden className="flex shrink-0 justify-center pt-2.5">
					<span className="h-[5px] w-10 rounded-[3px] bg-(--loopback-handle,var(--color-kumo-line))" />
				</div>
			) : null}
			{header}
			<div
				ref={host}
				// Room for some lines of code, whatever is said of it: where the panel is too low for both, it
				// scrolls, rather than leave the code none.
				className={`${inline ? "min-h-0" : "min-h-28 flex-1 shrink-0"} ${
					onLine === undefined ? "" : "[&_.cm-lineNumbers_.cm-gutterElement]:cursor-pointer"
				}`}
			/>
			{said}
		</section>
	);
}
