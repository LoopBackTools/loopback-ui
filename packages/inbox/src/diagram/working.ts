import { collab, receiveUpdates, sendableUpdates } from "@codemirror/collab";
import {
	history,
	historyField,
	isolateHistory,
	redo as redoCommand,
	redoDepth,
	undo as undoCommand,
	undoDepth,
} from "@codemirror/commands";
import { ChangeSet, EditorState, StateEffect, Text, Transaction } from "@codemirror/state";
import type { EditorSelection, Extension } from "@codemirror/state";
import {
	askKey,
	diagramEdits,
	lineDiff,
	MAX_ASK_BYTES,
	MAX_EDIT_INSERT_BYTES,
	MAX_FRAME_BYTES,
} from "@loopbacktools/client";
import type {
	AskRef,
	Change,
	Edited,
	EditedDiagram,
	EditIn,
	Refused,
	SourceOut,
} from "@loopbacktools/client";
import { mermaidFences } from "@loopbacktools/client";
import { Option, Schema } from "effect";
import type { Types } from "effect";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { carriedOn } from "../asks.ts";
import type { DiagramAsk, KnownAsk } from "../asks.ts";
import { useMe } from "../people.tsx";
import type { NotedAsk } from "../review/place.ts";
import type { Edits } from "../review/reply.ts";
import { keptLaid, keptViews } from "./canvas/kept.ts";
import { parsed, read } from "./mermaid.ts";
import { cut } from "./statements.ts";
import type { Statement } from "./statements.ts";
import { familyOf } from "./types.ts";
import type { Family } from "./types.ts";

/**
 * The working source of each diagram of the version shown (spec §4.7, §11.4): one `EditorState` a
 * diagram, which the drawing, the statement map and the source panel all read, with
 * `@codemirror/collab` keeping the tab's edits in the room's order and `@codemirror/commands`'
 * history keeping the person's own steps. The room orders every edit; the tab sends its own one at a
 * time and hears everyone's.
 */

/** Who made a change: the person (in this tab or another of theirs), someone else, or no one present. */
export type Author =
	| { readonly kind: "me" }
	| { readonly kind: "peer"; readonly id: string }
	| { readonly kind: "unknown" };

/**
 * What the person is told of their edits (§11.5, §4.7, §11.4, §11.2): another's change to a statement
 * came first and theirs there was undone; an Undo clashed with someone's change and was not applied;
 * their last change may not have reached the others; or the room refused it.
 */
export type Notice =
	| { readonly kind: "dropped"; readonly by: string; readonly line: number }
	| { readonly kind: "undo-clashed"; readonly by: string }
	| { readonly kind: "maybe-lost" }
	| { readonly kind: "too-large" }
	| { readonly kind: "cannot-edit" }
	| { readonly kind: "invalid" };

/**
 * An edit made on the drawing: its changes to the source as it is now (offsets into it, sorted, not
 * overlapping), what it did in the sender's words, and for a move, how to make it again on another
 * source, should someone else's change to the same statement come first.
 */
export interface DrawingEdit {
	readonly changes: ReadonlyArray<Change>;
	readonly says: string;
	readonly remake?: (source: string) => ReadonlyArray<Change> | null;
}

export interface WorkingDocument {
	readonly version: number;
	readonly block: number;
	/** Which of the block's Mermaid fences it is, for a plan's fence; none for a diagram block. */
	readonly fence: number | undefined;
	/** The source as the agent sent it: rev 0. */
	readonly sent: string;
	state(): EditorState;
	source(): string;
	/** The room's rev this tab has confirmed: every edit up to it is the room's. */
	rev(): number;
	/** Whether the source differs from the agent's. */
	changed(): boolean;
	/** Each run of the source changed since the agent sent it, with who changed it last. */
	authors(): ReadonlyArray<{ readonly from: number; readonly to: number; readonly author: Author }>;
	/** Hears every change of the state, the tab's own and the room's. */
	subscribe(listener: () => void): () => void;
	/**
	 * Hears each change of the source as it lands, the person's own, a peer's, an Undo or a Redo: the
	 * source as it was, and the changes that made it the source now (`changesBetween`), for what is
	 * held by where it is in the source to follow it.
	 */
	changes(listener: (before: Text, change: ChangeSet) => void): () => void;
	notices(listener: (notice: Notice) => void): () => void;
	/** Hears each Undo or Redo of the person's that is applied, for it to be said to them. */
	onStepped(listener: (side: "undo" | "redo") => void): () => void;
	/**
	 * A drawing edit, as one step of the history. It is refused `too-large` where it would insert more
	 * than the insert limit, leave the source larger than a diagram holds, or make a frame larger than
	 * the room reads (`MAX_FRAME_BYTES`), each in UTF-8. It is sent after any Undo or Redo before it,
	 * once Mermaid has passed that.
	 */
	edit(edit: DrawingEdit): "applied" | "too-large";
	/**
	 * Typing in the source panel: a transaction made on `state()`. A step of it closes after a second
	 * without a key. It is held from the room until the source parses again (`release` sends it as it
	 * stands). The panel's Undo and Redo call `undo` and `redo`, not the history's own commands.
	 */
	dispatch(transaction: Transaction): void;
	/**
	 * The person's last step undone, mapped over everyone's since. One that would go over a statement
	 * someone else changed since the step is not applied, and the step is dropped (`clashed`), as is
	 * one past the room's caps (`too-large`). Any other is applied but held from the room until
	 * Mermaid says what it left parses; one that doesn't is taken back, with `undo-clashed`.
	 */
	undo(): "undone" | "nothing" | "clashed" | "too-large";
	redo(): "redone" | "nothing" | "clashed" | "too-large";
	/**
	 * Sends the tab's own edits through `send`, one at a time, each as the room answers the last, once
	 * the room has admitted the tab. Detaching forgets the connection: nothing is sent again until
	 * `admitted` names the next one.
	 */
	attach(send: (frame: EditIn) => void): () => void;
	/** The room admitted this tab: `client` is the connection's id, one more the tab holds as its own; `you` the person. */
	admitted(client: string, you: string): void;
	receive(frame: Edited | SourceOut | Refused): void;
	/** Sends typing that doesn't parse as it stands; never an Undo or Redo Mermaid hasn't passed. */
	release(): void;
	/**
	 * The source a verdict carries: the working source less any Undo or Redo Mermaid hasn't passed,
	 * the tab's edits after it made on what is left, as the room would take them.
	 */
	sendable(): string;
	/**
	 * Waits up to `ms` for the room to confirm every edit of the tab's, typing held included, and an
	 * Undo or Redo once Mermaid passes it.
	 */
	settled(ms: number): Promise<"confirmed" | "unconfirmed">;
}

export interface WorkingOptions {
	readonly version: number;
	readonly block: number;
	/**
	 * Which of the block's Mermaid fences it is, from 1, for a diagram that is a fence in a plan's
	 * markdown (`mermaidFences`): none for a diagram block.
	 */
	readonly fence?: number;
	/** The source as the agent sent it. */
	readonly source: string;
	/** Whether Mermaid takes a source: what typing waits on before the room hears it. */
	readonly parses: (source: string) => Promise<boolean>;
	/** The family of the diagram's editor, which says how its source is cut into statements. */
	readonly family: Family;
	/** The most an edit may insert, in UTF-8 bytes: the room's own limit, unless a test says. */
	readonly insertLimit?: number;
}

/**
 * Lines end only at `\n`, so a source with `\r\n` keeps its `\r`s and every offset is the room's,
 * which counts UTF-16 units of the source as it is.
 */
const LINES = EditorState.lineSeparator.of("\n");

/** Spec §4.7: a step of typing closes after a second without a key, and at least 100 are kept. */
const HISTORY = { minDepth: 100, newGroupDelay: 1000 };

const ME: Author = { kind: "me" };

const UNKNOWN: Author = { kind: "unknown" };

const bytesOf = (text: string): number => new TextEncoder().encode(text).length;

/** The room's `Change`s as a CodeMirror change set on a document of `length`. */
const changeSetOf = (changes: ReadonlyArray<Change>, length: number): ChangeSet =>
	ChangeSet.of(
		changes.map(({ from, to, insert }) => ({ from, to, insert })),
		length,
		"\n",
	);

/** A change set as the room's `Change`s: offsets into the document before it, sorted. */
const changesOf = (set: ChangeSet): Array<Change> => {
	const changes: Array<Change> = [];

	set.iterChanges((from, to, _fromB, _toB, inserted) => {
		changes.push({ from, to, insert: inserted.toString() });
	});

	return changes;
};

