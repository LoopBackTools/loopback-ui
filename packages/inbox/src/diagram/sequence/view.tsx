import { Copy, DotsSixVertical, PencilSimple, Trash } from "@phosphor-icons/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent, ReactNode, RefObject, UIEvent } from "react";
import { LOADING, OURS } from "../../sight.ts";
import { Characters, markedText } from "../../unseen.tsx";
import { aloud, heard, SILENT } from "../aloud.ts";
import type { Aloud } from "../aloud.ts";
import type { Insets } from "../canvas/view.tsx";
import { editFailed } from "../failed.ts";
import { read } from "../mermaid.ts";
import type { SequenceModel } from "../model.ts";
import { newId, patch } from "../patch.ts";
import { NotePins, pinsOn } from "../pins.tsx";
import type { PartPin } from "../pins.tsx";
import type { Patched, SequenceEdit } from "../patch.ts";
import { colorOf, NOTICE_MS, useWho } from "../presence.tsx";
import type { Tool } from "../rail.tsx";
import { statementMap, statementsOf } from "../statements.ts";
import type { Part, StatementMap } from "../statements.ts";
import { diffOf } from "../working.ts";
import type { Author, WorkingDocument } from "../working.ts";
import { endKey, headerKey, rowKey } from "./keys.ts";
import type { Pressed, SequenceKey } from "./keys.ts";
import {
	columnAt,
	columnWords,
	BOX_HEADER_HEIGHT,
	layoutOf,
	NAMED_HEADER_HEIGHT,
	UNDRAWN,
	LINE_HEIGHT,
	orderWith,
	rowWords,
	slotAt,
} from "./layout.ts";
import type { BandPlace, ColumnPlace, DrawnWords, RowPlace } from "./layout.ts";
import {
	DOTTED,
	editorPlace,
	MINE,
	MINE_WIDTH,
	movable,
	RowDrawing,
	UNKNOWN_WORDS,
	wordsOf,
} from "./row.tsx";
import { Editor, Toolbar } from "./toolbar.tsx";
import type { Action } from "./toolbar.tsx";

/**
 * The sequence editor (spec §7.4, board d2): a column for each participant, its header at the top
 * and its lifeline down the stage, and a row for each message, note and block line in source order.
 * Every edit is a sequence edit of `patch.ts`, made in the working document as one step of the
 * person's history (§4.7): dragging a header sideways, a row by its grip, an arrow's end to another
 * lifeline; editing words in place; adding a message, a note or a participant with the rail's tools;
 * and the row toolbar's Edit, Duplicate and Delete. The person's own changes are drawn in white: a
 * row's edge and grip, a participant's ring.
 */

/** A lifeline's and a band's hairline. */
const HAIRLINE = "#ffffff1f";

const NO_PINS: ReadonlyArray<PartPin> = [];
const unpinned = () => {};

/** How many lines an element's words are drawn over, all of them 20 high. */
const linesIn = (element: HTMLElement): number => Math.round(element.offsetHeight / LINE_HEIGHT);

const all = (within: HTMLElement | null, by: string): ReadonlyArray<HTMLElement> =>
	Array.from(within?.querySelectorAll<HTMLElement>(by) ?? []);

/** The room between a drawing's side and words that reach past its columns. */
const PAST = 8;

/** How far a sequence's words reach to each side, in its own pixels: 0 where they stay in its columns. */
const reachOf = (rows: HTMLElement | null, zoom: number): Pick<DrawnWords, "left" | "right"> => {
	const own = rows?.getBoundingClientRect();
	const words = all(rows, "[data-row-words]").map((line) => line.getBoundingClientRect());

	if (own === undefined || words.length === 0) {
		return { left: 0, right: 0 };
	}

	const left = Math.floor((Math.min(...words.map((line) => line.left)) - own.left) / zoom);
	const right = Math.ceil((Math.max(...words.map((line) => line.right)) - own.left) / zoom);

	return {
		left: left < 0 ? left - PAST : 0,
		right: right > Math.ceil(own.width / zoom) ? right + PAST : 0,
	};
};

const drawnWords = (
	headers: HTMLElement | null,
	rows: HTMLElement | null,
	zoom: number,
): DrawnWords => {
	const heads = new Map<Element | null, number>();

	for (const words of all(headers, "[data-head-words]")) {
		heads.set(words.parentElement, (heads.get(words.parentElement) ?? 0) + linesIn(words));
	}

	return {
		titles: new Map(
			all(rows, "[data-title-words]").map((words) => [
				Number(words.dataset["titleWords"]),
				linesIn(words),
			]),
		),
		head: Math.max(0, ...heads.values()),
		box: Math.max(0, ...all(headers, "[data-box-words]").map(linesIn)),
		...reachOf(rows, zoom),
	};
};

const sameWords = (a: DrawnWords, b: DrawnWords): boolean =>
	a.head === b.head &&
	a.box === b.box &&
	a.left === b.left &&
	a.right === b.right &&
	a.titles.size === b.titles.size &&
	[...a.titles].every(([nth, lines]) => b.titles.get(nth) === lines);

/** How far a pointer moves before a press is a drag: a mouse's, and a finger's. */
const FINE_DRAG = 3;
const COARSE_DRAG = 8;

/** What a new message, note and participant are called until the person names them. */
const NEW_MESSAGE = "Message";
const NEW_NOTE = "Note";
const NEW_PARTICIPANT = "New";

/** What the working document's refusal of a large edit is said as. */
const TOO_LARGE = "A diagram's source holds at most 256 KiB.";

/** Said of an edit made a moment after someone's change, before that change is drawn. */
const BEHIND = "Someone just changed the diagram: try that again in a moment.";

/** Said when someone's change took away or rewrote what the person was editing in place. */
const EDITED_AWAY = "Someone changed what you were editing, so its editor closed.";

/** A row's toolbar's width, to keep it in the stage where the columns are few. */
const FEW_COLUMNS = 3;

// ---------------------------------------------------------------------------------------------
// What the stage draws: the source read, its statements, and who changed what.
// ---------------------------------------------------------------------------------------------

/** A source as the editor holds it: its model, and the statement map its edits are patched through. */
interface Laid {
	readonly source: string;
	readonly model: SequenceModel;
	readonly map: StatementMap;
}

/**
 * What `source` draws, once Mermaid has read it and its statements are mapped: `undefined` until
 * then. While a changed source is read, the last stays; one Mermaid refuses leaves it. `onUnlaid` is
 * told where there is no last and none will come.
 */
