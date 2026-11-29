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
} from "@loopbacktools/client";
import type {
	Change,
	Edited,
	EditedDiagram,
	EditIn,
	Refused,
	ReviewAsk,
	SourceOut,
} from "@loopbacktools/client";
import { Option, Schema } from "effect";
import { useEffect, useSyncExternalStore } from "react";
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
	notices(listener: (notice: Notice) => void): () => void;
	/**
	 * A drawing edit, as one step of the history. It is refused `too-large` where it would insert more
	 * than the insert limit, or leave the source larger than a diagram holds, both in UTF-8.
	 */
	edit(edit: DrawingEdit): "applied" | "too-large";
	/**
	 * Typing in the source panel: a transaction made on `state()`. A step of it closes after a second
	 * without a key. It is held from the room until the source parses again (`release` sends it as it
	 * stands). The panel's Undo and Redo call `undo` and `redo`, not the history's own commands.
	 */
	dispatch(transaction: Transaction): void;
	/** The person's last step undone, mapped over everyone's since; one that clashes with someone's change to its statements is not applied, and is dropped. */
	undo(): "undone" | "nothing" | "clashed";
	redo(): "redone" | "nothing" | "clashed";
	/** Sends the tab's own edits through `send`, one at a time, each as the room answers the last. */
	attach(send: (frame: EditIn) => void): () => void;
	/** The room admitted this tab: `client` is the connection's id, one more the tab holds as its own; `you` the person. */
	admitted(client: string, you: string): void;
	receive(frame: Edited | SourceOut | Refused): void;
	/** Sends typing that doesn't parse as it stands. */
	release(): void;
	/** Waits up to `ms` for the room to confirm every edit of the tab's, typing held included. */
	settled(ms: number): Promise<"confirmed" | "unconfirmed">;
}