/**
 * A changed run of the source, who made it, and the rev the room ordered it at. `by` is the person,
 * none for a change the tab has only in a `source` frame; `own` says this tab made it.
 */
interface Mark {
	readonly from: number;
	readonly to: number;
	readonly author: Author;
	readonly by: string | undefined;
	readonly own: boolean;
	readonly rev: number;
}

interface Run {
	readonly from: number;
	readonly to: number;
}

/** What of a run another run leaves: the text it doesn't cover, or a point it doesn't hold. */
const outside = (piece: Run, run: Run): Array<Run> => {
	if (piece.from === piece.to) {
		return run.from <= piece.from && piece.from <= run.to ? [] : [piece];
	}

	if (run.from === run.to) {
		return [piece];
	}

	return [
		{ from: piece.from, to: Math.min(piece.to, run.from) },
		{ from: Math.max(piece.from, run.to), to: piece.to },
	].filter((each) => each.from < each.to);
};

/** Marks carried over a change, and the runs the change wrote marked as `made` says. */
const marked = (
	marks: ReadonlyArray<Mark>,
	changes: ChangeSet,
	made: Omit<Mark, "from" | "to">,
): Array<Mark> => {
	const runs: Array<Run> = [];

	changes.iterChangedRanges((_fromA, _toA, from, to) => {
		runs.push({ from, to });
	});

	const kept = marks.flatMap((mark) => {
		const from = changes.mapPos(mark.from, 1);
		let pieces: Array<Run> = [{ from, to: Math.max(from, changes.mapPos(mark.to, -1)) }];

		for (const run of runs) {
			pieces = pieces.flatMap((piece) => outside(piece, run));
		}

		return pieces.map((piece) => ({ ...mark, ...piece }));
	});

	return [...kept, ...runs.map((run) => ({ ...made, ...run }))].sort(
		(a, b) => a.from - b.from || a.to - b.to,
	);
};

/** Where each line of a source starts, and one past its end. */
const lineStarts = (source: string): Array<number> => {
	const starts = [0];

	for (let at = source.indexOf("\n"); at !== -1; at = source.indexOf("\n", at + 1)) {
		starts.push(at + 1);
	}

	return starts;
};

/** Where a line starts, counted from 1, by `lineStarts`: past the last, the text's end. */
const startOf = (starts: ReadonlyArray<number>, text: string, line: number): number =>
	starts[line - 1] ?? text.length;

/**
 * The changes that make `before` into `after`, line by line (`lineDiff`), each replacing the text of
 * the lines it changes, so that what a `source` frame changed is marked on its lines alone, and the
 * source panel follows the working source without touching the lines around a change. Where the
 * lines don't account for the whole difference (line ends), one change covers it.
 */
export const diffOf = (before: string, after: string): ChangeSet => {
	const was = lineStarts(before);
	const now = lineStarts(after);

	const specs = lineDiff(before, after).map((hunk) => {
		const from = startOf(was, before, hunk.before);
		const to = startOf(was, before, hunk.before + hunk.removed.length);
		const start = startOf(now, after, hunk.after);
		const end = startOf(now, after, hunk.after + hunk.added.length);

		// The text of whole lines on both sides: the last line break is left as it was.
		return hunk.removed.length > 0 &&
			hunk.added.length > 0 &&
			before[to - 1] === "\n" &&
			after[end - 1] === "\n"
			? { from, to: to - 1, insert: after.slice(start, end - 1) }
			: { from, to, insert: after.slice(start, end) };
	});

	try {
		const set = ChangeSet.of(specs, before.length, "\n");

		if (set.apply(Text.of(before.split("\n"))).toString() === after) {
			return set;
		}
	} catch {
		// Hunks that don't line up are taken as one change, below.
	}

	let head = 0;

	while (head < before.length && head < after.length && before[head] === after[head]) {
		head += 1;
	}

	let tail = 0;

	while (
		tail < before.length - head &&
		tail < after.length - head &&
		before[before.length - 1 - tail] === after[after.length - 1 - tail]
	) {
		tail += 1;
	}

	return ChangeSet.of(
		[{ from: head, to: before.length - tail, insert: after.slice(head, after.length - tail) }],
		before.length,
		"\n",
	);
};

/**
 * The statements a change made on a source writes into: those whose text it replaces, or that it
 * writes onto the start or end of. Lines put in whole between statements write into none, so two
 * people adding a statement at one place both land; but anything put before the diagram's first
 * statement writes into it, since what goes there is a front matter, and two of those can't stand.
 */
const writesInto = (
	statements: ReadonlyArray<Statement>,
	from: number,
	to: number,
	insert: string,
): Array<number> => {
	const found: Array<number> = [];

	for (const [index, statement] of statements.entries()) {
		if (statement.kind === "blank") {
			continue;
		}

		const writes =
			from < to
				? from < statement.to && to > statement.from
				: (statement.from < from && from < statement.to) ||
					(from === statement.to && !/^\r?\n/.test(insert)) ||
					(from === statement.from && !/\r?\n$/.test(insert));

		if (writes) {
			found.push(index);
		}
	}

	const first = statements.findIndex((each) => each.kind !== "blank");
	const opening = statements[first];

	if (
		found.length === 0 &&
		from === to &&
		opening !== undefined &&
		opening.kind !== "front-matter" &&
		from <= opening.from
	) {
		found.push(first);
	}

	return found;
};

/** What a change set writes into, as `writesInto` says, in the source it is made on. */
const statementsWritten = (
	statements: ReadonlyArray<Statement>,
	changes: ChangeSet,
): Set<number> => {
	const found = new Set<number>();

	changes.iterChanges((from, to, _fromB, _toB, inserted) => {
		for (const index of writesInto(statements, from, to, inserted.toString())) {
			found.add(index);
		}
	});

	return found;
};

/** Whether a run lies on a statement: in its text, or for a point, anywhere from its start to its end. */
const touches = (statement: Statement, run: Run): boolean =>
	run.from === run.to
		? statement.from <= run.from && run.from <= statement.to
		: run.from < statement.to && run.to > statement.from;

/**
 * A change someone else made, by the runs it wrote: what an Undo of a step made before it may not go
 * over. `by` is the person (the person themselves, from another tab), or none for a change the tab
 * has only in a `source` frame.
 */
interface Heard {
	readonly from: number;
	readonly to: number;
	readonly by: string | undefined;
	readonly rev: number;
}

/**
 * Runs carried over a change, each kept where its text now is. A run whose text the change replaced
 * whole is kept as a point where the replacing text ends, still on its statement.
 */
const carried = (runs: ReadonlyArray<Heard>, changes: ChangeSet): Array<Heard> =>
	runs.map((run) => {
		const from = changes.mapPos(run.from, 1);

		return { ...run, from, to: Math.max(from, changes.mapPos(run.to, -1)) };
	});

/** How the history's branches move with a transaction, as `steps` follows them. */
type Moved = "step" | "undo" | "redo" | "mapped";

/**
 * A step of the history, as the tab knows it: the rev it was made at, and the last of the tab's own
 * transactions it holds (typing joins a step for a second).
 */
interface Step {
	readonly base: number;
	readonly seq: number;
}

/** The steps of each branch of the history, oldest first, one for each the history holds. */
interface Steps {
	readonly done: ReadonlyArray<Step>;
	readonly undone: ReadonlyArray<Step>;
}

/**
 * A branch's steps kept in step with the branch as a transaction moves it: a step pushed is `made`
 * (pushed past the history's length, the oldest goes); a transaction joined to the last step leaves
 * its rev and takes its seq; a step undone, redone or mapped away leaves.
 */
const follow = (
	steps: ReadonlyArray<Step>,
	was: number,
	now: number,
	pushes: boolean,
	made: Step,
): Array<Step> => {
	const last = steps.at(-1);

	if (pushes && now === was + 1) {
		return [...steps, made];
	}

	if (pushes && now < was) {
		return [...steps.slice(was - now + 1), made];
	}

	if (pushes && now === was && last !== undefined) {
		return [...steps.slice(0, -1), { base: last.base, seq: made.seq }];
	}

	if (now < was) {
		return steps.slice(0, now);
	}

	return [...steps];
};

/** The history's JSON, as `toJSON` gives it with the history field. */
const Saved = Schema.Struct({
	doc: Schema.String,
	selection: Schema.Unknown,
	history: Schema.Struct({
		done: Schema.Array(Schema.Unknown),
		undone: Schema.Array(Schema.Unknown),
	}),
});

type Saved = typeof Saved.Type;

/** What the tab knows of a transaction of its own: its order, its words, and how to make it again. */
interface Made {
	readonly seq: number;
	readonly says: string;
	readonly remake?: (source: string) => ReadonlyArray<Change> | null;
}