const useLaid = (source: string, onUnlaid: () => void): Laid | undefined => {
	const [laid, setLaid] = useState<Laid | undefined>(undefined);
	const drew = useRef(false);

	useEffect(() => {
		let current = true;

		const run = async (): Promise<Laid | undefined> => {
			const answer = await read(source);

			if (!answer.ok || answer.value.family !== "sequence") {
				return undefined;
			}

			const map = await statementMap(source, answer.type);

			return { source, model: answer.value, map };
		};

		run().then(
			(next) => {
				if (!current) {
					return;
				}

				if (next !== undefined) {
					drew.current = true;
					setLaid(next);
				} else if (!drew.current) {
					onUnlaid();
				}
			},
			() => {
				// Mermaid didn't load. A drawing stays as it was, and the next change asks again; with none,
				// this view gives way to the source, until the ask is opened again.
				if (current && !drew.current) {
					onUnlaid();
				}
			},
		);

		return () => {
			current = false;
		};
	}, [source, onUnlaid]);

	return laid;
};

/** The participants of the source the agent sent, to tell an added one: none until it is read. */
const useSentColumns = (sent: string | undefined): ReadonlySet<string> | undefined => {
	const [columns, setColumns] = useState<
		{ readonly of: string; readonly ids: ReadonlySet<string> } | undefined
	>(undefined);

	useEffect(() => {
		if (sent === undefined) {
			return undefined;
		}

		let current = true;

		read(sent).then(
			(answer) => {
				if (current && answer.ok && answer.value.family === "sequence") {
					setColumns({ of: sent, ids: new Set(answer.value.columns.map((column) => column.id)) });
				}
			},
			() => {
				// Mermaid didn't load: no participant is drawn as added.
			},
		);

		return () => {
			current = false;
		};
	}, [sent]);

	return columns !== undefined && columns.of === sent ? columns.ids : undefined;
};

/**
 * Who changed a part: the person, another person in the room, or no one present. Where a part holds
 * changes by several, another's shows before the person's own, as the source panel's edges do.
 */
export type Mark = Author;

const RANK: Readonly<Record<Author["kind"], number>> = { me: 0, unknown: 1, peer: 2 };

interface Marks {
	readonly rows: ReadonlyMap<number, Mark>;
	readonly columns: ReadonlyMap<string, Mark>;
}

const NO_MARKS: Marks = { rows: new Map(), columns: new Map() };

type Runs = ReadonlyArray<{ readonly from: number; readonly to: number; readonly author: Author }>;

/**
 * The working document's runs of who changed what, as offsets into the source drawn: the same
 * where it is the working source; mapped back to it while typing is drawn only after its pause.
 * A run that typing since has taken away goes.
 */
const runsIn = (runs: Runs, live: string, drawn: string): Runs => {
	if (live === drawn) {
		return runs;
	}

	const back = diffOf(live, drawn);

	return runs.flatMap((run) => {
		const from = back.mapPos(run.from, 1);
		const to = back.mapPos(run.to, -1);

		return from < to ? [{ ...run, from, to }] : [];
	});
};

/** Who last changed any of a run of the source: the strongest mark of the runs it overlaps. */
const markIn = (runs: Runs, from: number, to: number): Mark | undefined => {
	let found: Mark | undefined;

	for (const run of runs) {
		if (
			run.from < to &&
			run.to > from &&
			(found === undefined || RANK[run.author.kind] > RANK[found.kind])
		) {
			found = run.author;
		}
	}

	return found;
};

/**
 * Each row's and each added participant's mark (spec §7.4): a row any of whose statement someone
 * changed, so one added, moved or reworded; a participant the agent's source doesn't have, by
 * whoever wrote the lines that name it. Read off the working document's authors, whose offsets are
 * those of the source drawn only while the two are the same.
 */
const marksOf = (laid: Laid, runs: Runs, sent: ReadonlySet<string> | undefined): Marks => {
	const rows = new Map<number, Mark>();
	const columns = new Map<string, Mark>();

	const markOf = (part: Part): Mark | undefined => {
		let found: Mark | undefined;

		for (const statement of statementsOf(laid.map, part)) {
			const mark = markIn(runs, statement.from, statement.to);

			if (mark !== undefined && (found === undefined || RANK[mark.kind] > RANK[found.kind])) {
				found = mark;
			}
		}

		return found;
	};

	for (const [nth] of laid.model.rows.entries()) {
		const mark = markOf({ kind: "row", nth });

		if (mark !== undefined) {
			rows.set(nth, mark);
		}
	}

	for (const column of laid.model.columns) {
		if (sent === undefined || sent.has(column.id)) {
			continue;
		}

		const named = [
			markOf({ kind: "column", id: column.id }),
			...laid.model.rows.flatMap((row, nth) =>
				(row.kind === "message" && (row.from === column.id || row.to === column.id)) ||
				(row.kind === "note" && row.over.includes(column.id))
					? [rows.get(nth)]
					: [],
			),
		].flatMap((mark) => (mark === undefined ? [] : [mark]));

		const mark = named.reduce<Mark | undefined>(
			(found, each) => (found === undefined || RANK[each.kind] > RANK[found.kind] ? each : found),
			undefined,
		);

		if (mark !== undefined) {
			columns.set(column.id, mark);
		}
	}

	return { rows, columns };
};

// ---------------------------------------------------------------------------------------------
// The editor.
// ---------------------------------------------------------------------------------------------

/** What the person is pointing a drag at, as far as it has gone. */
type Drag =
	| {
			readonly kind: "row";
			readonly nth: number;
			readonly start: number;
			readonly by: number;
			readonly moved: boolean;
			readonly threshold: number;
	  }
	| {
			readonly kind: "column";
			readonly id: string;
			readonly start: number;
			readonly by: number;
			readonly moved: boolean;
			readonly threshold: number;
	  }
	| {
			readonly kind: "end";
			readonly nth: number;
			readonly end: "from" | "to";
			readonly start: number;
			readonly by: number;
			readonly moved: boolean;
			readonly threshold: number;
	  }
	| {
			readonly kind: "message";
			readonly from: string;
			readonly x: number;
			readonly y: number;
			readonly toX: number;
			readonly toY: number;
			readonly moved: boolean;
			readonly threshold: number;
	  };

/**
 * A part the person is editing in place, on the source it was opened on, and what that part was
 * once its editor was drawn (`was`), which finds it again after someone else's change.
 */
interface Editing {
	readonly part: Part;
	readonly of: string;
	readonly was?: string;
}

/** What a part is in a sequence, to find it again once someone's change has moved it. */
const whatIs = (part: Part, model: SequenceModel): string | undefined => {
	if (part.kind === "row") {
		const row = model.rows[part.nth];

		return row === undefined ? undefined : JSON.stringify(row);
	}

	return part.kind === "column" ? part.id : undefined;
};

/**
 * Where an editor opened on another source is on the one drawn now: the same part where nothing
 * moved it, a row found again by what it was, or none where it is gone, was changed, or the editor
 * was never drawn.
 */
const placedOn = (editing: Editing, model: SequenceModel, source: string): Part | null => {
	if (editing.of === source) {
		return editing.part;
	}

	const { part, was } = editing;

	if (was === undefined) {
		return null;
	}

	if (part.kind === "column") {
		return model.columns.some((column) => column.id === part.id) ? part : null;
	}

	if (part.kind !== "row") {
		return null;
	}

	if (whatIs(part, model) === was) {
		return part;
	}

	const found = model.rows.flatMap((row, nth) => (JSON.stringify(row) === was ? [nth] : []));
	const [only] = found;

	return found.length === 1 && only !== undefined ? { kind: "row", nth: only } : null;
};