export interface WorkingOptions {
	readonly version: number;
	readonly block: number;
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
 * the lines it changes, so that what a `source` frame changed is marked on its lines alone. Where the
 * lines don't account for the whole difference (line ends), one change covers it.
 */
const diffOf = (before: string, after: string): ChangeSet => {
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

/**
 * Whether a run reaches a statement's lines: the whole of each line it is on, line breaks and indent
 * included, so an Undo that would join a statement's line to the next, or split it, reaches both.
 */
const reaches = (source: string, statement: Statement, from: number, to: number): boolean => {
	const start = source.lastIndexOf("\n", statement.from - 1) + 1;
	const newline = source.indexOf("\n", statement.to);
	const end = newline === -1 ? source.length : newline;

	return from <= end && to >= start;
};

/** How the history's branches move with a transaction, as `bases` follows them. */
type Moved = "step" | "undo" | "redo" | "mapped";

/**
 * The rev each step of a branch was made at, kept in step with the branch as a transaction moves
 * it: a step pushed takes `rev` (pushed past the history's length, it drops the oldest); a step
 * joined to the last keeps its rev; a step undone, redone or mapped away leaves.
 */
const follow = (
	bases: ReadonlyArray<number>,
	was: number,
	now: number,
	pushes: boolean,
	rev: number,
): Array<number> => {
	if (pushes && now === was + 1) {
		return [...bases, rev];
	}

	if (pushes && now < was) {
		return [...bases.slice(was - now + 1), rev];
	}

	if (now < was) {
		return bases.slice(0, now);
	}

	return [...bases];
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

/** The rev each step of each branch of the history was made at, oldest first. */
interface Bases {
	readonly done: ReadonlyArray<number>;
	readonly undone: ReadonlyArray<number>;
}

/** What the tab knows of a transaction of its own: its order, its words, and how to make it again. */
interface Made {
	readonly seq: number;
	readonly says: string;
	readonly remake?: (source: string) => ReadonlyArray<Change> | null;
}

/** The words of a transaction typed in the source panel. */
const typed = (transaction: Transaction): string => {
	let first: number | undefined;

	transaction.changes.iterChangedRanges((_fromA, _toA, fromB) => {
		first ??= fromB;
	});

	return `edited line ${transaction.state.doc.lineAt(first ?? 0).number}`;
};

class Working implements WorkingDocument {
	readonly version: number;
	readonly block: number;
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
	/** The rev each step of the history was made at, by branch. */
	private bases: Bases = { done: [], undone: [] };
	private readonly listeners = new Set<() => void>();
	private readonly heard = new Set<(notice: Notice) => void>();

	constructor(options: WorkingOptions) {
		this.version = options.version;
		this.block = options.block;
		this.sent = options.source;
		this.family = options.family;
		this.parses = options.parses;
		this.insertLimit = options.insertLimit ?? MAX_EDIT_INSERT_BYTES;
		this.confirmed = Text.of(options.source.split("\n"));
		this.current = this.fresh(this.confirmed, undefined);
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

	notices(listener: (notice: Notice) => void): () => void {
		this.heard.add(listener);

		return () => {
			this.heard.delete(listener);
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

	undo(): "undone" | "nothing" | "clashed" {
		const done = this.step("undo");

		return done === "applied" ? "undone" : done;
	}

	redo(): "redone" | "nothing" | "clashed" {
		const done = this.step("redo");

		return done === "applied" ? "redone" : done;
	}

	attach(send: (frame: EditIn) => void): () => void {
		this.send = send;
		this.pump();

		return () => {
			if (this.send === send) {
				this.send = undefined;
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
				this.refused(frame);
				break;
		}
	}

	release(): void {
		this.verified = this.seq;
		this.pump();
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

	/** A drawing edit or a move made again, as one step: false where it is too large. */
	private local(
		changes: ReadonlyArray<Change>,
		says: string,
		remake: DrawingEdit["remake"],
	): boolean {
		const set = changeSetOf(changes, this.current.doc.length);
		const inserted = changes.reduce((sum, change) => sum + bytesOf(change.insert), 0);

		if (
			inserted > this.insertLimit ||
			bytesOf(set.apply(this.current.doc).toString()) > MAX_ASK_BYTES
		) {
			return false;
		}

		const transaction = this.current.update({
			changes: set,
			annotations: isolateHistory.of("full"),
		});

		this.seq += 1;
		// A drawing edit parses by construction (the patch's guarantee), and so does what came before.
		this.verified = this.seq;
		this.made.set(
			transaction,
			remake === undefined ? { seq: this.seq, says } : { seq: this.seq, says, remake },
		);
		this.take(transaction, "step");

		return true;
	}

	private step(side: "undo" | "redo"): "applied" | "nothing" | "clashed" {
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

		const steps = side === "undo" ? this.bases.done : this.bases.undone;
		const by = this.clashOf(transaction, steps.at(-1) ?? this.confirmedRev);

		if (by !== undefined) {
			this.forget(side);
			this.tell({ kind: "undo-clashed", by });
			this.changedNow();

			return "clashed";
		}

		this.seq += 1;
		this.made.set(transaction, {
			seq: this.seq,
			says: side === "undo" ? "undid an edit" : "redid an edit",
		});
		this.take(transaction, side);
		this.changedNow();
		// Its result is checked as typing's is before the room hears it.
		this.check();

		return "applied";
	}

	/**
	 * The person the change an Undo or Redo would clash with: someone else's, made since the step,
	 * on the lines of a statement the step's change reaches. Mermaid's parse would say it too, but
	 * not before the person's press is answered; the statements say it at once, and name who.
	 */
	private clashOf(transaction: Transaction, base: number): string | undefined {
		const source = this.source();
		const statements = cut(source, this.family);
		const reached = new Set<Statement>();

		transaction.changes.iterChangedRanges((from, to) => {
			for (const statement of statements) {
				if (statement.kind !== "blank" && reaches(source, statement, from, to)) {
					reached.add(statement);
				}
			}
		});

		let latest: Mark | undefined;

		for (const mark of this.marksNow()) {
			if (
				!mark.own &&
				mark.by !== undefined &&
				mark.rev > base &&
				(latest === undefined || mark.rev > latest.rev) &&
				[...reached].some((statement) => reaches(source, statement, mark.from, mark.to))
			) {
				latest = mark;
			}
		}

		return latest?.by;
	}

	/**
	 * The last step of a branch dropped, not applied. The history holds the changes heard since a
	 * step on the step alone, and hands them to the one before it as it is undone, so the step is
	 * undone on a scratch copy and its change made again there out of the history: the steps before
	 * it then stand on the source as it is. The other branch is kept as it was, as the source is.
	 */
	private forget(side: "undo" | "redo"): void {
		const saved = Schema.decodeUnknownOption(Saved)(this.current.toJSON({ history: historyField }));

		if (Option.isNone(saved)) {
			return;
		}

		const original = saved.value;
		const config = { extensions: [LINES, history(HISTORY)] };
		const fields = { history: historyField };
		let scratch = EditorState.fromJSON(original, config, fields);
		let stepped: Transaction | undefined;

		(side === "undo" ? undoCommand : redoCommand)({
			state: scratch,
			dispatch: (made) => {
				stepped = made;
			},
		});

		if (stepped === undefined) {
			return;
		}

		scratch = stepped.state.update({
			changes: stepped.changes.invert(stepped.startState.doc),
			annotations: Transaction.addToHistory.of(false),
		}).state;

		const moved = Schema.decodeUnknownOption(Saved)(scratch.toJSON(fields));

		if (Option.isNone(moved)) {
			return;
		}

		const kept = EditorState.fromJSON(
			{
				...original,
				history:
					side === "undo"
						? { done: moved.value.history.done, undone: original.history.undone }
						: { done: original.history.done, undone: moved.value.history.undone },
			},
			config,
			fields,
		);

		this.rebuild(kept);
		this.bases =
			side === "undo"
				? { done: this.bases.done.slice(0, undoDepth(scratch)), undone: this.bases.undone }
				: { done: this.bases.done, undone: this.bases.undone.slice(0, redoDepth(scratch)) };
	}

	/**
	 * The state built again with `kept`'s history: the room's source, the tab's pending edits made on
	 * it again in order (so collab still holds them), then the history added as `kept` holds it.
	 */
	private rebuild(kept: EditorState): void {
		let state = EditorState.create({
			doc: this.confirmed,
			extensions: [LINES, collab({ startVersion: this.confirmedRev, clientID: this.id })],
		});

		for (const update of sendableUpdates(this.current)) {
			const transaction = state.update({ changes: update.changes });
			const made = this.made.get(update.origin);

			if (made !== undefined) {
				this.made.set(transaction, made);
			}

			state = transaction.state;
		}

		this.current = state.update({
			selection: this.current.selection,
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
				this.verified = seq;
				this.pump();
			}

			if (this.checkAgain) {
				this.checkAgain = false;
				this.check();
			}
		};

		this.parses(this.source()).then(done, () => done(false));
	}

	/** The next of the tab's edits to the room, once the last is answered and it may be sent. */
	private pump(): void {
		if (
			this.send === undefined ||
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
	}

	/** The room's source and its marks moved on by an edit it ordered. */
	private ordered(frame: Edited, changes: ChangeSet, author: Author, own: boolean): void {
		this.marks = marked(this.marks, changes, { author, by: frame.by, own, rev: frame.at.rev });
		this.confirmed = changes.apply(this.confirmed);
		this.confirmedRev = frame.at.rev;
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

		return { line: changes.apply(this.confirmed).lineAt(changes.mapPos(statement.from, 1)).number };
	}

	/**
	 * Two edits to one statement don't merge (§11.5): the tab's pending edits are dropped, not
	 * rebased, and the other's change taken. A dropped move is made again on the new source; for any
	 * other edit dropped, the person is told whose change came first, and where.
	 */
	private drop(frame: Edited, changes: ChangeSet, clash: { readonly line: number }): void {
		const dropped = sendableUpdates(this.current).map((update) => this.made.get(update.origin));
		const back = this.pendingChanges().invert(this.confirmed);

		this.ordered(
			frame,
			changes,
			frame.by === this.you ? ME : { kind: "peer", id: frame.by },
			false,
		);
		this.restart(this.current.selection.map(back.compose(changes)));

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
		const back = this.pendingChanges().invert(this.confirmed);

		this.marks = marked(this.marks, changes, {
			author: UNKNOWN,
			by: undefined,
			own: false,
			rev: frame.at.rev,
		});

		this.confirmed = changes.apply(this.confirmed);
		this.confirmedRev = frame.at.rev;
		this.inFlight = undefined;
		this.waitFor = 0;
		this.restart(this.current.selection.map(back.compose(changes)));

		// Past the ring, the tab can't tell whether the room ordered them.
		if (pending) {
			this.tell({ kind: "maybe-lost" });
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
		const back = this.pendingChanges().invert(this.confirmed);

		this.restart(this.current.selection.map(back));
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

	private fresh(doc: Text, selection: EditorSelection | undefined): EditorState {
		return EditorState.create(
			selection === undefined
				? { doc, extensions: this.extensions() }
				: { doc, selection, extensions: this.extensions() },
		);
	}

	/**
	 * A new state at the room's source, with nothing pending. Its history starts again, as a reload's
	 * does: the steps it held were made on edits the room didn't take, or on a source the room has
	 * since replaced whole.
	 */
	private restart(selection: EditorSelection): void {
		this.current = this.fresh(this.confirmed, selection);
		this.bases = { done: [], undone: [] };
		this.verified = this.seq;
	}

	/** A transaction taken, and the history's steps followed. */
	private take(transaction: Transaction, moved: Moved): void {
		const before = transaction.startState;

		this.current = transaction.state;
		this.bases = {
			done: follow(
				this.bases.done,
				undoDepth(before),
				undoDepth(this.current),
				moved === "step" || moved === "redo",
				this.confirmedRev,
			),
			undone: follow(
				this.bases.undone,
				redoDepth(before),
				redoDepth(this.current),
				moved === "undo",
				this.confirmedRev,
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
		for (const listener of this.listeners) {
			listener();
		}
	}

	private tell(notice: Notice): void {
		for (const listener of this.heard) {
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
		.flatMap(([block, working]) => (working.changed() ? [{ block, source: working.source() }] : []))
		.sort((a, b) => a.block - b.block);

/** Everyone's edits to the diagrams, as the dock counts them and the agent is told (§7.7). */
export const editCount = (workings: ReadonlyMap<number, WorkingDocument>): number =>
	[...workings.values()].reduce(
		(sum, working) => sum + diagramEdits(working.sent, working.source()).count,
		0,
	);

// ---------------------------------------------------------------------------------------------
// One document per Mermaid diagram of the version shown, for the tab's life.
// ---------------------------------------------------------------------------------------------

interface Held {
	readonly version: number;
	readonly documents: ReadonlyMap<number, WorkingDocument>;
}

const NONE: ReadonlyMap<number, WorkingDocument> = new Map();

/** Each ask's documents, by `askKey`, while the tab lives. */
const held = new Map<string, Held>();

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

/** Whether Mermaid takes a source whole, its drawing's reads included, as typing waits on. */
const mermaidTakes = async (source: string): Promise<boolean> => (await read(source)).ok;

/**
 * The documents of an ask's version: made once, each when Mermaid has said what type its diagram is
 * (its family says how its source is cut), and kept until the ask shows another version.
 */
const open = (ask: ReviewAsk): void => {
	const key = askKey(ask);

	if (held.get(key)?.version === ask.version) {
		return;
	}

	held.set(key, { version: ask.version, documents: NONE });
	heldChanged();

	for (const [index, block] of ask.prompt.content.entries()) {
		if (block.type !== "diagram" || block.syntax !== "mermaid") {
			continue;
		}

		const number = index + 1;

		void parsed(block.source, () => undefined).then((answer) => {
			const now = held.get(key);

			if (now?.version !== ask.version) {
				return;
			}

			const documents = new Map(now.documents);

			documents.set(
				number,
				workingDocument({
					version: ask.version,
					block: number,
					source: block.source,
					parses: mermaidTakes,
					family: answer.ok ? familyOf(answer.type) : "source",
				}),
			);

			held.set(key, {
				version: ask.version,
				documents: new Map([...documents].sort(([a], [b]) => a - b)),
			});
			heldChanged();
		});
	}
};

/**
 * One working document per Mermaid diagram block of the version an ask shows, by block number (a dot
 * block gets none). They live for the tab's life with the ask open, whatever is drawn and redrawn,
 * and new ones are made when the ask shows a new version.
 */
export const useWorkings = (ask: ReviewAsk): ReadonlyMap<number, WorkingDocument> => {
	const key = askKey(ask);

	useEffect(() => {
		open(ask);
	}, [ask, key]);

	return useSyncExternalStore(watch, () => {
		const now = held.get(key);

		return now?.version === ask.version ? now.documents : NONE;
	});
};