/** An Undo or Redo applied, while Mermaid says whether what it left parses. */
interface Trial {
	readonly seq: number;
	readonly side: "undo" | "redo";
	/** The rev the step it took was made at. */
	readonly base: number;
	/** The seq the step it took holds: an Undo of a step the Redo before it put back is that Redo's. */
	readonly took: number;
}

/** One of the tab's pending edits, as collab holds it. */
interface Pending {
	readonly changes: ChangeSet;
	readonly origin: Transaction;
}

/** The tab's pending edits with some taken out, the source they leave, and the change to it. */
interface Without {
	readonly updates: ReadonlyArray<Pending>;
	readonly doc: Text;
	readonly change: ChangeSet;
}

/** The words of a transaction typed in the source panel. */
const typed = (transaction: Transaction): string => {
	let first: number | undefined;

	transaction.changes.iterChangedRanges((_fromA, _toA, fromB) => {
		first ??= fromB;
	});

	return `edited line ${transaction.state.doc.lineAt(first ?? 0).number}`;
};

/** The id a `source` frame's change is taken under: never a connection's. */
const ROOM = "the room's source";

const HISTORY_FIELDS = { history: historyField };

/** What a scratch copy of the history is made with: the history alone, lines as the source's. */
const SCRATCH = { extensions: [LINES, history(HISTORY)] };

/** A selection's JSON, for a scratch copy whose selection nothing reads. */
const AT_START = { ranges: [{ anchor: 0, head: 0 }], main: 0 };

class Working implements WorkingDocument {
	readonly version: number;
	readonly block: number;
	readonly fence: number | undefined;
	readonly sent: string;
	private readonly family: Family;
	private readonly parses: (source: string) => Promise<boolean>;
	private readonly insertLimit: number;
	/**
	 * The id collab knows the tab's own pending edits by. Everyone else's are passed with the room's
	 * id for the connection that sent them, which is never this.
	 */
	private readonly id = "this tab";
	private current: EditorState;
	/** The room's source at `confirmedRev`. */
	private confirmed: Text;
	private confirmedRev = 0;
	/** Who changed what of `confirmed`. */
	private marks: Array<Mark> = [];
	/** What others changed of `confirmed` since the oldest step, every change, not only the last. */
	private heard: Array<Heard> = [];
	/** Every connection id the tab has held: an edit by any is its own. */
	private readonly clients = new Set<string>();
	private client: string | undefined;
	private you: string | undefined;
	private send: ((frame: EditIn) => void) | undefined;
	/** The edit frame the room hasn't answered on this connection. */
	private inFlight: EditIn | undefined;
	/** After `behind`, the rev the edits heard must reach before the tab sends again. */
	private waitFor = 0;
	private readonly made = new WeakMap<Transaction, Made>();
	/** The last of the tab's transactions, and the last that may be sent: past it, typing is held. */
	private seq = 0;
	private verified = 0;
	private checking = false;
	private checkAgain = false;
	private steps: Steps = { done: [], undone: [] };
	/** Undos and Redos waiting on Mermaid, oldest first: none is sent until what it left parses. */
	private trials: Array<Trial> = [];
	/** The Undo or Redo whose source Mermaid is parsing. */
	private judging: Trial | undefined;
	private readonly listeners = new Set<() => void>();
	// The source as `changes`' listeners last heard it, and those listeners.
	private heardSource: Text;
	private readonly movers = new Set<(before: Text, change: ChangeSet) => void>();
	private readonly hearers = new Set<(notice: Notice) => void>();
	private readonly steppers = new Set<(side: "undo" | "redo") => void>();

	constructor(options: WorkingOptions) {
		this.version = options.version;
		this.block = options.block;
		this.fence = options.fence;
		this.sent = options.source;
		this.family = options.family;
		this.parses = options.parses;
		this.insertLimit = options.insertLimit ?? MAX_EDIT_INSERT_BYTES;
		this.confirmed = Text.of(options.source.split("\n"));
		this.current = EditorState.create({ doc: this.confirmed, extensions: this.extensions() });
		this.heardSource = this.confirmed;
	}

	state(): EditorState {
		return this.current;
	}

	source(): string {
		return this.current.doc.toString();
	}

	rev(): number {
		return this.confirmedRev;
	}

	changed(): boolean {
		return this.source() !== this.sent;
	}

	authors(): ReadonlyArray<{
		readonly from: number;
		readonly to: number;
		readonly author: Author;
	}> {
		return this.marksNow().map(({ from, to, author }) => ({ from, to, author }));
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);