/** Where focus goes once the source an edit left is drawn. */
interface Focusing {
	readonly part: Part;
	readonly of: string;
}

/** What else an edit does once it is made: the selection, focus, and an editor opened. */
interface After {
	readonly select?: Part | null;
	readonly focus?: Part;
	readonly open?: Part;
}

/** What the stage last said of an edit: what it did, or why it was refused. */
interface Said extends Aloud {
	readonly refused: boolean;
}

/** A sentence of what an edit did, as the live region says it. */
const sentence = (says: string): string => `${says.slice(0, 1).toUpperCase()}${says.slice(1)}`;

/** A key as the keys module reads it. */
const pressed = (event: KeyboardEvent): Pressed => ({
	key: event.key,
	altKey: event.altKey,
	metaKey: event.metaKey,
	ctrlKey: event.ctrlKey,
	shiftKey: event.shiftKey,
});

const thresholdOf = (event: PointerEvent): number =>
	event.pointerType === "touch" || event.pointerType === "pen" ? COARSE_DRAG : FINE_DRAG;

export interface SequenceProps {
	/** The source to draw: the last one Mermaid took. */
	readonly source: string;
	/** The diagram's working document, which every edit goes to; none where nothing can be changed. */
	readonly working: WorkingDocument | undefined;
	/** Whether the person may change the diagram now. */
	readonly editable: boolean;
	readonly caption: string | undefined;
	/** Told where nothing is drawn and nothing will be, as when what lays it out didn't load. */
	readonly onUnlaid: () => void;
	/** Whether what is typed doesn't parse: this is its last good drawing, at half opacity. */
	readonly faded: boolean;
	readonly insets: Insets;
	readonly tool: Tool;
	/** A tool that adds goes back to Select once it has added. */
	readonly onTool: (tool: Tool) => void;
	readonly selected: ReadonlyArray<Part>;
	readonly onSelect: (parts: ReadonlyArray<Part>) => void;
	/** The zoom the rail sets, 1 for 100%. */
	readonly zoom: number;
	/** Hears the drawing's size at 100%, for Fit. */
	readonly onDrawn: (size: { readonly width: number; readonly height: number }) => void;
	/** Takes the stage's element: where the diagram mode's keys work, and what Fit measures. */
	readonly stage: RefObject<HTMLDivElement | null>;
	/** Whether the stage draws the dots itself: a phone's. */
	readonly dotted: boolean;
	/** A phone's stage: columns 160 wide. */
	readonly phone: boolean;
	/** Comments on a part: where notes can be made, each toolbar has Comment. */
	readonly onComment?: (part: Part) => void;
	/** The notes' pins: a row's after its words (d2), a participant's on its header's top right. */
	readonly pins?: ReadonlyArray<PartPin>;
	/** A pin pressed: its note shown. */
	readonly onPin?: (id: string) => void;
}

/**
 * A sequence diagram on the stage, and the person's edits of it (spec §7.4). The stage scrolls, both
 * ways, under the parts floating over it, with the headers pinned at its top as the rows go under
 * them; at the rail's zoom; centred in the room the floating parts leave, else from its top left.
 */