		return () => {
			this.listeners.delete(listener);
		};
	}

	changes(listener: (before: Text, change: ChangeSet) => void): () => void {
		this.movers.add(listener);

		return () => {
			this.movers.delete(listener);
		};
	}

	notices(listener: (notice: Notice) => void): () => void {
		this.hearers.add(listener);

		return () => {
			this.hearers.delete(listener);
		};
	}

	onStepped(listener: (side: "undo" | "redo") => void): () => void {
		this.steppers.add(listener);

		return () => {
			this.steppers.delete(listener);
		};
	}

	edit(edit: DrawingEdit): "applied" | "too-large" {
		const applied = this.local(edit.changes, edit.says, edit.remake);

		if (applied) {
			this.changedNow();
			this.pump();
		}

		return applied ? "applied" : "too-large";
	}

	dispatch(transaction: Transaction): void {
		if (transaction.startState !== this.current) {
			throw new Error("A transaction must be made on the working document's state as it is.");
		}

		if (transaction.docChanged) {
			this.seq += 1;
			this.made.set(transaction, { seq: this.seq, says: typed(transaction) });
		}

		const moved: Moved = transaction.isUserEvent("undo")
			? "undo"
			: transaction.isUserEvent("redo")
				? "redo"
				: transaction.annotation(Transaction.addToHistory) === false
					? "mapped"
					: "step";

		this.take(transaction, moved);
		this.changedNow();
		this.check();
	}

	undo(): "undone" | "nothing" | "clashed" | "too-large" {
		const done = this.step("undo");

		return done === "applied" ? "undone" : done;
	}

	redo(): "redone" | "nothing" | "clashed" | "too-large" {
		const done = this.step("redo");

		return done === "applied" ? "redone" : done;
	}

	attach(send: (frame: EditIn) => void): () => void {
		this.send = send;
		this.pump();

		return () => {
			if (this.send === send) {
				// The connection it sent on is gone: nothing goes until the room admits the tab again.
				this.send = undefined;
				this.client = undefined;
			}
		};
	}

	admitted(client: string, you: string): void {
		this.clients.add(client);
		this.client = client;
		this.you = you;
		// A new connection: what the last one sent is answered by the room's catch-up, or not at all.
		this.inFlight = undefined;
		this.waitFor = 0;
		this.pump();
	}

	receive(frame: Edited | SourceOut | Refused): void {
		if (
			frame.at !== undefined &&
			(frame.at.block !== this.block || frame.at.version !== this.version)
		) {
			return;
		}

		switch (frame.t) {
			case "edited":
				this.edited(frame);
				break;
			case "source":
				this.replaced(frame);
				break;
			case "refused":
				// The room's answer to a frame it couldn't read names no document: it is the answer to
				// the edit waiting on it, wherever one is.
				if (frame.at !== undefined || this.inFlight !== undefined) {
					this.refused(frame);
				}

				break;
		}
	}

	release(): void {
		this.verified = Math.max(this.verified, this.cap(this.seq));
		this.pump();
	}

	sendable(): string {
		return this.pendingWithout(new Set(this.trials.map(({ seq }) => seq))).doc.toString();
	}

	settled(ms: number): Promise<"confirmed" | "unconfirmed"> {
		this.release();

		if (sendableUpdates(this.current).length === 0) {
			return Promise.resolve("confirmed");
		}

		return new Promise((resolve) => {
			const stop = this.subscribe(() => {
				if (sendableUpdates(this.current).length === 0) {
					clearTimeout(timer);
					stop();
					resolve("confirmed");
				}
			});

			const timer = setTimeout(() => {
				stop();
				resolve("unconfirmed");
			}, ms);
		});
	}

	// -------------------------------------------------------------------------------------------
	// The tab's own edits.
	// -------------------------------------------------------------------------------------------

	/**
	 * Whether changes to the source as it is are past the room's caps (§11.2): more inserted than the
	 * insert limit, a source larger than a diagram holds, or a frame larger than the room reads, each
	 * in UTF-8 as the room measures it.
	 */
	private tooLarge(changes: ReadonlyArray<Change>, says: string, result: Text): boolean {
		const frame: EditIn = {
			v: 1,
			t: "edit",
			at: { block: this.block, version: this.version, rev: this.confirmedRev },
			changes,
			says,
		};

		return (
			changes.reduce((sum, change) => sum + bytesOf(change.insert), 0) > this.insertLimit ||
			bytesOf(result.toString()) > MAX_ASK_BYTES ||
			bytesOf(JSON.stringify(frame)) > MAX_FRAME_BYTES
		);
	}

	/** A drawing edit or a move made again, as one step: false where it is too large. */
	private local(
		changes: ReadonlyArray<Change>,
		says: string,
		remake: DrawingEdit["remake"],
	): boolean {
		const set = changeSetOf(changes, this.current.doc.length);

		if (this.tooLarge(changes, says, set.apply(this.current.doc))) {
			return false;
		}

		const transaction = this.current.update({
			changes: set,
			annotations: isolateHistory.of("full"),
		});

		this.seq += 1;
		// A drawing edit parses by construction (the patch's guarantee), and so does what came before,
		// but for an Undo or Redo on trial, which only Mermaid's answer on it sends.
		this.verified = Math.max(this.verified, this.cap(this.seq));
		this.made.set(
			transaction,
			remake === undefined ? { seq: this.seq, says } : { seq: this.seq, says, remake },
		);
		this.take(transaction, "step");

		return true;
	}

	/**
	 * An Undo or a Redo. One that would go over a statement someone else wrote into since the step
	 * is not applied: the step is dropped. Any other is applied, and held from the room until Mermaid
	 * says what it left parses; one that doesn't is taken back (`judged`).
	 */
	private step(side: "undo" | "redo"): "applied" | "nothing" | "clashed" | "too-large" {
		let transaction: Transaction | undefined;

		(side === "undo" ? undoCommand : redoCommand)({
			state: this.current,
			dispatch: (made) => {
				transaction = made;
			},
		});

		if (transaction === undefined) {
			return "nothing";
		}

		const says = side === "undo" ? "undid an edit" : "redid an edit";
		const top = (side === "undo" ? this.steps.done : this.steps.undone).at(-1);
		const base = top?.base ?? 0;

		// Past the room's caps it could never be sent, so it is dropped, as one that clashes is.
		if (this.tooLarge(changesOf(transaction.changes), says, transaction.state.doc)) {
			this.forget(side);
			this.changedNow();

			return "too-large";
		}

		const by = this.clashOf(transaction, base);

		if (by !== undefined) {
			this.forget(side);
			this.tell({ kind: "undo-clashed", by });
			this.changedNow();

			return "clashed";
		}

		this.seq += 1;

		this.made.set(transaction, { seq: this.seq, says });
		this.trials.push({ seq: this.seq, side, base, took: top?.seq ?? -1 });
		this.take(transaction, side);
		this.changedNow();
		this.judgeNext();

		for (const listener of this.steppers) {
			listener(side);
		}

		return "applied";
	}

	/**
	 * The person the change an Undo or Redo would go over is by: the latest of everyone else's
	 * changes since the step that wrote into a statement this one writes into, by `writesInto`'s
	 * rule. "" for a change the tab has only in a `source` frame.
	 */
	private clashOf(transaction: Transaction, base: number): string | undefined {
		const statements = cut(this.source(), this.family);

		const written = [...statementsWritten(statements, transaction.changes)].flatMap((index) => {
			const statement = statements[index];

			return statement === undefined ? [] : [statement];
		});

		let latest: Heard | undefined;

		for (const run of carried(this.heard, this.pendingChanges())) {
			if (
				run.rev > base &&
				(latest === undefined || run.rev > latest.rev) &&
				written.some((statement) => touches(statement, run))
			) {
				latest = run;
			}
		}

		return latest === undefined ? undefined : (latest.by ?? "");
	}

	/** Who changed the source last since a rev: the person an Undo that didn't parse is said to clash with. */
	private lastSince(base: number): string {
		let latest: Heard | undefined;

		for (const run of this.heard) {
			if (run.rev > base && (latest === undefined || run.rev > latest.rev)) {
				latest = run;
			}
		}

		return latest === undefined ? (this.you ?? "") : (latest.by ?? "");
	}

	/**
	 * Judges the oldest Undo or Redo on trial, one at a time and in order, so each is judged on what
	 * it alone left: Mermaid parses the source the room would hold with the tab's edits up to it. An
	 * Undo with the Redo of it after it (or the other way about) is no change at all: both go, unjudged.
	 */
	private judgeNext(): void {
		const [head] = this.trials;

		if (head === undefined || this.judging !== undefined) {
			return;
		}

		const reverse = this.trials.find((each) => each.took === head.seq && each.side !== head.side);

		if (reverse !== undefined) {
			this.cancel(head, reverse);

			return;
		}

		const source = this.through(head.seq);

		this.judging = head;
		this.parses(source).then(
			(ok) => {
				this.judged(head, source, ok);
			},
			() => {
				// Mermaid didn't answer: the next change heard asks again.
				if (this.judging === head) {
					this.judging = undefined;
				}
			},
		);
	}

	/**
	 * Mermaid's answer on the oldest Undo or Redo on trial, on `source`. One whose source has moved
	 * since (someone's change came) is judged again. What parses may be sent. What doesn't is never
	 * sent: it clashed with someone's change, the person is told, and it is taken back whatever came
	 * after it, its step dropped.
	 */
	private judged(trial: Trial, source: string, ok: boolean): void {
		if (this.judging === trial) {
			this.judging = undefined;
		}

		// Taken back by the person since, or its source moved: judged again, or not at all.
		if (
			this.trials[0] !== trial ||
			this.trials.some((each) => each.took === trial.seq && each.side !== trial.side) ||
			this.through(trial.seq) !== source
		) {
			this.judgeNext();

			return;
		}

		this.trials.shift();

		if (ok) {
			this.verified = Math.max(this.verified, this.cap(trial.seq));
		} else {
			this.tell({ kind: "undo-clashed", by: this.lastSince(trial.base) });
			this.takeBack(new Set([trial.seq]), (history) => this.historyWithout(trial, history));
			this.check();
		}

		this.changedNow();
		this.pump();
		this.judgeNext();
	}

	/** An Undo and the Redo of it (or a Redo and the Undo of it) both gone: together they changed nothing. */
	private cancel(first: Trial, second: Trial): void {
		this.trials = this.trials.filter((each) => each !== first && each !== second);
		this.takeBack(new Set([first.seq, second.seq]), (history) => {
			const kept = this.mapHistory(history);

			if (kept === undefined) {
				return undefined;
			}

			// The step the second put back is the step the first took: it holds what that one held.
			const branch = second.side === "undo" ? "undone" : "done";

			const steps = kept.steps[branch].map((each) =>
				each.seq === second.seq ? { base: each.base, seq: first.took } : each,
			);

			return {
				state: kept.state,
				steps:
					branch === "done" ? { ...kept.steps, done: steps } : { ...kept.steps, undone: steps },
			};
		});

		this.changedNow();
		this.pump();
		this.judgeNext();
	}

	/** The most of the tab's transactions up to `seq` that may be sent: none from an Undo or Redo on trial on. */
	private cap(seq: number): number {
		const [held] = this.trials;

		return held === undefined ? seq : Math.min(seq, held.seq - 1);
	}

	/** The source the room would hold with the tab's pending edits up to `seq`, in order. */
	private through(seq: number): string {
		let doc = this.confirmed;

		for (const update of sendableUpdates(this.current)) {
			if ((this.made.get(update.origin)?.seq ?? 0) > seq) {
				break;
			}

			doc = update.changes.apply(doc);
		}

		return doc.toString();
	}

	/**
	 * The tab's pending edits without those of `dropped`, each of the rest made on what is left
	 * before it, as collab rebases an edit over another's; the source they leave; and the change from
	 * the source as it is to that one.
	 */
	private pendingWithout(dropped: ReadonlySet<number>): Without {
		const updates: Array<Pending> = [];
		let actual = this.confirmed;
		let doc = this.confirmed;
		let change = ChangeSet.empty(actual.length);

		for (const update of sendableUpdates(this.current)) {
			if (dropped.has(this.made.get(update.origin)?.seq ?? -1)) {
				change = update.changes.invert(actual).compose(change);
			} else {
				const changes = update.changes.map(change);

				updates.push({ changes, origin: update.origin });
				doc = changes.apply(doc);
				change = change.map(update.changes, true);
			}

			actual = update.changes.apply(actual);
		}

		return { updates, doc, change };
	}

	/**
	 * The tab's pending edits of `dropped` taken out, the rest made on what is left, and the history
	 * as `history` keeps it given the change from the source as it is. Where the history can't be
	 * kept so, it starts again: the source is what matters.
	 */
	private takeBack(
		dropped: ReadonlySet<number>,
		history: (
			change: ChangeSet,
		) => { readonly state: EditorState; readonly steps: Steps } | undefined,
	): void {
		const without = this.pendingWithout(dropped);
		const kept = history(without.change);
		const selection = this.current.selection.map(without.change);

		if (kept !== undefined && kept.state.doc.toString() === without.doc.toString()) {
			this.current = this.rebuilt(kept.state, without.updates, selection);
			this.steps = kept.steps;
		} else {
			this.current = this.rebuilt(
				EditorState.create({ doc: without.doc, extensions: SCRATCH.extensions }),
				without.updates,
				selection,
			);
			this.steps = { done: [], undone: [] };
		}
	}

	/**
	 * The history mapped over a change made out of it (from the source as it is), each branch's
	 * steps as many as it keeps.
	 */
	private mapHistory(
		change: ChangeSet,
	): { readonly state: EditorState; readonly steps: Steps } | undefined {
		const saved = this.saved();

		if (
			saved === undefined ||
			this.steps.done.length !== undoDepth(this.current) ||
			this.steps.undone.length !== redoDepth(this.current)
		) {
			return undefined;
		}

		// By the lines it changes: a change that takes text out and puts the same back is none, and
		// mapping a step over it would empty the step.
		const state = EditorState.fromJSON(saved, SCRATCH, HISTORY_FIELDS).update({
			changes: diffOf(this.source(), change.apply(this.current.doc).toString()),
			annotations: Transaction.addToHistory.of(false),
		}).state;

		return {
			state,
			steps: {
				done: this.steps.done.slice(0, undoDepth(state)),
				undone: this.steps.undone.slice(0, redoDepth(state)),
			},
		};
	}

	/**
	 * The history with a refused Undo's or Redo's step dropped and its change taken out (`change`,
	 * from the source as it is). Its step is where the Undo put it on the Redo branch (or the Redo
	 * on the Undo branch), under any steps since. On a scratch copy those are lifted off, as Redo
	 * (or Undo) takes them, until its step is on top; that step is taken off the same way, which
	 * makes its change out of the history, and the other branch is mapped over that change; then the
	 * steps lifted off are put back, as Undo (or Redo) puts them. Where its step is gone (typing
	 * cleared the Redo branch, or a Redo took it), the history is only mapped over the change.
	 */
	private historyWithout(
		trial: Trial,
		change: ChangeSet,
	): { readonly state: EditorState; readonly steps: Steps } | undefined {
		const branch = trial.side === "undo" ? "undone" : "done";
		const lift = trial.side === "undo" ? "redo" : "undo";
		const steps = this.steps[branch];
		const index = steps.findLastIndex((each) => each.seq === trial.seq);
		const saved = this.saved();

		if (index === -1) {
			return this.mapHistory(change);
		}

		if (
			saved === undefined ||
			this.steps.done.length !== undoDepth(this.current) ||
			this.steps.undone.length !== redoDepth(this.current)
		) {
			return undefined;
		}

		let state = EditorState.fromJSON(saved, SCRATCH, HISTORY_FIELDS);
		const above = steps.length - 1 - index;

		for (let lifted = 0; lifted < above; lifted += 1) {
			const taken = this.stepped(state, lift);

			if (taken === undefined) {
				return undefined;
			}

			state = taken.state;
		}

		const taken = this.stepped(state, lift);

		if (taken === undefined) {
			return undefined;
		}

		const mapped = state.update({
			changes: taken.changes,
			annotations: Transaction.addToHistory.of(false),
		}).state;

		const off = this.savedOf(taken.state);
		const over = this.savedOf(mapped);

		if (off === undefined || over === undefined) {
			return undefined;
		}

		let joined = EditorState.fromJSON(
			{
				...off,
				history:
					branch === "undone"
						? { done: over.history.done, undone: off.history.undone }
						: { done: off.history.done, undone: over.history.undone },
			},
			SCRATCH,
			HISTORY_FIELDS,
		);

		for (let put = 0; put < above; put += 1) {
			const back = this.stepped(joined, trial.side);

			if (back === undefined) {
				return undefined;
			}

			joined = back.state;
		}

		const kept = { ...this.steps, [branch]: steps.filter((_, at) => at !== index) };

		if (
			kept.done.length !== undoDepth(joined) ||
			kept.undone.length !== redoDepth(joined) ||
			joined.doc.toString() !== change.apply(this.current.doc).toString()
		) {
			return undefined;
		}

		return { state: joined, steps: kept };
	}

	/**
	 * The last step of a branch dropped, not applied. The history holds the changes heard since a
	 * step on the step alone, and hands them to the one before it as it is undone, so the step is
	 * undone on a scratch copy and its change made again there out of the history: the steps before
	 * it then stand on the source as it is. The other branch is kept as it was, as the source is.
	 */
	private forget(side: "undo" | "redo"): void {
		const original = this.saved();

		const scratch =
			original === undefined
				? undefined
				: this.stepped(EditorState.fromJSON(original, SCRATCH, HISTORY_FIELDS), side);

		if (original === undefined || scratch === undefined) {
			return;
		}

		const back = scratch.state.update({
			changes: scratch.changes.invert(scratch.startState.doc),
			annotations: Transaction.addToHistory.of(false),
		}).state;

		const moved = this.savedOf(back);

		if (moved === undefined) {
			return;
		}

		const kept = EditorState.fromJSON(
			{
				...original,
				history:
					side === "undo"
						? { done: moved.history.done, undone: original.history.undone }
						: { done: original.history.done, undone: moved.history.undone },
			},
			SCRATCH,
			HISTORY_FIELDS,
		);

		this.current = this.rebuilt(kept, sendableUpdates(this.current));
		this.steps =
			side === "undo"
				? { done: this.steps.done.slice(0, undoDepth(back)), undone: this.steps.undone }
				: { done: this.steps.done, undone: this.steps.undone.slice(0, redoDepth(back)) };
	}

	/**
	 * A state at the room's source with `pending` made on it again in order (so collab holds them),
	 * `selection` (the selection as it is, where the source doesn't change), and the history `kept`
	 * holds.
	 */
	private rebuilt(
		kept: EditorState,
		pending: ReadonlyArray<Pending>,
		selection: EditorSelection = this.current.selection,
	): EditorState {
		let state = EditorState.create({
			doc: this.confirmed,
			extensions: [LINES, collab({ startVersion: this.confirmedRev, clientID: this.id })],
		});

		for (const update of pending) {
			const transaction = state.update({ changes: update.changes });
			const made = this.made.get(update.origin);

			if (made !== undefined) {
				this.made.set(transaction, made);
			}

			state = transaction.state;
		}

		return state.update({
			selection,
			effects: StateEffect.reconfigure.of([
				...this.extensions(),
				historyField.init(() => kept.field(historyField)),
			]),
		}).state;
	}

	/**
	 * Checks whether the source parses, for typing held from the room: what was typed up to a
	 * source that parses may be sent. One check at a time, the last source checked again.
	 */
	private check(): void {
		if (this.verified >= this.seq) {
			return;
		}

		if (this.checking) {
			this.checkAgain = true;

			return;
		}

		this.checking = true;

		const seq = this.seq;

		const done = (ok: boolean) => {
			this.checking = false;

			if (ok && seq > this.verified) {
				this.verified = Math.max(this.verified, this.cap(seq));
				this.pump();
			}

			if (this.checkAgain) {
				this.checkAgain = false;
				this.check();
			}
		};

		this.parses(this.source()).then(done, () => done(false));
	}

	/**
	 * The next of the tab's edits to the room: once the room has admitted the tab, the last is
	 * answered, and it may be sent.
	 */
	private pump(): void {
		if (
			this.send === undefined ||
			this.client === undefined ||
			this.inFlight !== undefined ||
			this.confirmedRev < this.waitFor
		) {
			return;
		}

		const [next] = sendableUpdates(this.current);
		const made = next === undefined ? undefined : this.made.get(next.origin);

		if (next === undefined || (made?.seq ?? 0) > this.verified) {
			return;
		}

		const frame: EditIn = {
			v: 1,
			t: "edit",
			at: { block: this.block, version: this.version, rev: this.confirmedRev },
			changes: changesOf(next.changes),
			says: made?.says ?? "edited the source",
		};

		this.inFlight = frame;
		this.send(frame);
	}

	// -------------------------------------------------------------------------------------------
	// The room's frames.
	// -------------------------------------------------------------------------------------------

	private edited(frame: Edited): void {
		// Heard twice around a connect, live and in the replay: taken only as the next rev.
		if (frame.at.rev !== this.confirmedRev + 1) {
			return;
		}

		const changes = changeSetOf(frame.changes, this.confirmed.length);
		const own = this.clients.has(frame.client);
		const pending = sendableUpdates(this.current);

		if (frame.client === this.client) {
			this.inFlight = undefined;
		}

		if (own && pending.length > 0) {
			// It confirms the first of the tab's pending edits.
			this.ordered(frame, changes, ME, true);
			this.take(receiveUpdates(this.current, [{ changes, clientID: this.id }]), "mapped");
		} else {
			const author: Author = own || frame.by === this.you ? ME : { kind: "peer", id: frame.by };
			const clash = own ? undefined : this.clashing(changes);

			if (clash !== undefined) {
				this.drop(frame, changes, clash);

				return;
			}

			this.ordered(frame, changes, author, own);
			this.take(receiveUpdates(this.current, [{ changes, clientID: frame.client }]), "mapped");
		}

		this.changedNow();
		this.check();
		this.pump();
		this.judgeNext();
	}

	/** The room's source, its marks and what others changed of it, moved on by an edit it ordered. */
	private ordered(frame: Edited, changes: ChangeSet, author: Author, own: boolean): void {
		this.marks = marked(this.marks, changes, { author, by: frame.by, own, rev: frame.at.rev });
		this.hear(changes, own ? undefined : { by: frame.by, rev: frame.at.rev });
		this.confirmed = changes.apply(this.confirmed);
		this.confirmedRev = frame.at.rev;
	}

	/**
	 * What others changed of the room's source, carried over a change it took, and the change's own
	 * runs added where someone else made it. Runs older than every step are let go.
	 */
	private hear(
		changes: ChangeSet,
		made: { readonly by: string | undefined; readonly rev: number } | undefined,
	): void {
		const runs: Array<Heard> = [];

		if (made !== undefined) {
			changes.iterChangedRanges((_fromA, _toA, from, to) => {
				runs.push({ from, to, ...made });
			});
		}

		const oldest = Math.min(
			...[...this.steps.done, ...this.steps.undone, ...this.trials].map(({ base }) => base),
		);

		this.heard = [...carried(this.heard, changes), ...runs].filter(({ rev }) => rev > oldest);
	}

	/**
	 * The first statement, by the room's source before it, that a change someone else made writes
	 * into and the tab's pending edits do too (§11.5), with the line it is on after the change.
	 */
	private clashing(changes: ChangeSet): { readonly line: number } | undefined {
		const pending = this.pendingChanges();

		if (pending.empty) {
			return undefined;
		}

		const statements = cut(this.confirmed.toString(), this.family);
		const theirs = statementsWritten(statements, changes);
		const ours = statementsWritten(statements, pending);
		const both = [...theirs].filter((index) => ours.has(index)).sort((a, b) => a - b);
		const statement = both[0] === undefined ? undefined : statements[both[0]];

		if (statement === undefined) {
			return undefined;
		}

		return {
			line: changes.apply(this.confirmed).lineAt(changes.mapPos(statement.from, 1)).number,
		};
	}

	/**
	 * Two edits to one statement don't merge (§11.5): the tab's pending edits are dropped, not
	 * rebased, and the other's change taken. A dropped move is made again on the new source; for any
	 * other edit dropped, the person is told whose change came first, and where.
	 */
	private drop(frame: Edited, changes: ChangeSet, clash: { readonly line: number }): void {
		const dropped = sendableUpdates(this.current).map((update) => this.made.get(update.origin));
		const toRoom = this.pendingChanges().invert(this.confirmed).compose(changes);

		this.ordered(
			frame,
			changes,
			frame.by === this.you ? ME : { kind: "peer", id: frame.by },
			false,
		);
		this.discard(toRoom);

		for (const each of dropped) {
			const again = each?.remake?.(this.source());

			if (each !== undefined && again !== undefined && again !== null) {
				this.local(again, each.says, each.remake);
			}
		}

		if (dropped.some((each) => each?.remake === undefined)) {
			this.tell({ kind: "dropped", by: frame.by, line: clash.line });
		}

		this.changedNow();
		this.pump();
	}

	private replaced(frame: SourceOut): void {
		const pending = sendableUpdates(this.current).length > 0;

		if (frame.at.rev === this.confirmedRev && frame.source === this.confirmed.toString()) {
			// The room ordered none of the pending edits: they go again.
			this.pump();

			return;
		}

		const changes = diffOf(this.confirmed.toString(), frame.source);
		const toRoom = this.pendingChanges().invert(this.confirmed).compose(changes);
		const skipped = frame.at.rev - this.confirmedRev - 1;

		this.marks = marked(this.marks, changes, {
			author: UNKNOWN,
			by: undefined,
			own: false,
			rev: frame.at.rev,
		});

		this.hear(changes, { by: undefined, rev: frame.at.rev });
		this.confirmed = changes.apply(this.confirmed);
		this.confirmedRev = frame.at.rev;
		this.inFlight = undefined;
		this.waitFor = 0;

		if (pending) {
			// Past the ring, the tab can't tell whether the room ordered them.
			this.discard(toRoom);
			this.tell({ kind: "maybe-lost" });
		} else {
			// Taken as any edit the tab didn't make, so the history goes on over it; the revs it
			// skipped are taken as edits that changed nothing.
			const length = this.confirmed.length;

			this.take(
				receiveUpdates(this.current, [
					{ changes, clientID: ROOM },
					...Array.from({ length: Math.max(0, skipped) }, () => ({
						changes: ChangeSet.empty(length),
						clientID: ROOM,
					})),
				]),
				"mapped",
			);
		}

		this.changedNow();
	}

	private refused(frame: Refused): void {
		const answered = this.inFlight;

		this.inFlight = undefined;

		switch (frame.reason) {
			case "behind":
				// The edits up to the room's rev have come before this; once they are in, it goes again.
				this.waitFor = Math.max(this.waitFor, frame.rev ?? 0);
				this.pump();

				return;
			case "stale":
				this.abandon();

				return;
			case "invalid":
				// oxlint-disable-next-line no-console -- a malformed frame is a bug in the tab, logged as the inbox logs what it catches
				console.error("The room refused an edit frame as malformed:", answered);
				this.abandon();
				this.tell({ kind: "invalid" });

				return;
			case "too-large":
			case "cannot-edit":
				this.abandon();
				this.tell({ kind: frame.reason });

				return;
		}
	}

	/** The tab's pending edits dropped: the source as the room holds it. */
	private abandon(): void {
		if (sendableUpdates(this.current).length > 0) {
			this.discard(this.pendingChanges().invert(this.confirmed));
		}

		this.changedNow();
	}

	// -------------------------------------------------------------------------------------------
	// The state.
	// -------------------------------------------------------------------------------------------

	private extensions(): Array<Extension> {
		return [
			LINES,
			collab({ startVersion: this.confirmedRev, clientID: this.id }),
			history(HISTORY),
		];
	}

	private savedOf(state: EditorState): Saved | undefined {
		return Option.getOrUndefined(Schema.decodeUnknownOption(Saved)(state.toJSON(HISTORY_FIELDS)));
	}

	private saved(): Saved | undefined {
		return this.savedOf(this.current);
	}

	/** A scratch state with its history's Undo or Redo taken, or none where it holds no step. */
	private stepped(state: EditorState, side: "undo" | "redo"): Transaction | undefined {
		let stepped: Transaction | undefined;

		(side === "undo" ? undoCommand : redoCommand)({
			state,
			dispatch: (made) => {
				stepped = made;
			},
		});

		return stepped;
	}

	/**
	 * The tab's pending edits dropped, and the room's source (already `confirmed`) taken; `toRoom` is
	 * the change from the source as it is to it. The history keeps every step but those that hold a
	 * dropped edit (§I1): each branch is stepped off on a scratch copy, as Undo and Redo take its
	 * steps, until no step on top holds one, so what is under them stands; it is then mapped over the
	 * change from there to the room's source. A step holding both an edit the room took and one it
	 * didn't goes with it.
	 */
	private discard(toRoom: ChangeSet): void {
		const [first] = sendableUpdates(this.current);
		const from = first === undefined ? undefined : this.made.get(first.origin)?.seq;
		const selection = this.current.selection.map(toRoom);
		const done = from === undefined ? undefined : this.branchKept("undo", from, toRoom);
		const undone = from === undefined ? undefined : this.branchKept("redo", from, toRoom);

		if (done === undefined || undone === undefined) {
			// Steps that don't line up with the source can't be kept: the history starts again.
			this.current = EditorState.create({
				doc: this.confirmed,
				selection,
				extensions: this.extensions(),
			});
			this.steps = { done: [], undone: [] };
		} else {
			const kept = EditorState.fromJSON(
				{
					doc: this.confirmed.toString(),
					selection: AT_START,
					history: { done: done.events, undone: undone.events },
				},
				SCRATCH,
				HISTORY_FIELDS,
			);

			this.current = EditorState.create({
				doc: this.confirmed,
				selection,
				extensions: [...this.extensions(), historyField.init(() => kept.field(historyField))],
			});
			this.steps = {
				done: this.steps.done.slice(0, done.depth),
				undone: this.steps.undone.slice(0, undone.depth),
			};
		}

		this.trials = [];
		this.judging = undefined;
		this.verified = this.seq;
	}

	/**
	 * One branch of the history with its steps that hold an edit from `from` on stepped off, mapped
	 * from what is left to the room's source; none where the scratch copy doesn't end at it.
	 */
	private branchKept(
		side: "undo" | "redo",
		from: number,
		toRoom: ChangeSet,
	): { readonly events: ReadonlyArray<unknown>; readonly depth: number } | undefined {
		const steps = side === "undo" ? this.steps.done : this.steps.undone;
		const depthOf = (state: EditorState) => (side === "undo" ? undoDepth(state) : redoDepth(state));
		const original = this.saved();

		if (original === undefined || steps.length !== depthOf(this.current)) {
			return undefined;
		}

		let scratch = EditorState.fromJSON(original, SCRATCH, HISTORY_FIELDS);
		let toTarget = toRoom;

		for (
			let top = steps[depthOf(scratch) - 1];
			top !== undefined && top.seq >= from;
			top = steps[depthOf(scratch) - 1]
		) {
			const taken = this.stepped(scratch, side);

			if (taken === undefined) {
				break;
			}

			toTarget = taken.changes.invert(taken.startState.doc).compose(toTarget);
			scratch = taken.state;
		}

		// The other branch is left out: what the steps taken pushed onto it, and what this one keeps.
		const left = this.savedOf(scratch);

		if (left === undefined) {
			return undefined;
		}

		const alone = EditorState.fromJSON(
			{
				...left,
				history:
					side === "undo"
						? { done: left.history.done, undone: [] }
						: { done: [], undone: left.history.undone },
			},
			SCRATCH,
			HISTORY_FIELDS,
		);

		const mapped = alone.update({
			changes: toTarget,
			annotations: Transaction.addToHistory.of(false),
		}).state;

		const out = this.savedOf(mapped);

		if (out === undefined || mapped.doc.toString() !== this.confirmed.toString()) {
			return undefined;
		}

		return {
			events: side === "undo" ? out.history.done : out.history.undone,
			depth: depthOf(mapped),
		};
	}

	/** A transaction taken, and the history's steps followed. */
	private take(transaction: Transaction, moved: Moved): void {
		const before = transaction.startState;

		const made: Step = {
			base: this.confirmedRev,
			seq: this.made.get(transaction)?.seq ?? this.seq,
		};

		this.current = transaction.state;
		this.steps = {
			done: follow(
				this.steps.done,
				undoDepth(before),
				undoDepth(this.current),
				moved === "step" || moved === "redo",
				made,
			),
			undone: follow(
				this.steps.undone,
				redoDepth(before),
				redoDepth(this.current),
				moved === "undo",
				made,
			),
		};
	}

	/** The tab's pending edits as one change of the room's source. */
	private pendingChanges(): ChangeSet {
		let all = ChangeSet.empty(this.confirmed.length);

		for (const update of sendableUpdates(this.current)) {
			all = all.compose(update.changes);
		}

		return all;
	}

	/** Who changed what of the source as it is now: the room's marks, and the tab's pending edits. */
	private marksNow(): Array<Mark> {
		return marked(this.marks, this.pendingChanges(), {
			author: ME,
			by: this.you,
			own: true,
			rev: Number.POSITIVE_INFINITY,
		});
	}

	private changedNow(): void {
		const before = this.heardSource;
		const now = this.current.doc;

		// What moved, told before anything is drawn from the source now.
		if (before !== now) {
			this.heardSource = now;

			if (this.movers.size > 0 && !before.eq(now)) {
				const change = changesBetween(before, now);

				for (const mover of this.movers) {
					mover(before, change);
				}
			}
		}

		for (const listener of this.listeners) {
			listener();
		}
	}

	private tell(notice: Notice): void {
		for (const listener of this.hearers) {
			listener(notice);
		}
	}
}

/** A diagram's working document, at the agent's source, rev 0. */
export const workingDocument = (options: WorkingOptions): WorkingDocument => new Working(options);

/** The diagrams whose working source differs from the version's, as a verdict carries them. */
export const editedDiagrams = (
	workings: ReadonlyMap<number, WorkingDocument>,
): Array<EditedDiagram> =>
	[...workings]
		.flatMap(([block, working]): Array<EditedDiagram> => {
			const source = working.sendable();

			if (source === working.sent) {
				return [];
			}

			// A plan's fence is named by its markdown block and its number among that block's fences.
			return working.fence === undefined
				? [{ block, source }]
				: [{ block: working.block, fence: working.fence, source }];
		})
		.sort((a, b) => a.block - b.block || (a.fence ?? 0) - (b.fence ?? 0));

/** Everyone's edits to the diagrams, as the dock counts them and the agent is told (§7.7). */
export const editCount = (workings: ReadonlyMap<number, WorkingDocument>): number =>
	[...workings.values()].reduce(
		(sum, working) => sum + diagramEdits(working.sent, working.sendable()).count,
		0,
	);

/**
 * The changes that make `before` into `after`: by lines (`diffOf`), each then narrowed to the
 * characters it changes, so a caret beside a change stays, and what is held by where it is in the
 * source (a note's statement) follows it through a change of a word beside it.
 */