export function Sequence({
	source,
	working,
	editable: allowed,
	caption,
	faded,
	onUnlaid,
	insets,
	tool,
	onTool,
	selected,
	onSelect,
	zoom,
	onDrawn,
	stage,
	dotted,
	phone,
	onComment,
	pins = NO_PINS,
	onPin = unpinned,
}: SequenceProps) {
	// The source the person's last edit left, drawn at once, rather than after typing's pause.
	const [own, setOwn] = useState<string | undefined>(undefined);
	const live = working?.source();
	const drawn = own !== undefined && live === own ? own : source;
	const laid = useLaid(drawn, onUnlaid);

	const [words, setWords] = useState<DrawnWords>(UNDRAWN);
	const [stageHigh, setStageHigh] = useState(0);

	const layout = useMemo(
		() => (laid === undefined ? undefined : layoutOf(laid.model, phone, words)),
		[laid, phone, words],
	);

	const sent = useSentColumns(working?.sent);
	const editable = allowed && working !== undefined;

	const [editing, setEditing] = useState<Editing | null>(null);
	const focusing = useRef<Focusing | null>(null);
	const [drag, setDrag] = useState<Drag | null>(null);
	const dragNow = useRef<Drag | null>(null);
	const [said, setSaid] = useState<Said | null>(null);

	const say = useCallback((words: string, refused: boolean) => {
		setSaid((was) => ({ ...aloud(was ?? SILENT, words), refused }));
	}, []);

	const body = useRef<HTMLDivElement>(null);
	const pinnedAt = useRef<HTMLDivElement>(null);
	const [pinned, setPinned] = useState(false);
	const rowElements = useRef(new Map<number, HTMLElement>());
	const columnElements = useRef(new Map<string, HTMLElement>());
	const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

	// How many lines the names take, and how far the words reach, is known once they are drawn: the rows,
	// the headers and the drawing then grow by it.
	useLayoutEffect(() => {
		const next = drawnWords(pinnedAt.current, body.current, zoom);

		setWords((was) => (sameWords(was, next) ? was : next));
		setStageHigh(body.current?.closest("[data-sequence-stage]")?.clientHeight ?? 0);
	}, [layout, insets, zoom]);

	const focusOn = (part: Part) => {
		if (part.kind === "row") {
			rowElements.current.get(part.nth)?.focus();
		} else if (part.kind === "column") {
			columnElements.current.get(part.id)?.focus();
		}
	};

	// Who each author is in the room: what their marks are drawn in.
	const who = useWho();

	// Who changed what, as of the source drawn: the working source's authors, mapped back to it
	// while typing is drawn after its pause.
	const marks = useMemo(
		() =>
			laid === undefined || working === undefined || live === undefined
				? NO_MARKS
				: marksOf(laid, runsIn(working.authors(), live, laid.source), sent),
		[laid, working, live, sent],
	);

	const chosenRow = selected.find((part) => part.kind === "row");
	const chosenColumn = selected.find((part) => part.kind === "column");
	const selectedRow = chosenRow?.kind === "row" ? chosenRow.nth : undefined;
	const selectedColumn = chosenColumn?.kind === "column" ? chosenColumn.id : undefined;

	// Its size at 100%, for Fit.
	useLayoutEffect(() => {
		if (layout !== undefined) {
			onDrawn({
				width: layout.right - layout.left,
				height: layout.boxHeader + layout.header + layout.height,
			});
		}
	}, [layout, onDrawn]);

	// Focus goes where an edit put it, once the source it left is drawn.
	useLayoutEffect(() => {
		const wanted = focusing.current;

		if (wanted !== null && laid !== undefined && laid.source === wanted.of) {
			focusing.current = null;
			focusOn(wanted.part);
		}
	}, [laid]);

	// An editor learns what its part was once it is drawn, to find it again after someone else's
	// change; one whose part that change took away or rewrote closes, and says so. Both are state
	// adjusted as the drawing changes, while it renders.
	if (editing !== null && laid !== undefined) {
		if (editing.of === laid.source) {
			const was = editing.was === undefined ? whatIs(editing.part, laid.model) : undefined;

			if (was !== undefined) {
				setEditing({ ...editing, was });
			}
		} else if (editing.was !== undefined && placedOn(editing, laid.model, laid.source) === null) {
			setEditing(null);
			say(EDITED_AWAY, true);
		}
	}

	// A refusal stays in view a while; what an edit did is only heard.
	useEffect(() => {
		if (said === null || !said.refused) {
			return undefined;
		}

		const timer = setTimeout(() => setSaid((was) => (was === said ? null : was)), NOTICE_MS);

		return () => clearTimeout(timer);
	}, [said]);

	/**
	 * An edit of the source drawn, patched into its statements and made as one step of the working
	 * document's history. Refused where the drawing is behind the working source (a moment after
	 * someone's change, until it is drawn), and where the patch or the document refuses it or the
	 * patch fails, which the stage then says.
	 */
	const apply = (make: (model: SequenceModel) => SequenceEdit, after: After = {}): boolean => {
		if (!editable || working === undefined || laid === undefined) {
			return false;
		}

		if (working.source() !== laid.source) {
			say(BEHIND, true);

			return false;
		}

		let done: Patched;

		try {
			done = patch(laid.source, laid.map, make(laid.model));
		} catch (error) {
			done = { refused: editFailed(error) };
		}

		if ("refused" in done) {
			say(done.refused, true);

			return false;
		}

		if (working.edit({ changes: done.changes, says: done.says }) === "too-large") {
			say(TOO_LARGE, true);

			return false;
		}

		const next = working.source();
		setOwn(next);
		say(sentence(done.says), false);

		if (after.select !== undefined) {
			onSelect(after.select === null ? [] : [after.select]);
		}

		if (after.focus !== undefined) {
			focusing.current = { part: after.focus, of: next };
		}

		if (after.open !== undefined) {
			setEditing({ part: after.open, of: next });
		}

		return true;
	};

	if (laid === undefined || layout === undefined) {
		return (
			<div
				ref={stage}
				{...{ [LOADING]: "" }}
				className={`absolute inset-0 ${dotted ? "canvas-dots" : ""}`}
			/>
		);
	}

	const { model } = laid;
	const strip = layout.boxHeader + layout.header;

	// Headers that long names make higher than usual stay pinned while they leave the rows half the
	// stage. Higher still, they scroll along: the rows would never all come out from under them, and a
	// yes that waits for all of the diagram (`sight.ts`) would never go.
	const pinsHeaders =
		strip <= BOX_HEADER_HEIGHT + NAMED_HEADER_HEIGHT ||
		strip * zoom <= (stageHigh - insets.top - insets.bottom) / 2;

	const point = (event: { readonly clientX: number; readonly clientY: number }) => {
		const box = body.current?.getBoundingClientRect();

		return {
			x: (event.clientX - (box?.left ?? 0)) / zoom,
			y: (event.clientY - (box?.top ?? 0)) / zoom,
		};
	};

	// -----------------------------------------------------------------------------------------
	// Edits, by what they do.
	// -----------------------------------------------------------------------------------------

	const moveRow = (from: number, to: number) => {
		if (to < 0 || to >= model.rows.length || to === from) {
			return;
		}

		apply((each) => ({ model: each, kind: "move-row", from, to }), {
			select: { kind: "row", nth: to },
			focus: { kind: "row", nth: to },
		});
	};

	const deleteRow = (nth: number) => {
		// What is left at its place, else the row before it: a band's lines all go with its opening.
		const band = layout.bands.find((each) => each.open === nth);

		const gone =
			band === undefined ? 1 : 1 + band.dividers.length + (band.close === undefined ? 0 : 1);

		const next = Math.min(nth, model.rows.length - gone - 1);

		const make = (each: SequenceModel): SequenceEdit => ({
			model: each,
			kind: "delete-row",
			row: nth,
		});

		if (next < 0) {
			apply(make, { select: null });
		} else {
			apply(make, { select: null, focus: { kind: "row", nth: next } });
		}
	};

	const duplicateRow = (nth: number) => {
		apply((each) => ({ model: each, kind: "duplicate-row", row: nth }), {
			select: { kind: "row", nth: nth + 1 },
			focus: { kind: "row", nth: nth + 1 },
		});
	};

	const moveColumn = (id: string, by: number) => {
		const ids = model.columns.map((column) => column.id);
		const at = ids.indexOf(id);
		const to = at + by;

		if (at === -1 || to < 0 || to >= ids.length) {
			return;
		}

		const order = ids.filter((each) => each !== id);
		order.splice(to, 0, id);

		apply((each) => ({ model: each, kind: "order-columns", order }), {
			focus: { kind: "column", id },
		});
	};

	const reorder = (order: ReadonlyArray<string>) => {
		if (order.join("\n") !== model.columns.map((column) => column.id).join("\n")) {
			apply((each) => ({ model: each, kind: "order-columns", order }));
		}
	};

	const retarget = (nth: number, end: "from" | "to", id: string) => {
		const row = model.rows[nth];

		if (row?.kind !== "message" || row[end] === id) {
			return;
		}

		apply(
			(each) => ({
				model: each,
				kind: "retarget",
				row: nth,
				from: end === "from" ? id : row.from,
				to: end === "to" ? id : row.to,
			}),
			{ select: { kind: "row", nth } },
		);
	};

	const stepEnd = (nth: number, end: "from" | "to", by: number) => {
		const row = model.rows[nth];

		if (row?.kind !== "message") {
			return;
		}

		const at = model.columns.findIndex((column) => column.id === row[end]);
		const next = model.columns[at + by];

		if (next !== undefined) {
			retarget(nth, end, next.id);
		}
	};

	const deleteColumn = (id: string) => {
		apply((each) => ({ model: each, kind: "delete-participant", id }), { select: null });
	};

	const addMessage = (from: string, to: string, at: number) => {
		onTool("select");
		apply(
			(each) => ({
				model: each,
				kind: "add-message",
				at,
				message: { from, to, text: NEW_MESSAGE, arrow: "->>" },
			}),
			{ select: { kind: "row", nth: at }, open: { kind: "row", nth: at } },
		);
	};

	const addNote = (over: string, at: number) => {
		onTool("select");
		apply(
			(each) => ({
				model: each,
				kind: "add-note",
				at,
				note: { over: [over], placement: "over", text: NEW_NOTE },
			}),
			{ select: { kind: "row", nth: at }, open: { kind: "row", nth: at } },
		);
	};

	const addColumn = () => {
		onTool("select");

		const id = newId(
			NEW_PARTICIPANT,
			"sequence",
			model.columns.map((column) => column.id),
		);

		apply((each) => ({ model: each, kind: "add-participant", name: NEW_PARTICIPANT }), {
			select: { kind: "column", id },
			open: { kind: "column", id },
		});
	};

	const keyed = (
		event: KeyboardEvent,
		key: SequenceKey | null,
		run: (key: SequenceKey) => void,
	) => {
		// Only the part's own keys: none typed in a field in it.
		if (key === null || event.target !== event.currentTarget || !editable) {
			return;
		}

		event.preventDefault();
		event.stopPropagation();
		run(key);
	};

	// -----------------------------------------------------------------------------------------
	// Pointers.
	// -----------------------------------------------------------------------------------------

	const startDrag = (event: PointerEvent<HTMLElement>, made: Drag) => {
		event.currentTarget.setPointerCapture(event.pointerId);
		dragNow.current = made;
		setDrag(made);
	};

	const moveDrag = (event: PointerEvent<HTMLElement>) => {
		const was = dragNow.current;

		if (was === null) {
			return;
		}

		let next: Drag;

		if (was.kind === "message") {
			const at = point(event);
			next = {
				...was,
				toX: at.x,
				toY: at.y,
				moved: was.moved || Math.hypot(at.x - was.x, at.y - was.y) >= was.threshold,
			};
		} else {
			const by = ((was.kind === "row" ? event.clientY : event.clientX) - was.start) / zoom;
			next = { ...was, by, moved: was.moved || Math.abs(by) >= was.threshold };
		}

		dragNow.current = next;
		setDrag(next);
	};

	const endDrag = (event: PointerEvent<HTMLElement>, cancelled = false) => {
		moveDrag(event);
		const done = dragNow.current;
		dragNow.current = null;
		setDrag(null);

		if (done === null || !done.moved || cancelled) {
			return;
		}

		switch (done.kind) {
			case "row": {
				const place = layout.rows[done.nth];

				if (place !== undefined) {
					moveRow(done.nth, slotAt(layout, place.top + place.height / 2 + done.by, done.nth));
				}

				break;
			}

			case "column": {
				const column = layout.columns.find((each) => each.id === done.id);

				if (column !== undefined) {
					reorder(orderWith(layout, done.id, column.centre + done.by));
				}

				break;
			}

			case "end": {
				const place = layout.rows[done.nth];
				const x = (done.end === "from" ? place?.from : place?.to) ?? 0;
				const to = columnAt(layout, x + done.by);

				if (to !== undefined) {
					retarget(done.nth, done.end, to.id);
				}

				break;
			}

			case "message": {
				const to = columnAt(layout, done.toX);

				if (to !== undefined) {
					addMessage(done.from, to.id, slotAt(layout, done.y));
				}

				break;
			}
		}
	};

	// A part's drag is its own: its pointer's moves go no further, to the stage's.
	const dragHandlers = {
		onPointerMove: (event: PointerEvent<HTMLElement>) => {
			event.stopPropagation();
			moveDrag(event);
		},
		onPointerUp: (event: PointerEvent<HTMLElement>) => {
			event.stopPropagation();
			endDrag(event);
		},
		onPointerCancel: (event: PointerEvent<HTMLElement>) => {
			event.stopPropagation();
			endDrag(event, true);
		},
	};

	// The stage's rows take a new message's drag, and only that.
	const bodyMove = (event: PointerEvent<HTMLElement>) => {
		if (dragNow.current?.kind === "message") {
			moveDrag(event);
		}
	};

	const bodyUp = (event: PointerEvent<HTMLElement>) => {
		if (dragNow.current?.kind === "message") {
			endDrag(event);
		}
	};

	const bodyCancel = (event: PointerEvent<HTMLElement>) => {
		if (dragNow.current?.kind === "message") {
			endDrag(event, true);
		}
	};

	// The stage's own pointer: Pan scrolls it; the message tool draws a new message from a lifeline.
	const stageDown = (event: PointerEvent<HTMLDivElement>) => {
		if (tool !== "pan") {
			return;
		}

		const scroller = event.currentTarget;
		scroller.setPointerCapture(event.pointerId);
		pan.current = {
			x: event.clientX,
			y: event.clientY,
			left: scroller.scrollLeft,
			top: scroller.scrollTop,
		};
	};

	const stageMove = (event: PointerEvent<HTMLDivElement>) => {
		const from = pan.current;

		if (from === null) {
			return;
		}

		event.currentTarget.scrollLeft = from.left - (event.clientX - from.x);
		event.currentTarget.scrollTop = from.top - (event.clientY - from.y);
	};

	const stageUp = () => {
		pan.current = null;
	};

	const bodyDown = (event: PointerEvent<HTMLDivElement>) => {
		if (!editable || tool !== "message" || event.button !== 0) {
			return;
		}

		const at = point(event);
		const from = columnAt(layout, at.x);

		if (from !== undefined) {
			startDrag(event, {
				kind: "message",
				from: from.id,
				x: at.x,
				y: at.y,
				toX: at.x,
				toY: at.y,
				moved: false,
				threshold: thresholdOf(event),
			});
		}
	};

	const bodyClick = (event: MouseEvent<HTMLDivElement>) => {
		if (tool === "note" && editable) {
			const at = point(event);
			const over = columnAt(layout, at.x);

			if (over !== undefined) {
				addNote(over.id, slotAt(layout, at.y));
			}

			return;
		}

		// A click on the stage itself, not on a part of it, clears the selection.
		if (tool === "select" && event.target === event.currentTarget && selected.length > 0) {
			onSelect([]);
		}
	};

	// Whether the headers are pinned: scrolled to where they stick, under what floats over the stage.
	const stageScroll = (event: UIEvent<HTMLDivElement>) => {
		const scroller = event.currentTarget;
		const top = pinnedAt.current?.getBoundingClientRect().top;

		const stuck =
			pinsHeaders &&
			top !== undefined &&
			scroller.scrollTop > 0 &&
			top - scroller.getBoundingClientRect().top <= insets.top + 0.5;

		setPinned(stuck);
	};

	const stageKey = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key !== "Escape") {
			return;
		}

		if (tool !== "select") {
			onTool("select");
		} else if (selected.length > 0) {
			onSelect([]);
		} else {
			return;
		}

		event.preventDefault();
	};

	// -----------------------------------------------------------------------------------------
	// What is drawn.
	// -----------------------------------------------------------------------------------------

	const bandOf = (nth: number): BandPlace | undefined =>
		layout.bands.find(
			(band) => band.open === nth || band.dividers.some((divider) => divider.nth === nth),
		);

	const editingNow = editing === null ? null : placedOn(editing, laid.model, laid.source);

	// The editor stays the same field while someone else's change moves its part, its words kept.
	const editorKey = editing === null ? "" : `${editing.of.length}-${JSON.stringify(editing.part)}`;

	const closeEditor = (part: Part) => {
		setEditing(null);
		focusOn(part);
	};

	const rowEditor = (place: RowPlace) => {
		const { row, nth } = place;

		if (row.kind === "close") {
			return null;
		}

		const { label, required } = wordsOf(row);
		const band = bandOf(nth);
		const part: Part = { kind: "row", nth };

		const style = editorPlace(place, band);

		return (
			<Editor
				key={`row-${editorKey}`}
				label={label}
				initial={row.text}
				required={required}
				style={style}
				onCancel={() => closeEditor(part)}
				onDone={(text) => {
					const landed = apply((each) => ({ model: each, kind: "edit-row", row: nth, text }), {
						focus: part,
					});

					if (landed) {
						setEditing(null);
					}

					return landed;
				}}
			/>
		);
	};

	const columnEditor = (column: ColumnPlace) => {
		const part: Part = { kind: "column", id: column.id };
		const width = Math.max(column.width + 40, 280);

		return (
			<Editor
				key={`column-${column.id}`}
				label="Name"
				initial={column.name}
				required
				style={{ left: column.centre - width / 2, top: layout.boxHeader, width }}
				onCancel={() => closeEditor(part)}
				onDone={(text) => {
					const landed = apply(
						(each) => ({ model: each, kind: "rename-participant", id: column.id, alias: text }),
						{
							focus: part,
						},
					);

					if (landed) {
						setEditing(null);
					}

					return landed;
				}}
			/>
		);
	};

	const toolbarFor = (place: RowPlace) => {
		const { row, nth } = place;

		if (row.kind === "close" || (!editable && onComment === undefined)) {
			return null;
		}

		const part: Part = { kind: "row", nth };

		const actions: Array<Action> = editable
			? [
					{ name: "Edit", icon: PencilSimple, run: () => setEditing({ part, of: laid.source }) },
					...(movable(row)
						? [{ name: "Duplicate", icon: Copy, run: () => duplicateRow(nth) }]
						: []),
					{ name: "Delete", icon: Trash, run: () => deleteRow(nth) },
				]
			: [];

		const toolbar = (sticky: boolean) => (
			<Toolbar
				name={`Row ${nth + 1}`}
				actions={actions}
				onComment={onComment === undefined ? undefined : () => onComment(part)}
				place={sticky ? "sticky" : "absolute"}
				// Kept clear of the rail and an open source panel as the stage scrolls under them.
				style={sticky ? { right: (insets.right + 8) / zoom } : { left: 0, top: 0 }}
			/>
		);

		// Past the row's right end where the columns are too few to hold it beside the row's words.
		if (layout.columns.length < FEW_COLUMNS) {
			return (
				<div
					className="pointer-events-none absolute z-[4] h-10"
					style={{ left: layout.width + 8, top: place.top + (place.height - 40) / 2 }}
				>
					{toolbar(false)}
				</div>
			);
		}

		// At the row's right end, in it, or at the right of what the stage shows of the row.
		return (
			<div
				className="pointer-events-none absolute left-0 z-[4] flex items-center justify-end pr-1"
				style={{ top: place.top, height: place.height, width: layout.width }}
			>
				{toolbar(true)}
			</div>
		);
	};

	const columnToolbar = (column: ColumnPlace) => {
		if (!editable && onComment === undefined) {
			return null;
		}

		const part: Part = { kind: "column", id: column.id };

		const actions: Array<Action> = editable
			? [
					{ name: "Edit", icon: PencilSimple, run: () => setEditing({ part, of: laid.source }) },
					{ name: "Delete", icon: Trash, run: () => deleteColumn(column.id) },
				]
			: [];

		return (
			<Toolbar
				name={`Participant ${column.name}`}
				actions={actions}
				onComment={onComment === undefined ? undefined : () => onComment(part)}
				place="absolute"
				style={{ left: column.x, top: strip + 6 }}
			/>
		);
	};

	const ends = (place: RowPlace) => {
		const { row, nth } = place;

		if (row.kind !== "message" || !editable) {
			return null;
		}

		const self = row.from === row.to;
		const extra = LINE_HEIGHT * (place.lines - 1);

		const handles: ReadonlyArray<{
			readonly end: "from" | "to";
			readonly x: number;
			readonly y: number;
		}> = [
			{ end: "from", x: place.from ?? 0, y: place.top + (self ? 26 : 32) + extra },
			{ end: "to", x: place.to ?? 0, y: place.top + (self ? 40 : 32) + extra },
		];

		return handles.map(({ end, x, y }) => {
			const id = row[end];
			const name = layout.columns.find((column) => column.id === id)?.name ?? id;
			const by = drag?.kind === "end" && drag.nth === nth && drag.end === end ? drag.by : 0;

			return (
				<span
					key={end}
					role="button"
					tabIndex={0}
					aria-label={markedText(`${end === "from" ? "From" : "To"} ${name}`)}
					className="group/end absolute z-[4] flex size-6 cursor-ew-resize touch-none items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-(--loopback-avatar-me)"
					style={{ left: x - 12 + by, top: y - 12 }}
					onPointerDown={(event) => {
						if (event.button === 0) {
							event.stopPropagation();
							startDrag(event, {
								kind: "end",
								nth,
								end,
								start: event.clientX,
								by: 0,
								moved: false,
								threshold: thresholdOf(event),
							});
						}
					}}
					{...dragHandlers}
					onKeyDown={(event) =>
						keyed(event, endKey(pressed(event)), (key) => {
							if (key.kind === "move") {
								stepEnd(nth, end, key.by);
							}
						})
					}
				>
					{/* Drawn while it is pointed at, focused or dragged: the selected row is as d2 draws it. */}
					<span
						className={`size-2.5 rounded-full border-[1.5px] border-(--loopback-avatar-me) bg-[#0b0b0d] ${
							by === 0
								? "opacity-0 group-hover/end:opacity-100 group-focus-visible/end:opacity-100"
								: ""
						}`}
					/>
				</span>
			);
		});
	};

	const rowAt = (place: RowPlace) => {
		const { row, nth, top, height } = place;

		if (row.kind === "close") {
			return null;
		}

		const chosen = selectedRow === nth;
		const author = marks.rows.get(nth);
		// Who changed it, in their colour: the person's white, another person's tone, grey for no one present.
		const mark = author === undefined ? undefined : who(author);
		const mine = mark?.kind === "me";
		const rowPins = pinsOn(pins, { kind: "row", nth });
		const grip = editable && movable(row);
		const dragged = drag?.kind === "row" && drag.nth === nth ? drag : null;

		return (
			<div
				key={`row-${nth}`}
				ref={(element) => {
					if (element === null) {
						rowElements.current.delete(nth);
					} else {
						rowElements.current.set(nth, element);
					}
				}}
				role="group"
				tabIndex={0}
				aria-label={markedText(rowWords(model, nth))}
				data-row={nth}
				{...(chosen ? { "data-selected": "" } : {})}
				{...(mark === undefined ? {} : { "data-mark": mark.kind })}
				className={`group/row absolute left-0 outline-none focus-visible:ring-2 focus-visible:ring-(--loopback-avatar-me) focus-visible:ring-inset ${
					chosen ? "bg-[#ffffff0a]" : "hover:bg-[#ffffff05]"
				} ${dragged === null ? "" : "z-[3] opacity-80"}`}
				style={{
					top,
					height,
					width: layout.width,
					transform: dragged === null ? undefined : `translateY(${dragged.by}px)`,
				}}
				onFocus={(event) => {
					if (event.target === event.currentTarget && !chosen) {
						onSelect([{ kind: "row", nth }]);
					}
				}}
				onClick={() => {
					if (tool === "select" && !chosen) {
						onSelect([{ kind: "row", nth }]);
					}
				}}
				onDoubleClick={() => {
					if (editable && tool === "select") {
						setEditing({ part: { kind: "row", nth }, of: laid.source });
					}
				}}
				onKeyDown={(event) =>
					keyed(event, rowKey(pressed(event)), (key) => {
						switch (key.kind) {
							case "edit":
								setEditing({ part: { kind: "row", nth }, of: laid.source });
								break;
							case "move":
								moveRow(nth, nth + key.by);
								break;
							case "delete":
								deleteRow(nth);
								break;
							case "duplicate":
								duplicateRow(nth);
								break;
						}
					})
				}
			>
				{mark === undefined ? null : (
					<span
						aria-hidden
						data-edge=""
						className="absolute top-0 left-0 h-full w-[3px]"
						style={{ background: colorOf(mark) }}
						{...(mark.kind === "unknown" ? { title: UNKNOWN_WORDS } : {})}
					/>
				)}
				<RowDrawing
					place={{ ...place, top: 0 }}
					band={bandOf(nth)}
					strong={chosen}
					mine={mine}
					tone={mark?.kind === "peer" ? colorOf(mark) : undefined}
					pins={rowPins.length === 0 ? undefined : <NotePins pins={rowPins} onPress={onPin} />}
				/>
				{grip ? (
					<span
						data-grip=""
						aria-hidden
						className={`absolute top-0 left-1.5 flex h-full w-6 cursor-grab touch-none items-center justify-center text-(--loopback-body) active:cursor-grabbing ${
							chosen || mine || dragged !== null ? "" : "opacity-0 group-hover/row:opacity-100"
						}`}
						onPointerDown={(event) => {
							if (tool === "select" && event.button === 0) {
								event.stopPropagation();
								startDrag(event, {
									kind: "row",
									nth,
									start: event.clientY,
									by: 0,
									moved: false,
									threshold: thresholdOf(event),
								});
							}
						}}
						{...dragHandlers}
					>
						<DotsSixVertical size={18} weight="bold" />
					</span>
				) : null}
			</div>
		);
	};

	const rowDrag = drag?.kind === "row" && drag.moved ? drag : null;

	// Where a dragged row would land: the top of the row it would go before, else under the last.
	const dropLine = (() => {
		if (rowDrag === null) {
			return undefined;
		}

		const place = layout.rows[rowDrag.nth];

		if (place === undefined) {
			return undefined;
		}

		const others = layout.rows.filter((row) => row.nth !== rowDrag.nth);
		const slot = slotAt(layout, place.top + place.height / 2 + rowDrag.by, rowDrag.nth);
		const before = others[slot];
		const last = others.at(-1);

		return before === undefined ? (last === undefined ? 0 : last.top + last.height) : before.top;
	})();

	const adding = drag?.kind === "message" && drag.moved ? drag : null;

	const addingFrom =
		adding === null ? undefined : layout.columns.find((column) => column.id === adding.from);

	const header = (column: ColumnPlace) => {
		const chosen = selectedColumn === column.id;
		const author = marks.columns.get(column.id);
		const mark = author === undefined ? undefined : who(author);
		const dragged = drag?.kind === "column" && drag.id === column.id ? drag : null;

		return (
			<div
				key={column.id}
				ref={(element) => {
					if (element === null) {
						columnElements.current.delete(column.id);
					} else {
						columnElements.current.set(column.id, element);
					}
				}}
				role="group"
				tabIndex={0}
				aria-label={markedText(columnWords(column))}
				data-column={column.id}
				{...(chosen ? { "data-selected": "" } : {})}
				{...(mark === undefined ? {} : { "data-mark": mark.kind })}
				{...(mark?.kind === "unknown" ? { title: UNKNOWN_WORDS } : {})}
				className={`absolute flex flex-col items-center justify-center rounded-[10px] border bg-[#18191d] px-3 focus-visible:outline-2 focus-visible:outline-(--loopback-avatar-me) ${
					chosen ? "border-[#ffffff99]" : "border-[#ffffff1f]"
				} ${editable && tool === "select" ? "cursor-grab active:cursor-grabbing" : ""} ${
					chosen && editable ? "touch-none" : ""
				} ${dragged === null ? "" : "z-[3]"}`}
				style={{
					left: column.x,
					top: layout.boxHeader,
					width: column.width,
					height: layout.header,
					boxShadow: [
						"0 4px 14px #00000066",
						...(mark === undefined ? [] : [`0 0 0 2px ${colorOf(mark)}`]),
						...(chosen ? ["0 0 0 5px #ffffff26"] : []),
					].join(", "),
					transform: dragged === null ? undefined : `translateX(${dragged.by}px)`,
				}}
				onFocus={(event) => {
					if (event.target === event.currentTarget && !chosen) {
						onSelect([{ kind: "column", id: column.id }]);
					}
				}}
				onClick={() => {
					if (tool === "select" && !chosen) {
						onSelect([{ kind: "column", id: column.id }]);
					}
				}}
				onDoubleClick={() => {
					if (editable && tool === "select") {
						setEditing({ part: { kind: "column", id: column.id }, of: laid.source });
					}
				}}
				onPointerDown={(event) => {
					if (editable && tool === "select" && event.button === 0) {
						startDrag(event, {
							kind: "column",
							id: column.id,
							start: event.clientX,
							by: 0,
							moved: false,
							threshold: thresholdOf(event),
						});
					}
				}}
				{...dragHandlers}
				onKeyDown={(event) =>
					keyed(event, headerKey(pressed(event)), (key) => {
						switch (key.kind) {
							case "edit":
								setEditing({ part: { kind: "column", id: column.id }, of: laid.source });
								break;
							case "move":
								moveColumn(column.id, key.by);
								break;
							case "delete":
								deleteColumn(column.id);
								break;
							case "duplicate":
								break;
						}
					})
				}
			>
				<span
					data-head-words=""
					className="max-w-full text-center text-[15px] leading-5 font-semibold wrap-anywhere text-kumo-strong"
				>
					<Characters words={column.name.replaceAll("\n", " ")} />
				</span>
				{column.second === undefined ? null : (
					<span
						data-head-words=""
						className="max-w-full text-center text-[14px] leading-5 wrap-anywhere text-kumo-subtle"
					>
						<Characters words={column.second} />
					</span>
				)}
				<NotePins
					pins={pinsOn(pins, { kind: "column", id: column.id })}
					onPress={onPin}
					className="absolute top-0 right-0 translate-x-1/2 -translate-y-1/2"
				/>
			</div>
		);
	};

	const selectedPlace = selectedRow === undefined ? undefined : layout.rows[selectedRow];
	const selectedHeader = layout.columns.find((column) => column.id === selectedColumn);

	const chrome: ReactNode = (
		<>
			{selectedPlace === undefined || editingNow !== null ? null : (
				<>
					{drag === null ? toolbarFor(selectedPlace) : null}
					{ends(selectedPlace)}
				</>
			)}
			{editingNow?.kind === "row"
				? (() => {
						const place = layout.rows[editingNow.nth];

						return place === undefined ? null : rowEditor(place);
					})()
				: null}
		</>
	);

	const editingColumn =
		editingNow?.kind === "column"
			? layout.columns.find((column) => column.id === editingNow.id)
			: undefined;

	return (
		<>
			<div
				ref={stage}
				data-sequence-stage=""
				onPointerDown={stageDown}
				onPointerMove={stageMove}
				onPointerUp={stageUp}
				onPointerCancel={stageUp}
				onKeyDown={stageKey}
				onScroll={stageScroll}
				className={`absolute inset-0 overflow-auto ${dotted ? "canvas-dots" : ""} ${
					tool === "pan" ? "cursor-grab active:cursor-grabbing" : ""
				}`}
			>
				<div
					className="box-border flex min-h-full w-max min-w-full items-center-safe justify-center-safe"
					style={{
						paddingTop: insets.top,
						paddingRight: insets.right,
						paddingBottom: insets.bottom,
						paddingLeft: insets.left,
					}}
				>
					<div style={{ zoom }} className={faded ? "opacity-50" : ""}>
						<div
							role="group"
							aria-label={caption ?? "A sequence diagram"}
							className="relative"
							style={{ width: layout.right - layout.left }}
						>
							{/*
							 * The headers, pinned at the top of the stage as the rows scroll under them, on
							 * the stage's ground once they are, so no row's words show between them.
							 */}
							<div
								ref={pinnedAt}
								className={`${pinsHeaders ? "sticky" : "relative"} z-[3] ${
									pinned ? "bg-(--loopback-ground,#0b0b0d) shadow-[0_1px_0_#ffffff1f]" : ""
								}`}
								style={{ top: pinsHeaders ? insets.top / zoom : undefined, height: strip }}
							>
								<div
									data-sequence-headers=""
									className={`relative h-full ${tool === "participant" && editable ? "cursor-copy" : ""}`}
									style={{ marginLeft: -layout.left, width: layout.width }}
									onClick={() => {
										if (tool === "participant" && editable) {
											addColumn();
										}
									}}
								>
									{layout.boxes.map((box) => (
										<span
											key={`${box.name}-${box.left}`}
											className="absolute top-0 flex items-end border-b border-[#ffffff1f] px-2 pb-1 text-[14px] leading-5 font-semibold text-kumo-subtle"
											style={{
												left: box.left,
												width: box.right - box.left,
												height: layout.boxHeader - 8,
											}}
										>
											<span data-box-words="" className="min-w-0 wrap-anywhere">
												<Characters words={box.name} />
											</span>
										</span>
									))}
									{layout.columns.map(header)}
									{selectedHeader === undefined || editingNow !== null || drag !== null
										? null
										: columnToolbar(selectedHeader)}
									{editingColumn === undefined ? null : columnEditor(editingColumn)}
								</div>
							</div>
							<div
								ref={body}
								data-sequence-body=""
								className={`relative ${tool === "message" || tool === "note" ? "cursor-crosshair" : ""} ${
									editable && tool === "message" ? "touch-none" : ""
								}`}
								style={{ marginLeft: -layout.left, width: layout.width, height: layout.height }}
								onPointerDown={bodyDown}
								onPointerMove={bodyMove}
								onPointerUp={bodyUp}
								onPointerCancel={bodyCancel}
								onClick={bodyClick}
							>
								<svg
									aria-hidden
									className="pointer-events-none absolute top-0 left-0 overflow-visible"
									width={layout.width}
									height={layout.height}
								>
									{layout.boxes.map((box) => (
										<rect
											key={`${box.name}-${box.left}`}
											x={box.left}
											y={-strip}
											width={box.right - box.left}
											height={layout.height + strip}
											rx={12}
											fill="#ffffff05"
										/>
									))}
									{layout.columns.map((column) => (
										<line
											key={column.id}
											x1={column.centre}
											y1={0}
											x2={column.centre}
											y2={layout.height}
											stroke={HAIRLINE}
											strokeWidth={1}
										/>
									))}
									{layout.bands.map((band) => (
										<g key={band.open}>
											<rect
												x={band.left}
												y={band.top}
												width={band.right - band.left}
												height={band.bottom - band.top}
												rx={10}
												fill="#ffffff05"
												stroke={HAIRLINE}
											/>
											{band.dividers.map((divider) => (
												<line
													key={divider.nth}
													x1={band.left}
													y1={divider.y}
													x2={band.right}
													y2={divider.y}
													stroke={HAIRLINE}
													strokeDasharray={DOTTED}
												/>
											))}
										</g>
									))}
									{dropLine === undefined ? null : (
										<line
											x1={0}
											y1={dropLine}
											x2={layout.width}
											y2={dropLine}
											stroke={MINE}
											strokeWidth={2}
										/>
									)}
									{adding === null || addingFrom === undefined ? null : (
										<line
											x1={addingFrom.centre}
											y1={adding.y}
											x2={adding.toX}
											y2={adding.y}
											stroke={MINE}
											strokeWidth={MINE_WIDTH}
											strokeDasharray={DOTTED}
										/>
									)}
								</svg>
								{layout.rows.map(rowAt)}
								{chrome}
							</div>
						</div>
					</div>
				</div>
			</div>
			<p role="status" className="sr-only">
				{heard(said ?? SILENT)}
			</p>
			{said?.refused === true ? (
				<div
					{...{ [OURS]: "" }}
					aria-hidden
					className="pointer-events-none absolute z-20 flex justify-center px-3"
					style={{ left: insets.left, right: insets.right, bottom: insets.bottom }}
				>
					<p className="max-w-[480px] rounded-[10px] border border-(--loopback-dock-edge,#ffffff1f) bg-(--loopback-dock,#26272deb) px-3 py-2 text-[14px] leading-5 text-kumo-default shadow-[0_8px_24px_#00000066]">
						{said.words}
					</p>
				</div>
			) : null}
		</>
	);
}