export const changesBetween = (before: Text, after: Text): ChangeSet => {
	const was = before.toString();
	const specs: Array<{ from: number; to: number; insert: string }> = [];

	diffOf(was, after.toString()).iterChanges((fromA, toA, _fromB, _toB, inserted) => {
		const removed = was.slice(fromA, toA);
		const insert = inserted.toString();
		let head = 0;

		while (head < removed.length && head < insert.length && removed[head] === insert[head]) {
			head += 1;
		}

		let tail = 0;

		while (
			tail < removed.length - head &&
			tail < insert.length - head &&
			removed[removed.length - 1 - tail] === insert[insert.length - 1 - tail]
		) {
			tail += 1;
		}

		specs.push({
			from: fromA + head,
			to: toA - tail,
			insert: insert.slice(head, insert.length - tail),
		});
	});

	return ChangeSet.of(specs, before.length, "\n");
};

// ---------------------------------------------------------------------------------------------
// One document per Mermaid diagram of the version shown, for the tab's life.
// ---------------------------------------------------------------------------------------------

/**
 * Edits a new round replaced: the diagrams, by block, whose working source differed from the round
 * before's and no reply carried, and that round.
 */
export interface Replaced {
	readonly round: number;
	readonly blocks: ReadonlyArray<number>;
}

interface Held {
	readonly version: number;
	readonly documents: ReadonlyMap<number, WorkingDocument>;
	/** What this version replaced of the one the tab held before it, if anything. */
	readonly replaced?: Replaced;
}

const NONE: ReadonlyMap<number, WorkingDocument> = new Map();

/**
 * Each reader's documents of each ask (`heldKey`), while the tab lives: what one person changed and
 * didn't send is never what the next to open the ask in this tab is shown, or sends.
 */
const held = new Map<string, Held>();

/** What a reader's keys begin with, or everyone's until Loopback has said who is reading. */
const heldBy = (me: string | undefined): string =>
	`${me === undefined ? "" : encodeURIComponent(me)}\u0000`;

/** What an ask's documents are held under for the reader `me`, and what else the tab keeps of them. */
export const heldKey = (me: string | undefined, ask: AskRef): string =>
	`${heldBy(me)}${askKey(ask)}`;

/**
 * An ask's documents as the reader has them: their own, or until they have any, those made before
 * Loopback said who is reading, which nobody could change yet (`useMoves`).
 */
const heldFor = (me: string | undefined, ask: AskRef): Held | undefined =>
	held.get(heldKey(me, ask)) ?? held.get(heldKey(undefined, ask));

const watchers = new Set<() => void>();

const watch = (watcher: () => void) => {
	watchers.add(watcher);

	return () => {
		watchers.delete(watcher);
	};
};

const heldChanged = () => {
	for (const watcher of watchers) {
		watcher();
	}
};

/**
 * Lets go of every document held in this tab, whoever's, with the edits in it that weren't sent, and
 * of every diagram as it was last drawn with them, or with a `reader`, of theirs alone: as signing
 * out lets go of drafts (`forgetDrafts`).
 */
export const forgetWorkings = (reader?: string): void => {
	for (const each of [held, keptLaid, keptViews]) {
		for (const key of each.keys()) {
			if (reader === undefined || key.startsWith(heldBy(reader))) {
				each.delete(key);
			}
		}
	}

	heldChanged();
};

/** Whether Mermaid takes a source whole, its drawing's reads included, as typing waits on. */
const mermaidTakes = async (source: string): Promise<boolean> => (await read(source)).ok;

/**
 * The diagrams of the version the tab held whose working source differs from what the agent sent
 * and from what the person's last reply on that version carried of it (spec §7.7): the edits a new
 * round replaces, which no verdict took to the agent.
 */
const unsent = (ask: DiagramAsk, was: Held): Array<number> => {
	const carried = carriedOn(ask.thread, was.version);

	return [...was.documents].flatMap(([block, working]) => {
		const source = working.sendable();

		return source !== working.sent && source !== carried.get(block) ? [block] : [];
	});
};

/** The sources of an ask's diagrams with the edits the reader `me` made and never sent. */
export const unsentEdits = (me: string, ask: KnownAsk): ReadonlyArray<string> => {
	if (ask.kind !== "review" && ask.kind !== "update") {
		return [];
	}

	const now = heldFor(me, ask);

	return now === undefined || now.version !== ask.version
		? []
		: unsent(ask, now).flatMap((block) => now.documents.get(block)?.source() ?? []);
};

/** A diagram of an ask the person may edit, by the number its working document is held under. */
export interface Editable {
	/** A diagram block's number, or a plan's fence's number among its Mermaid fences, from 1. */
	readonly number: number;
	/** The block it is, or is a fence in. */
	readonly block: number;
	/** Which of the block's Mermaid fences it is, for a plan's: none for a diagram block. */
	readonly fence?: number;
	/** Its source as the agent sent it. */
	readonly source: string;
}

/**
 * The diagrams of an ask's version the person may edit: a review's and an update's Mermaid diagram
 * blocks, by block number; and a plan's Mermaid fences, numbered as the contract numbers them
 * (`mermaidFences`), across its markdown in order.
 */
export const editableDiagrams = (ask: DiagramAsk): ReadonlyArray<Editable> => {
	const content = ask.prompt.content ?? [];

	if (ask.kind === "review" && ask.plan) {
		return content
			.flatMap((block, index) =>
				block.type === "markdown"
					? mermaidFences(block.text).map(({ fence, source }) => ({
							block: index + 1,
							fence,
							source,
						}))
					: [],
			)
			.map((fenced, at) => ({ ...fenced, number: at + 1 }));
	}

	return content.flatMap((block, index) =>
		block.type === "diagram" && block.syntax === "mermaid"
			? [{ number: index + 1, block: index + 1, source: block.source }]
			: [],
	);
};

/** The diagrams being read for a document now, by `heldKey`, version and block number. */
const reading = new Set<string>();

/**
 * The documents of an ask's version for its reader, who takes over those made before Loopback said
 * who they are: made once, each when Mermaid has said what type its diagram is (its family says how
 * its source is cut), and kept until the ask shows another version. A later version keeps which
 * diagrams' edits it replaced (`Replaced`). A diagram Mermaid couldn't be loaded for (a dropped
 * chunk, a deploy mid-session) has no document yet, and the next open of the same version reads it
 * again, as `loadMermaid` loads again after a failed load.
 */
const open = (ask: DiagramAsk, me: string | undefined): void => {
	const key = heldKey(me, ask);
	const was = heldFor(me, ask);

	if (was !== undefined && !held.has(key)) {
		held.set(key, was);
		held.delete(heldKey(undefined, ask));
	}

	if (was?.version !== ask.version) {
		const lost = was === undefined || was.version > ask.version ? [] : unsent(ask, was);

		held.set(
			key,
			was === undefined || lost.length === 0
				? { version: ask.version, documents: NONE }
				: { version: ask.version, documents: NONE, replaced: { round: was.version, blocks: lost } },
		);
		heldChanged();
	}

	for (const { number, block, fence, source } of editableDiagrams(ask)) {
		const read = `${key}\u0000${ask.version}\u0000${number}`;

		if (held.get(key)?.documents.has(number) === true || reading.has(read)) {
			continue;
		}

		reading.add(read);

		const done = () => {
			reading.delete(read);
		};

		void parsed(source, () => undefined).then((answer) => {
			done();
			const now = held.get(key);

			if (now?.version !== ask.version) {
				return;
			}

			const documents = new Map(now.documents);

			const options: Types.Mutable<WorkingOptions> = {
				version: ask.version,
				block,
				source,
				parses: mermaidTakes,
				family: answer.ok ? familyOf(answer.type) : "source",
			};

			if (fence !== undefined) {
				options.fence = fence;
			}

			documents.set(number, workingDocument(options));

			held.set(key, { ...now, documents: new Map([...documents].sort(([a], [b]) => a - b)) });
			heldChanged();
		}, done);
	}
};

/**
 * One working document per Mermaid diagram block of the version an ask shows, by block number (a dot
 * block gets none), each reader's own. They live for the tab's life with the ask open, whatever is
 * drawn and redrawn, until their reader signs out (`forgetWorkings`), and new ones are made when the
 * ask shows a new version.
 */
export const useWorkings = (ask: DiagramAsk): ReadonlyMap<number, WorkingDocument> => {
	const me = useMe();

	useEffect(() => {
		open(ask, me);
	}, [ask, me]);

	return useSyncExternalStore(watch, () => {
		const now = heldFor(me, ask);

		return now?.version === ask.version ? now.documents : NONE;
	});
};

/**
 * The working source of a review's diagram, block `block` of the version the ask shows, as the tab
 * holds it now for the reader `me`: the source they see, which a note on its lines counts in
 * (spec §5.2). `undefined` for any other ask, a block with no working document, and before the tab
 * made one. Read only: it opens no document.
 */
export const workingSourceOf = (
	ask: NotedAsk,
	block: number,
	me: string | undefined,
): string | undefined => {
	const now = ask.kind === "review" ? heldFor(me, ask) : undefined;

	return now?.version === ask.version ? now.documents.get(block)?.source() : undefined;
};

/**
 * The edits a new round of a review replaced in this tab (`Replaced`), while the ask shows that
 * round: `null` for any other ask, and where none were lost.
 */
export const useReplaced = (ask: NotedAsk): Replaced | null => {
	const me = useMe();

	return useSyncExternalStore(watch, () => {
		const now = heldFor(me, ask);

		return ask.kind === "review" && now?.version === ask.version ? (now.replaced ?? null) : null;
	});
};

/** How long Send waits for the tab's own edits to be the room's (spec §11.7). */
const SETTLING_MS = 2000;

/** What the dock reads of a review's edited diagrams, and what it was read from. */
interface Read {
	/** The diagrams' sources as read, which say whether anything changed since. */
	readonly key: string;
	readonly diagrams: ReadonlyArray<EditedDiagram>;
	readonly count: number;
}

/**
 * A review's edited diagrams, as its dock reads them (`Edits`): each diagram of the version shown
 * whose working source differs from the agent's (`editedDiagrams`), and the edits in them, everyone's
 * (`editCount`), read again as any of them changes, and counted again only when a source has. What is
 * read is the documents' own sources, so an edit heard before the dock listens is read too. `settle`
 * waits up to 2 seconds for the room to order the tab's own edits, its typing held included, and
 * gives the diagrams then: the room's source at the tab's rev, or with the room out of reach, the
 * source the tab shows.
 */
export const useEdits = (ask: DiagramAsk): Edits => {
	const workings = useWorkings(ask);
	const last = useRef<Read | null>(null);

	const subscribe = useCallback(
		(changed: () => void) => {
			const stops = [...workings.values()].map((working) => working.subscribe(changed));

			return () => {
				for (const stop of stops) {
					stop();
				}
			};
		},
		[workings],
	);

	const { diagrams, count } = useSyncExternalStore(subscribe, () => {
		const now = editedDiagrams(workings);
		const key = JSON.stringify(now);

		if (last.current?.key !== key) {
			last.current = { key, diagrams: now, count: editCount(workings) };
		}

		return last.current;
	});

	const settle = useCallback(async () => {
		await Promise.all([...workings.values()].map((working) => working.settled(SETTLING_MS)));

		return editedDiagrams(workings);
	}, [workings]);

	return useMemo(() => ({ diagrams, count, settle }), [diagrams, count, settle]);
};
