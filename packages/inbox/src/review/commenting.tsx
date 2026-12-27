import { anchorProblem, diffFiles, foldNotes, hasWords, regionAt } from "@loopbacktools/client";
import type { Anchor, Block, Entry, NoteTree } from "@loopbacktools/client";
import { ChatText, PencilSimple, WarningCircle } from "@phosphor-icons/react";
import {
	use,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type { MouseEvent, ReactNode } from "react";
import type { Types } from "effect";
import { editsWords } from "../asks.ts";
import { BlockView } from "../content.tsx";
import type { BlockHooks } from "../content.tsx";
import { AskRoom, useRailWhile } from "../context.tsx";
import { sourceKey } from "../diagram/notes.ts";
import type { Pin as PartsPin } from "../diagram/pins.tsx";
import type { Part } from "../diagram/statements.ts";
import { useReplaced, workingSourceOf } from "../diagram/working.ts";
import type { DockAside } from "../dock.tsx";
import { usePageDraft } from "../drafts.ts";
import { isJsonObject, isNumber, isString } from "../guards.ts";
import { COMMENTS, commentsRoomIn, useWide } from "../hooks.ts";
import type { Json } from "../json.ts";
import { useMe } from "../people.tsx";
import { DOCK, OURS } from "../sight.ts";
import type { Around } from "../thread.tsx";
import { ASIDE, blockName, lineOf, linesIn, passageOf, quoteIn, timeLabel } from "./anchor.ts";
import type { PickedLines } from "./anchor.ts";
import { cameBack } from "./came-back.tsx";
import {
	CommentsButton,
	CommentsColumn,
	CommentsSheet,
	commentsOf,
	countsOf,
	isDraft,
	numbered,
	pinsOf,
	ResolvedFold,
	RoundHeading,
} from "./comments.tsx";
import type { Counts, Placed } from "./comments.tsx";
import { useReviewDraft } from "./draft.ts";
import type { Held, ReviewDrafting } from "./draft.ts";
import {
	ComposingContext,
	DroppedNotice,
	LayoutSwitch,
	NoteCard,
	Pin,
	useReviewLayout,
} from "./notes.tsx";
import type { Composing, Layouts } from "./notes.tsx";
import { blockNumber, contentOf, isSaid, onProblem, placeKey, shownOn } from "./place.ts";
import type { NotedAsk, On } from "./place.ts";

/**
 * Where each video is, a whole second at a time, for its "Comment at" button: only that button
 * redraws as the video plays, not the card around it.
 */
const momentsStore = () => {
	const moments = new Map<number, number>();
	// The videos with a moment of their own: played, or moved to one.
	const begun = new Set<number>();
	const listeners = new Set<() => void>();

	return {
		set: (block: number, seconds: number, started: boolean) => {
			const whole = Math.max(0, Math.floor(seconds));
			const starts = started && !begun.has(block);

			if (moments.get(block) === whole && !starts) {
				return;
			}

			moments.set(block, whole);

			if (starts) {
				begun.add(block);
			}

			for (const listener of listeners) {
				listener();
			}
		},
		get: (block: number) => moments.get(block) ?? 0,
		begun: (block: number) => begun.has(block),
		subscribe: (listener: () => void) => {
			listeners.add(listener);

			return () => listeners.delete(listener);
		},
	};
};

/**
 * The keyboard's "Comment on …", shown only while it has focus. Out of the flow until then, it is
 * pinned to its part's corner, or the page's where its part isn't positioned: placed where it fell,
 * below what the ask shows in view, it would reach past the ask's own scroller and let the page
 * scroll under the inbox. It has a size only then too: at its full one, out of sight, a long name's
 * would let a phone's page slide sideways.
 */
const KEYBOARD =
	"sr-only top-0 left-0 text-[14px] leading-5 font-medium text-kumo-subtle hover:text-kumo-default focus:not-sr-only focus:block focus:min-h-8 focus:w-fit focus:max-w-full focus:rounded-lg focus:px-1 focus:py-1.5 focus:text-left focus:wrap-anywhere";

/** How long a note a pin was pressed for stays ringed in the card. */
const RING_MS = 2000;

/** A quiet move on a block, in words: "Comment at 0:42" under a video. */
const BLOCK_MOVE =
	"flex h-8 w-fit items-center gap-1.5 rounded-lg px-1 text-[14px] leading-5 font-medium text-kumo-subtle hover:text-kumo-default";

/**
 * "Comment at 0:42" under a video, at the moment it is at; on an ask whose comments wait for the
 * person to choose to make one (`onDemand`), only once the video has a moment of its own to comment
 * on: once it has played, or been moved to one.
 */
function MomentButton({
	moments,
	block,
	onDemand,
	onPick,
}: {
	readonly moments: ReturnType<typeof momentsStore>;
	readonly block: number;
	readonly onDemand: boolean;
	readonly onPick: (seconds: number) => void;
}) {
	const seconds = useSyncExternalStore(moments.subscribe, () => moments.get(block));
	const begun = useSyncExternalStore(moments.subscribe, () => moments.begun(block));

	if (onDemand && !begun) {
		return null;
	}

	return (
		<button type="button" className={BLOCK_MOVE} onClick={() => onPick(seconds)}>
			<ChatText aria-hidden size={16} />
			Comment at {timeLabel(seconds)}
		</button>
	);
}

/**
 * What the person selected in a part of what an ask shows, the words of one or the lines of code or
 * a diff, and where beside it to offer a comment.
 */
interface Offer {
	/** The part it is in, as `placeKey` marks it. */
	readonly place: string;
	readonly on: { readonly quote: string } | { readonly lines: PickedLines };
	readonly left: number;
	readonly top: number;
}

/** The selection's last line on the page, to offer a comment beside, where the browser can say. */
const lastLineOf = (range: Range): DOMRect | undefined => {
	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- whether the browser's Range has getClientRects at all, which jsdom's hasn't: Effect's Predicate.isFunction would take the method unbound, which unbound-method refuses, and comparing it with undefined would call one that isn't a function, so only typeof tests it as it was
	if (typeof range.getClientRects !== "function") {
		return undefined;
	}

	const rects = range.getClientRects();

	return rects.item(rects.length - 1) ?? undefined;
};

/**
 * What the person selects in a part of what an ask shows, words in markdown or lines of code or a
 * diff, with where beside it to offer a comment on it; `null` while nothing is selected there. Only
 * while `live`.
 */
const useSelectionOffer = (live: boolean): readonly [Offer | null, () => void] => {
	const [offer, setOffer] = useState<Offer | null>(null);
	// What is offered now, read by the listener: a selection fires its change on every step of a drag,
	// and the card is drawn again only when what it offers changes.
	const shown = useRef<Offer | null>(null);

	const offerOf = useCallback((next: Offer | null) => {
		const was = shown.current;

		const same =
			was === next ||
			(was !== null &&
				next !== null &&
				was.place === next.place &&
				JSON.stringify(was.on) === JSON.stringify(next.on) &&
				was.left === next.left &&
				was.top === next.top);

		if (same) {
			return;
		}

		shown.current = next;
		setOffer(next);
	}, []);

	useEffect(() => {
		if (!live) {
			return undefined;
		}

		const changed = () => {
			const selection = document.getSelection();

			if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
				offerOf(null);

				return;
			}

			// A triple-clicked passage's selection, as it ends where the passage does: the Comment button
			// goes under its last line, not the next one's.
			const range = passageOf(selection.getRangeAt(0));
			const start = range.startContainer;

			// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
			const at = start instanceof Element ? start : start.parentElement;
			const inCode = lineOf(start) !== null;

			const host = at?.closest<HTMLElement>(inCode ? "[data-block]" : "[data-quotable]") ?? null;

			const lines = host === null || !inCode ? undefined : linesIn(host, selection);
			const quote = host === null || inCode ? undefined : quoteIn(host, selection);
			const on = lines !== undefined ? { lines } : quote !== undefined ? { quote } : undefined;

			if (host === null || on === undefined) {
				offerOf(null);

				return;
			}

			const box = host.getBoundingClientRect();
			const line = lastLineOf(range);
			offerOf({
				place: host.dataset.block ?? "",
				on,
				left:
					line === undefined ? 0 : Math.max(0, Math.min(line.right - box.left, box.width - 120)),
				top: line === undefined ? 0 : line.bottom - box.top + 8,
			});
		};

		document.addEventListener("selectionchange", changed);

		return () => document.removeEventListener("selectionchange", changed);
	}, [live, offerOf]);

	return [offer, () => offerOf(null)];
};

/** The lines a comment is on, as its anchor names them. */
type Lines = NonNullable<Anchor["lines"]>;

/**
 * Whether a comment's lines take in `line`, on `side` (a code block's are on the new side), in the
 * file `file` of a diff of several, which a comment on one names (`filesOf`). One that names no
 * file, as none did before notes could, takes in that line of every file.
 */
const covers = (
	lines: Lines,
	line: number,
	side: "old" | "new",
	file: string | undefined,
): boolean =>
	(lines.side ?? "new") === side &&
	(lines.file === undefined || lines.file === file) &&
	line >= lines.start &&
	line <= lines.end;

/**
 * The files lines of a block can be in, as a comment on them names each, by its place: in a diff of
 * several files, which number their lines each from its own start, the path of each, as the diff
 * names it now (`diffFiles`); in a diff of one file, or any other block, none.
 */
const filesOf = (block: Block): ReadonlyArray<string> => {
	if (block.type !== "diff") {
		return [];
	}

	const files = diffFiles(block.diff, block.filename);

	return files.length > 1 ? files.map((file) => file.path) : [];
};

/** Which side and file of block `block` lines are on, as a comment on them names it. */
const sidedIn = (block: Block, side: "old" | "new", file: number) => {
	const path = filesOf(block)[file];
	const sided: Types.Mutable<Pick<NonNullable<Anchor["lines"]>, "side" | "file">> = {};

	if (block.type === "diff") {
		sided.side = side;

		if (path !== undefined) {
			sided.file = path;
		}
	}

	return sided;
};

/** The comment being written, as kept for the page: `null` where none is, or it was kept unread. */
const keptComposing = (kept: Json): Composing | null => {
	if (!isJsonObject(kept) || !isString(kept.key)) {
		return null;
	}

	const composing: Types.Mutable<Composing> = {
		key: kept.key,
		was: isString(kept.was) ? kept.was : null,
	};

	if (isNumber(kept.file)) {
		composing.file = kept.file;
	}

	return composing;
};

/**
 * Where the comments on an ask are drawn: under what each is on (Inline), in a column beside the card
 * (Side), or on a phone, which has room for neither, in a sheet the dock opens.
 */
export type Mode = "inline" | "side" | "phone";

/**
 * What the dock docked over an ask that takes comments is given: the draft its reply carries, where
 * the comments are drawn, and on a phone, how many there are and the way to their sheet.
 */
export interface CommentsDockProps {
	readonly tree: NoteTree;
	readonly draft: ReviewDrafting;
	readonly mode: Mode;
	/** Every comment the ask's sheet holds, on a phone. */
	readonly comments: number;
	readonly onComments: () => void;
}

/** "2 comments", "1 comment". */
const commentsWords = (count: number): string => (count === 1 ? "1 comment" : `${count} comments`);

/**
 * What goes with a review's verdict of its diagrams, as d1 says it beside the moves: a pencil and the
 * edits, everyone's, with the comments drafted after them ("7 edits, 2 comments"). Plain, as every
 * count in the dock is: no orange, which is a waiting agent's alone. Where a wide dock is short of
 * room (`fitMoves`), it is the pencil and the numbers alone ("✎ 7", "✎ 7, 2"), its words still said.
 */
function EditsCount({
	edits,
	comments = 0,
}: {
	readonly edits: number;
	readonly comments?: number;
}) {
	const short = "group-data-[fit=bare]/dock:sr-only group-data-[fit=short]/dock:sr-only";
	const shown = "hidden group-data-[fit=bare]/dock:inline group-data-[fit=short]/dock:inline";

	return (
		<span
			data-edits=""
			className="inline-flex min-h-8 shrink-0 items-center gap-2 rounded-lg bg-(--loopback-button,#ffffff0d) px-3 py-1 text-[15px] leading-[22px] whitespace-nowrap max-[10rem]:shrink max-[10rem]:whitespace-normal max-[10rem]:px-1 text-(--loopback-body,var(--text-color-kumo-default))"
		>
			<PencilSimple aria-hidden size={16} className="shrink-0 max-[10rem]:hidden" />
			<span className={short}>
				{comments > 0 ? `${editsWords(edits)}, ${commentsWords(comments)}` : editsWords(edits)}
			</span>
			<span aria-hidden className={shown}>
				{comments > 0 ? `${edits}, ${comments}` : edits}
			</span>
		</span>
	);
}

/**
 * What the dock says on the left of its moves (`Dock`'s `aside`): what goes with the reply ("2
 * comments"; with a review's diagrams edited, "2 edits, 1 comment" with a pencil, d1); in Side, with
 * nothing drafted, the comments still open ("2 open comments", B6C-0). A phone's has "2 comments"
 * there as the way to the ask's comments, in their sheet (ASS-0), which stays while the workspace is
 * walled (`Dock`'s `comments`), and after the edits where there are any ("3 edits", d5). While the
 * reply is too large to send, its `warning` takes the place of all that but a phone's way to the
 * comments, which still follows it.
 */
export const dockAside = ({
	mode,
	tree,
	comments,
	onComments,
	count,
	edits = 0,
	warning,
}: Pick<CommentsDockProps, "mode" | "tree" | "comments" | "onComments"> & {
	readonly count: number;
	/** Everyone's edits to a review's diagrams, which go with its verdict. */
	readonly edits?: number;
	/** Why the reply can't be sent as it is, said in place of the hint (`sizeWarning`). */
	readonly warning?: ReactNode;
}): DockAside => {
	const open = tree.open.length;

	if (mode === "phone") {
		const button =
			comments === 0 ? undefined : <CommentsButton count={comments} onClick={onComments} />;

		const lead = warning ?? (edits === 0 ? undefined : <EditsCount edits={edits} />);

		if (lead === undefined) {
			return button === undefined ? {} : { comments: button };
		}

		const aside = (
			<span className="flex flex-wrap items-center gap-x-4 gap-y-1">
				{lead}
				{button}
			</span>
		);

		return button === undefined ? { aside } : { aside, comments: button };
	}

	if (warning !== undefined) {
		return { aside: warning };
	}

	if (edits > 0) {
		return {
			aside: <EditsCount edits={edits} comments={count} />,
		};
	}

	if (count > 0) {
		return { aside: commentsWords(count) };
	}

	if (mode === "side" && open > 0) {
		return { aside: open === 1 ? "1 open comment" : `${open} open comments` };
	}

	return {};
};

/** A closed ask's round and its comments, in words. */
export interface RoundAndComments {
	readonly round?: string;
	readonly comments?: string;
}

/**
 * A closed ask's round and its comments, as E40-0 counts them beside a review's content: "Round 2"
 * and "2 comments, both resolved" (E40-0's words; one is "1 comment, resolved", more "N comments, all
 * resolved"). Nothing is owed on a closed ask, so its comments are all done. Only a review is said
 * to have rounds: an update's and a question's line counts their comments alone.
 */
const roundAndComments = (ask: NotedAsk, tree: NoteTree): RoundAndComments => {
	const total = tree.notes.length;
	const resolved = tree.notes.filter((note) => note.state === "done").length;

	const comments =
		total === 0
			? undefined
			: `${total === 1 ? "1 comment" : `${total} comments`}${
					resolved === 0
						? ""
						: resolved < total
							? `, ${resolved} resolved`
							: total === 1
								? ", resolved"
								: total === 2
									? ", both resolved"
									: ", all resolved"
				}`;

	const said: Types.Mutable<RoundAndComments> = {};

	if (ask.kind === "review" && ask.version > 1) {
		said.round = `Round ${ask.version}`;
	}

	if (comments !== undefined) {
		said.comments = comments;
	}

	return said;
};

/** How an ask that takes comments has them taken and laid out (`useCommenting`). */
export interface CommentingSetup {
	/**
	 * Whether the person may comment now: on words they select, lines, a spot, a node or a moment they
	 * pick, or from the keyboard a whole part. While they may not, none of it is drawn: no Comment
	 * beside a selection, no "Comment on …" button, and no part marked to select in.
	 */
	readonly commenting: boolean;
	/**
	 * How its kind lays the comments out (`Layouts`): where the person's choice is kept, where the
	 * comments sit until they choose, and whether the Side | Inline switch, and Side with it, wait for
	 * a comment, the person's own or one sent. An ask that waits shows neither until it has one, and
	 * lays its comments out Inline until then; a review has both while it is open, and once closed
	 * while it has comments.
	 */
	readonly layout: Layouts;
	/**
	 * Whether the ask is drawn closed (`ClosedParts`): its comments, all done, fold into the line that
	 * counts them ("2 comments, both resolved", E40-0), which opens them out in full under what each
	 * is on, as Inline's "2 resolved" row does; there is no column to hold them. A phone opens them in
	 * their sheet.
	 */
	readonly closed: boolean;
	/**
	 * Diagram mode's diagram (`kinds/diagram.tsx`), the `block`th: its notes are listed in the card,
	 * numbered and pinned on what each is on (`Commenting["diagram"]`), and every card of a note on it
	 * says where on it it is, in `placeWords`' words ("on the box Alert on-call").
	 */
	readonly diagram?: {
		readonly block: number;
		readonly placeWords: (comment: Placed) => string;
	};
}

/** A note's pin on the diagram, and the anchor it is on, for the family it is drawn on to place. */
export interface DiagramPin extends PartsPin {
	readonly on: Anchor;
	/** The round the note was made on: its lines are counted in that round's source. */
	readonly round: number;
	/** Whether it is the person's draft, its lines counted in the working source. */
	readonly draft: boolean;
}

/**
 * Diagram mode's notes on its diagram (spec §7.3, d1, d2): the list it draws in the card under the
 * summary, the pins its parts and its source's lines draw, and the ways to begin a note and to show
 * one.
 */
export interface DiagramNotes {
	/**
	 * The notes on the diagram that sit on it, in the order it reads, each numbered where it has a pin,
	 * with who wrote it, where it is, its moves and its words; the composer among them while one is
	 * written; why a part took no note; and for the keyboard, "Comment on the diagram", shown only while
	 * it has focus. On a phone, only a new note while it is written: the sheet holds the rest.
	 */
	readonly list: ReactNode;
	/** Each open note's pin on a part or on lines, numbered in the list's order. */
	readonly pins: ReadonlyArray<DiagramPin>;
	/**
	 * Opens the composer for a note on `on`, once the diagram can take it there; else says why. `part`
	 * is the arrow, row, task or chart row whose statement's lines `on` is: the note holds it, and its
	 * lines follow it (`useCarriedNotes`).
	 */
	readonly begin: (on: Anchor, part?: Part) => void;
	/** A pick of a source's line by its number: a new note on it, or with Shift, the open one run on to it. */
	readonly onLine: (line: number, extend: boolean) => void;
	/** A pin pressed: its note scrolled into view in the card and ringed, or on a phone, the sheet opened. */
	readonly show: (id: string) => void;
}

/**
 * How a kind draws a block through the layer, where not as `BlockView` draws it with the layer's
 * hooks.
 */
export interface BlockDrawn {
	/**
	 * The block as it is written, in place of drawing it, as a plan's Raw draws it: its words can't be
	 * selected to comment on, so its comments all sit under it. `undefined` draws it as usual.
	 */
	readonly written?: ReactNode;
	/** Whether its markdown is a plan's, and the plan's title: drawn as `Prose`'s `plan` draws it. */
	readonly plan?: { readonly title: string } | undefined;
	/** Whether its markdown's task lists are live checklists, as an open update's are. */
	readonly live?: boolean;
	/** Whether a Mermaid diagram has Source on its figure, opening its source read only: an update's. */
	readonly withSource?: boolean;
	/** A Mermaid diagram's Edit, on its figure, opening diagram mode on it: a review's. */
	readonly onEdit?: (() => void) | undefined;
	/** A plan's Mermaid fences, drawn as diagrams with Source, and Edit where the plan is the person's. */
	readonly fences?: Fences | undefined;
}

/**
 * A plan's Mermaid fences, by their number among its markdown's Mermaid fences from 1, as the
 * contract counts them (`mermaidFences`): each drawn as a diagram with Source on its figure, opening
 * its source read only, and Edit (`onEdit`) while the plan is the person's to answer, opening diagram
 * mode on it. A fence the person edited is drawn as they left it (`sourceOf`).
 */
export interface Fences {
	readonly onEdit?: ((fence: number) => void) | undefined;
	readonly sourceOf?: ((fence: number) => string | undefined) | undefined;
}

/** What draws the comments on words of a part under the passages they are on. */
export type PartHooks = Pick<BlockHooks, "marks" | "under">;

/** Where a comment is read and written: its card or its composer, or the column of all of them. */
const IN_A_COMMENT = "[data-note], [data-comments]";

/**
 * Whether the person is at a comment: writing one or answering one, or on a control of its card. They
 * still are where the focus went nowhere, as it does once a comment is saved, until it goes elsewhere.
 */
const useAtComment = (): readonly [boolean, (at: boolean) => void] => {
	const [at, setAt] = useState(false);

	useEffect(() => {
		const entered = ({ target }: Event) =>
			// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
			setAt(target instanceof Element && target.closest(IN_A_COMMENT) !== null);

		document.addEventListener("focusin", entered);

		return () => document.removeEventListener("focusin", entered);
	}, []);

	return [at, setAt];
};

/**
 * The person's comments on what an ask shows, as `useCommenting` lays them out, and the parts each
 * kind draws its card with.
 */
export interface Commenting {
	readonly tree: NoteTree;
	readonly draft: ReviewDrafting;
	readonly mode: Mode;
	/** Every comment on the ask, as `commentsOf` places them. */
	readonly comments: ReadonlyArray<Placed>;
	readonly counts: Counts;
	/** What the dock is given, beside the ask and what it does once the reply went. */
	readonly dock: CommentsDockProps;
	/** What the card's `Frame` takes: in Side, the column of comments beside it. */
	readonly frame: { readonly aside?: ReactNode; readonly over?: boolean };
	/** The Side | Inline switch, for the card header's actions, where it is offered. */
	readonly layoutSwitch: ReactNode | undefined;
	/**
	 * A part beside the blocks, around what draws it: a title, a summary, or one of the agent's
	 * messages (`on`), whose words take a comment as a block's do. `name` is how its "Comment on …"
	 * button names it ("the title").
	 */
	readonly part: (on: On, name: string, draw: (hooks: PartHooks) => ReactNode) => ReactNode;
	/** A block, the `index`th from 0, with what takes a comment on it and the comments on it. */
	readonly block: (block: Block, index: number, drawn?: BlockDrawn) => ReactNode;
	/**
	 * What a new version took from the person's draft while the ask is theirs: the comments it couldn't
	 * hold, and a review's diagram edits it replaced, unsent (`useReplaced`). `null` with none.
	 */
	readonly dropped: ReactNode;
	/** Inline, how many comments are open ("2 open comments"), to say above the content; `null` else. */
	readonly openLine: string | null;
	/** Inline, an earlier round's comments whose words the version shown no longer has, by round. */
	readonly earlier: ReactNode;
	/** A closed ask's comments on the agent's answers, opened out: it draws no thread to hold them. */
	readonly answered: ReactNode;
	/** A closed ask's round and its comments in one line, the comments opening out (E40-0). */
	readonly countLine: ReactNode;
	/** Whether that line counts comments. */
	readonly countsComments: boolean;
	/** On a phone, the way to a closed ask's comments, as it has no dock: `null` else. */
	readonly closedComments: ReactNode;
	/** What the thread takes to draw the comments on the agent's messages, and what came back on them. */
	readonly thread: {
		readonly notesShown: true;
		readonly around: (turn: number) => Around;
		readonly cameBack: (entry: Extract<Entry, { readonly author: "agent" }>) => ReactNode;
	};
	/** Which comment's composer is open, for `CommentingLayer` to hold. */
	readonly composing: {
		readonly composing: Composing | null;
		readonly setComposing: (next: Composing | null) => void;
	};
	/** A phone's sheet of the comments, for `CommentingLayer` to draw. */
	readonly sheet: ReactNode;
	/** Diagram mode's notes on its diagram, where the setup names one (`CommentingSetup["diagram"]`). */
	readonly diagram: DiagramNotes | null;
}

/**
 * The person commenting on what an ask shows, as a review has it, for any kind to draw its own card
 * through: a review and a plan, which draw their head and blocks, and the thread.
 *
 * While `commenting` lets them, they comment on any part: words they select in markdown (Comment,
 * beside the selection), lines of code or of a diff so too, or by a number (Shift for a run of them),
 * a spot on an image (in the smallest region holding it), a moment of a video ("Comment at 0:42"), a
 * node of a diagram, or a whole part from the keyboard. Each anchor is checked against its part
 * before its composer opens, and what stops it shows there. What they write is a draft, kept in this
 * browser until it goes with their reply, and carried to a new version as far as it fits.
 *
 * The comments are laid out as the person last chose (`useReviewLayout`), with the switch in the
 * card's header (`layoutSwitch`):
 *
 * - Side: the list folds to its rail while the ask is open, and the comments sit in a column beside
 *   the card, under Open and Resolved, while the words of each open one are underlined in it.
 * - Inline: every open comment sits under what it is on, a quote under its passage; those resolved
 *   fold into one "2 resolved" row under their part.
 *
 * A phone has room for neither: its words are underlined, a new comment is written where it is on,
 * and the dock's "2 comments" opens them all in a sheet.
 *
 * A comment from an earlier round sits where its words are now (`placeOf`), named by its round; one
 * whose words are gone is listed after the rest, under "On round 1".
 *
 * When the agent answers, the latest of its turns in the thread says what came back on the comments
 * (`cameBack`): each it replied on with the reply under it, each it resolved folded to one line, and
 * how many are still open, under its message and its round.
 */
export const useCommenting = (
	ask: NotedAsk,
	{ commenting, layout: layouts, closed, diagram }: CommentingSetup,
): Commenting => {
	const live = ask.status === "awaiting_human";
	// Whether a closed ask's comments, folded into the line that counts them, are opened out.
	const [unfolded, setUnfolded] = useState(false);
	const wide = useWide();
	const me = useMe();
	const [layout, setLayout] = useReviewLayout(layouts);
	const tree = useMemo(() => foldNotes(ask.thread), [ask.thread]);
	const draft = useReviewDraft(ask);
	// A review's diagram edits a new round replaced, unsent.
	const replaced = useReplaced(ask);

	// The comment being written, kept for the page while the ask is at this turn, so going to another
	// ask and back finds it open; on the next, its words are a draft like any other.
	const [composingAt, setComposing] = usePageDraft(ask, "composing", keptComposing, null);

	const [problem, setProblem] = useState<{ readonly place: string; readonly text: string } | null>(
		null,
	);

	const [offer, dropOffer] = useSelectionOffer(commenting);
	const [moments] = useState(momentsStore);
	const [sheet, setSheet] = useState(false);
	// The diagram's note a pin was pressed for, ringed for a moment, and the list it is in.
	const [ringing, setRinging] = useState<{ readonly id: string } | null>(null);
	const diagramList = useRef<HTMLElement | null>(null);
	// What the ask shows, read once for it: its blocks' marks and picks below are made again only when
	// those blocks are.
	const content = useMemo(() => contentOf(ask.prompt), [ask]);
	const { notes: drafts } = draft.draft;
	// Placed once for what they depend on: a key typed in the dock's box moves none of them.
	const comments = useMemo(() => commentsOf(ask, tree, drafts, me), [ask, tree, drafts, me]);

	// An ask with comments, or open to them: one closed with none has nothing to lay out. One that
	// waits for a comment has nothing to lay out until it has one.
	const takes = layouts.onDemand ? comments.length > 0 : live || tree.notes.length > 0;

	// Side folds the list to its rail while the ask is open, and needs room beside it for the card at
	// its narrowest and the comments at theirs. With the list opened out in a narrow window there is
	// none: the comments are drawn Inline, the list stays as the person opened it, and folding it again
	// gives the ask its Side back. Meanwhile there is no switch to offer Side.
	const wantsSide = wide && !closed && layout === "side" && takes;
	const room = use(AskRoom);
	const sideFits = room === null || commentsRoomIn(room) >= COMMENTS.min;
	const laid: Mode = !wide ? "phone" : wantsSide && sideFits ? "side" : "inline";
	// While the person writes a comment, the comments stay laid out as they were, whatever the window
	// becomes, as when they zoom in to read what they write: the field they are in would go with the
	// layout. A column there is no room beside the card for any more is drawn over it (`isOver`). Their own
	// choice of Side or Inline moves them all the same.
	const [atComment, setAtComment] = useAtComment();
	const [stood, setStood] = useState({ mode: laid, layout });
	const isKept = atComment && !closed && takes && stood.layout === layout;
	const mode = isKept ? stood.mode : laid;

	if (stood.mode !== mode || stood.layout !== layout) {
		setStood({ mode, layout });
	}

	const isOver = mode === "side" && laid !== "side";

	/** Closes the column over the card: the focus goes to the dock, where a phone's comments open from. */
	const closeOver = () => {
		setAtComment(false);
		requestAnimationFrame(() =>
			document.querySelector<HTMLElement>(`[${DOCK}] button:enabled`)?.focus(),
		);
	};

	useRailWhile(wantsSide);

	// A composer whose comment the draft no longer has, as a new version drops it, is closed.
	const composing =
		composingAt !== null && drafts.some((note) => note.key === composingAt.key)
			? composingAt
			: null;

	// A closed ask's comments are drawn, all in full as they are all done, once the line that counts
	// them is opened; a phone opens them in their sheet instead.
	const drawnClosed = closed && mode !== "phone" && unfolded;

	// A closed ask pins every comment with a spot, done as they all are.
	const pins = pinsOf(closed ? comments.map((each) => ({ ...each, done: false })) : comments);

	const counts = countsOf(comments, composing?.key);

	/**
	 * Whether the card itself draws an open comment's card where it is on: Inline, every one; a phone,
	 * only a new one while it is written; Side, none, as the column holds them.
	 */
	const onPage = (comment: Placed): boolean =>
		mode === "inline" ||
		(mode === "phone" && composing?.key === comment.id && composing.was === null);

	/** Closes the open composer: one never written in is let go, an edit emptied goes back. */
	const leaveComposer = () => {
		if (composing === null) {
			return;
		}

		const open = drafts.find((note) => note.key === composing.key);

		if (open !== undefined && !hasWords(open.text)) {
			if (composing.was === null) {
				draft.drop(open.key);
			} else {
				draft.write(open.key, composing.was);
			}
		}

		setComposing(null);
	};

	/** Opens or closes a phone's sheet of comments, letting go of a composer on the way. */
	const showSheet = (open: boolean) => {
		leaveComposer();
		setSheet(open);
	};

	/**
	 * The working source of the diagram a comment is on, where people edit it: the source the person
	 * sees, whose lines a comment on them counts, and whose added boxes it may be on (spec §5.2).
	 */
	const editedOn = (on: On): string | undefined => {
		const number = blockNumber(on);

		return number === undefined ? undefined : workingSourceOf(ask, number, me);
	};

	/**
	 * What holds a comment's lines on a diagram people edit (`Held`): the working source they are
	 * counted in, and the part they are the statement of, where it was made on one.
	 */
	const heldOn = (on: On, part?: Part): Held | undefined => {
		const edited = editedOn(on);

		if (edited === undefined || shownOn(on)?.lines === undefined) {
			return undefined;
		}

		return part === undefined
			? { counted: sourceKey(edited) }
			: { counted: sourceKey(edited), part };
	};

	/**
	 * Opens a composer on `on`, once its part can take a comment there; else says why, there. `file` is
	 * the diff's file a pick of lines is in; `part`, a diagram's part whose statement's lines `on` is.
	 */
	const begin = (on: On, file?: number, part?: Part) => {
		const stopped = onProblem(ask, on, editedOn(on));

		leaveComposer();

		if (stopped !== null) {
			setProblem({ place: placeKey(on), text: stopped });

			return;
		}

		setProblem(null);
		const opened: Types.Mutable<Composing> = { key: draft.add(on, heldOn(on, part)), was: null };

		if (file !== undefined) {
			opened.file = file;
		}

		setComposing(opened);
	};

	/** A new comment on what the person selected in a block: its words, or its lines of code. */
	const onSelected = (number: number, block: Block, on: Offer["on"]) => {
		if ("quote" in on) {
			begin({ block: number, quote: on.quote });

			return;
		}

		const { start, end, side, file } = on.lines;
		const at: Anchor = { block: number, lines: { start, end, ...sidedIn(block, side, file) } };
		const stopped = anchorProblem(block, at, workingSourceOf(ask, number, me));

		if (stopped === null) {
			begin(at, file);
		} else {
			setProblem({ place: `${number}`, text: stopped });
		}
	};

	/**
	 * A pick of a line: a new comment on it, or with Shift, the open one's lines run on to it, within
	 * its file. A diff of several files numbers each from its own start, so a run across two would
	 * name lines of both.
	 */
	const onLine =
		(number: number, block: Block) =>
		(line: number, side: "old" | "new", extend: boolean, file: number) => {
			const sided = sidedIn(block, side, file);

			const open =
				composing === null ? undefined : drafts.find((note) => note.key === composing.key);

			const at = open === undefined ? undefined : shownOn(open.on);
			const lines = at?.lines;

			if (
				extend &&
				open !== undefined &&
				at?.block === number &&
				composing?.file === file &&
				lines !== undefined &&
				(lines.side ?? "new") === side
			) {
				const on = {
					block: number,
					lines: { start: Math.min(lines.start, line), end: Math.max(lines.end, line), ...sided },
				};

				const stopped = anchorProblem(block, on, workingSourceOf(ask, number, me));

				if (stopped === null) {
					draft.place(open.key, on, heldOn(on));
				} else {
					setProblem({ place: `${number}`, text: stopped });
				}

				return;
			}

			begin({ block: number, lines: { start: line, end: line, ...sided } }, file);
		};

	/** The comments on the part at `place`, as `placeKey` names it. */
	const commentsAt = (place: string): ReadonlyArray<Placed> =>
		comments.filter((comment) => comment.sits && placeKey(comment.on) === place);

	/**
	 * The comments drawn as open on the part at `place`: a closed ask's are all done, and all drawn as an
	 * open one is, once opened out.
	 */
	const openAt = (place: string): ReadonlyArray<Placed> => {
		const here = commentsAt(place);

		if (closed) {
			return drawnClosed ? here : [];
		}

		return here.filter((comment) => !comment.done);
	};

	// Each block's lines are marked where its open comments are on them, and picked for a new one, by
	// functions made again only when those lines or the content change: a block of thousands of lines
	// is then drawn again only when its marks do, not for each key the person types.
	const lineKey = JSON.stringify(
		content.map((_, index) =>
			openAt(`${index + 1}`).flatMap((each) => {
				const lines = shownOn(each.on)?.lines;

				return lines === undefined ? [] : [lines];
			}),
		),
	);

	const lineMarks = useMemo(() => {
		// SAFETY: `lineKey` is this hook's own JSON of each block's open comments' lines.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- decoding it would add a refusal of what `lineKey` holds, which this reads as written
		const marked = JSON.parse(lineKey) as ReadonlyArray<ReadonlyArray<Lines>>;

		return content.map((block, index) => {
			const files = filesOf(block);
			const on = marked[index] ?? [];

			return (line: number, side: "old" | "new", file: number) =>
				on.some((lines) => covers(lines, line, side, files[file]));
		});
	}, [content, lineKey]);

	const picking = useRef(onLine);
	useLayoutEffect(() => {
		picking.current = onLine;
	});

	const linePicks = useMemo(
		() =>
			content.map(
				(block, index) => (line: number, side: "old" | "new", extend: boolean, file: number) =>
					picking.current(index + 1, block)(line, side, extend, file),
			),
		[content],
	);

	// Diagram mode's diagram, where the setup names one: its open notes that sit on it, each on a
	// part or on lines numbered for its pin, in the order the list reads.
	const diagramPlace = diagram === undefined ? undefined : `${diagram.block}`;
	const onDiagram = diagramPlace === undefined ? [] : openAt(diagramPlace);
	const diagramNumbers = new Map<string, number>();

	for (const each of onDiagram) {
		const at = shownOn(each.on);

		if (at?.region !== undefined || at?.lines !== undefined) {
			diagramNumbers.set(each.id, diagramNumbers.size + 1);
		}
	}

	/**
	 * What a comment's card says of where it is: on diagram mode's diagram, its number where it has a
	 * pin, and its place in words, whatever round it was made on; nothing more on anything else.
	 */
	const describedOn = (comment: Placed): { readonly number?: number; readonly place?: string } => {
		if (diagram === undefined || blockNumber(comment.on) !== diagram.block) {
			return numbered(pins, comment.id);
		}

		const number = comment.sits ? diagramNumbers.get(comment.id) : undefined;
		const place = diagram.placeWords(comment);

		return number === undefined ? { place } : { number, place };
	};

	const card = (comment: Placed, placed: boolean) => (
		<NoteCard
			key={comment.id}
			ask={ask}
			note={comment.note}
			draft={draft}
			placed={placed}
			{...describedOn(comment)}
		/>
	);

	/** Resolved comments, folded into one row that opens to them, as Inline draws them. */
	const folded = (done: ReadonlyArray<Placed>) =>
		done.length === 0 ? null : (
			<div {...{ [ASIDE]: "" }}>
				<ResolvedFold count={done.length}>
					<div className="flex flex-col gap-3">{done.map((each) => card(each, false))}</div>
				</ResolvedFold>
			</div>
		);

	/** What draws the comments on words of a part under the passages they are on. */
	const marksOf = (quoted: ReadonlyArray<Placed>): PartHooks => {
		if (quoted.length === 0) {
			return {};
		}

		const byId = new Map(quoted.map((each) => [each.id, each]));

		return {
			marks: quoted.map((each) => ({ key: each.id, quote: each.on.quote ?? "" })),
			under: (keys: ReadonlyArray<string>, placed: boolean) =>
				keys.flatMap((key) => {
					const comment = byId.get(key);

					return comment === undefined || !onPage(comment) ? [] : [card(comment, placed)];
				}),
		};
	};

	/**
	 * What is drawn under the part at `place`: why it took no comment there, the comment offered on what
	 * the person selected in it, the comments on it, and Inline, those resolved.
	 */
	const besides = (
		place: string,
		under: ReadonlyArray<Placed>,
		selected: (on: Offer["on"]) => void,
	): ReactNode => (
		<>
			{problem?.place === place ? (
				<p
					role="alert"
					{...{ [OURS]: "" }}
					className="flex items-center gap-2 text-[14px] leading-5 text-kumo-default"
				>
					<WarningCircle aria-hidden size={16} className="shrink-0" />
					{problem.text}
				</p>
			) : null}
			{offer?.place === place ? (
				<button
					type="button"
					{...{ [ASIDE]: "" }}
					// Keeps the selection: it is what the comment is on.
					onMouseDown={(event: MouseEvent) => event.preventDefault()}
					onClick={() => {
						selected(offer.on);
						dropOffer();
						document.getSelection()?.removeAllRanges();
					}}
					style={{ left: offer.left, top: offer.top }}
					className="absolute z-10 flex h-[34px] items-center gap-1.5 rounded-lg bg-kumo-brand px-3 text-[14px] leading-5 font-semibold text-kumo-inverse shadow-[0_4px_10px_#00000040] hover:bg-kumo-brand-hover"
				>
					<ChatText aria-hidden size={16} />
					Comment
				</button>
			) : null}
			{under.length === 0 ? null : (
				<div {...{ [ASIDE]: "" }} className="flex flex-col gap-3">
					{under.map((each) => card(each, false))}
				</div>
			)}
			{mode === "inline" && !closed ? folded(commentsAt(place).filter((each) => each.done)) : null}
		</>
	);

	/**
	 * How the part at `place` is positioned: what is offered on a selection in it is placed from its
	 * corner. A review's parts always are; on an ask that waits for a comment, a part is only while a
	 * comment is offered in it, so it is drawn on the page exactly as without the layer: a positioned
	 * box around a video draws the page's text a shade differently.
	 */
	const placed = (place: string): string =>
		layouts.onDemand && offer?.place !== place ? "" : "relative";

	const blockAt = (block: Block, index: number, drawn?: BlockDrawn): ReactNode => {
		const number = index + 1;
		const written = drawn?.written;
		// Whether its words are drawn, to select and to underline a comment's quote in.
		const worded = written === undefined && block.type === "markdown";
		const open = openAt(`${number}`);
		const quoted = worded ? open.filter((each) => each.on.quote !== undefined) : [];
		const under = open.filter((each) => !quoted.includes(each) && onPage(each));
		const pinned = open.filter((each) => shownOn(each.on)?.point !== undefined);
		const marked = lineMarks[index];
		const picked = linePicks[index];
		const hooks: Types.Mutable<BlockHooks> = {};

		if (marked !== undefined) {
			hooks.marked = marked;
		}

		Object.assign(hooks, marksOf(quoted));

		if (pinned.length !== 0) {
			hooks.pins = pinned.map((each) => {
				const at = shownOn(each.on)?.point;

				return at === undefined ? null : (
					<Pin key={each.id} number={pins.get(each.id) ?? 0} mine={each.mine} at={at} />
				);
			});
		}

		if (commenting) {
			if (picked !== undefined) {
				hooks.onLine = picked;
			}

			hooks.onSpot = (spot) => {
				const region = block.type === "image" ? regionAt(block, spot) : undefined;
				const at: Types.Mutable<Anchor> = { block: number, point: spot };

				if (region !== undefined) {
					at.region = region.id;
				}

				begin(at);
			};

			hooks.onTime = (seconds, started) => moments.set(number, seconds, started);
			hooks.onNode = (id) => begin({ block: number, region: id });
		}

		return (
			<div
				// Blocks are an ordered snapshot that never changes and has no ids: position is identity.
				key={index}
				data-block={number}
				{...(commenting && worded ? { "data-quotable": number } : {})}
				className={`${placed(`${number}`)} flex flex-col gap-3`}
			>
				{commenting ? (
					// For the keyboard, which can't select words or point at a spot: a comment on the whole
					// part, its button shown only while it has focus.
					<button
						type="button"
						{...{ [ASIDE]: "" }}
						onClick={() => begin({ block: number })}
						className={KEYBOARD}
					>
						Comment on {blockName(block, number)}
					</button>
				) : null}
				{written ?? (
					<BlockView
						block={block}
						hooks={hooks}
						plan={drawn?.plan}
						live={drawn?.live === true}
						withSource={drawn?.withSource === true}
						onEdit={drawn?.onEdit}
						fences={drawn?.fences}
					/>
				)}
				{commenting && block.type === "video" ? (
					<MomentButton
						moments={moments}
						block={number}
						onDemand={layouts.onDemand}
						onPick={(seconds) => begin({ block: number, time: seconds })}
					/>
				) : null}
				{besides(`${number}`, under, (on) => onSelected(number, block, on))}
			</div>
		);
	};

	const partAt = (whole: On, name: string, draw: (hooks: PartHooks) => ReactNode): ReactNode => {
		const place = placeKey(whole);
		const open = openAt(place);
		const quoted = open.filter((each) => each.on.quote !== undefined);

		return (
			<div
				data-block={place}
				{...(commenting ? { "data-quotable": place } : {})}
				className={`${placed(place)} flex flex-col gap-3`}
			>
				{commenting ? (
					<button
						type="button"
						{...{ [ASIDE]: "" }}
						onClick={() => begin(whole)}
						className={KEYBOARD}
					>
						Comment on {name}
					</button>
				) : null}
				{draw(marksOf(quoted))}
				{besides(
					place,
					open.filter((each) => !quoted.includes(each) && onPage(each)),
					(on) => {
						if ("quote" in on) {
							begin({ ...whole, quote: on.quote });
						}
					},
				)}
			</div>
		);
	};

	// A closed ask draws no thread, so its comments on the agent's answers are drawn after the rest.
	const onAnswers = drawnClosed ? comments.filter((each) => each.sits && isSaid(each.on)) : [];

	// Inline, an earlier round's comments whose words the version shown no longer has, by round.
	const gone = new Map<number, Array<Placed>>();

	if (mode === "inline") {
		for (const each of comments) {
			if (!each.sits) {
				gone.set(each.round, [...(gone.get(each.round) ?? []), each]);
			}
		}
	}

	const open = tree.open.length;

	const earlier =
		closed && !drawnClosed
			? null
			: [...gone].map(([round, list]) => (
					<section key={round} {...{ [OURS]: "" }} className="flex flex-col gap-3 pt-6">
						<RoundHeading round={round} level="h2" />
						{(closed ? list : list.filter((each) => !each.done)).map((each) => card(each, false))}
						{closed ? null : folded(list.filter((each) => each.done))}
					</section>
				));

	const answered =
		onAnswers.length === 0 ? null : (
			<section
				aria-label="Comments on the agent's answers"
				{...{ [OURS]: "" }}
				className="flex flex-col gap-3 pt-6"
			>
				{onAnswers.map((each) => card(each, false))}
			</section>
		);

	// A closed ask's round and comments: E40-0's line, its comments' part opening them out on a wide
	// screen, as Inline's "2 resolved" row does; a phone's, which opens them in their sheet, only says.
	const { round: roundWords, comments: commentWords } = closed ? roundAndComments(ask, tree) : {};

	const countLine =
		roundWords === undefined && commentWords === undefined ? null : (
			<p className="text-[15px] leading-[22px] text-(--loopback-label,#8b8b93)">
				{roundWords}
				{roundWords !== undefined && commentWords !== undefined ? " · " : null}
				{commentWords === undefined ? null : mode === "phone" ? (
					commentWords
				) : (
					<button
						type="button"
						aria-expanded={unfolded}
						onClick={() => setUnfolded(!unfolded)}
						className="rounded-sm hover:text-kumo-default"
					>
						{commentWords}
					</button>
				)}
			</p>
		);

	const all = counts.open + counts.resolved;

	// A pin pressed: its note brought into view in the card, and ringed for a moment.
	useLayoutEffect(() => {
		if (ringing === null) {
			return undefined;
		}

		const note = [
			...(diagramList.current?.querySelectorAll<HTMLElement>("[data-note]") ?? []),
		].find((each) => each.dataset["note"] === ringing.id);

		note?.scrollIntoView({ block: "nearest", behavior: "smooth" });
		const timer = setTimeout(() => setRinging(null), RING_MS);

		return () => clearTimeout(timer);
	}, [ringing]);

	const diagramNotes = ((): DiagramNotes | null => {
		if (diagram === undefined || diagramPlace === undefined) {
			return null;
		}

		const number = diagram.block;
		const block = content[number - 1];
		const shown = onDiagram.filter(onPage);

		const resolved =
			mode === "inline" && !closed ? commentsAt(diagramPlace).filter((each) => each.done) : [];

		const refused = problem?.place === diagramPlace ? problem.text : null;
		const listed = shown.length > 0 || resolved.length > 0 || refused !== null;

		const list =
			!listed && !commenting ? null : (
				<section
					ref={diagramList}
					aria-label="Comments on the diagram"
					{...{ [OURS]: "" }}
					data-block={diagramPlace}
					className={`relative flex flex-col gap-3.5 ${
						listed ? "mt-4 border-t border-(--loopback-rule,var(--color-kumo-hairline)) pt-4" : ""
					}`}
				>
					{commenting ? (
						// For the keyboard, which can't point at a part: a note on the whole diagram, its button
						// shown only while it has focus.
						<button
							type="button"
							{...{ [ASIDE]: "" }}
							onClick={() => begin({ block: number })}
							className={KEYBOARD}
						>
							Comment on the diagram
						</button>
					) : null}
					{refused === null ? null : (
						<p
							role="alert"
							className="flex items-center gap-2 text-[14px] leading-5 text-kumo-default"
						>
							<WarningCircle aria-hidden size={16} className="shrink-0" />
							{refused}
						</p>
					)}
					{shown.map((each) => {
						const rung = ringing?.id === each.id;

						return (
							<div
								key={each.id}
								{...(rung ? { "data-ringed": "" } : {})}
								className={`rounded-lg outline-2 outline-offset-4 transition-[outline-color] duration-300 ${
									rung ? "outline-[#F5F5F599]" : "outline-transparent"
								}`}
							>
								{card(each, false)}
							</div>
						);
					})}
					{folded(resolved)}
				</section>
			);

		return {
			list,
			pins: onDiagram.flatMap((each): Array<DiagramPin> => {
				const at = shownOn(each.on);
				const pinned = diagramNumbers.get(each.id);

				return at === undefined || pinned === undefined
					? []
					: [
							{
								id: each.id,
								number: pinned,
								mine: each.mine,
								on: at,
								round: each.round,
								draft: isDraft(each),
							},
						];
			}),
			begin: (on, part) => begin(on, undefined, part),
			onLine: (line, extend) => {
				if (block !== undefined) {
					onLine(number, block)(line, "new", extend, 0);
				}
			},
			show: (id) => {
				if (mode === "phone") {
					showSheet(true);
				} else {
					setRinging({ id });
				}
			},
		};
	})();

	return {
		tree,
		draft,
		mode,
		comments,
		counts,
		dock: { tree, draft, mode, comments: all, onComments: () => showSheet(true) },
		frame:
			mode === "side"
				? {
						over: isOver,
						aside: (
							<CommentsColumn
								ask={ask}
								draft={draft}
								comments={comments}
								onClose={isOver ? closeOver : undefined}
							/>
						),
					}
				: {},
		layoutSwitch:
			!closed && wide && takes && sideFits ? (
				<LayoutSwitch layout={layout} onChange={setLayout} />
			) : undefined,
		part: partAt,
		block: blockAt,
		dropped:
			live && (draft.dropped.length > 0 || replaced !== null) ? (
				<DroppedNotice ask={ask} notes={draft.dropped} replaced={replaced} />
			) : null,
		openLine:
			mode === "inline" && open > 0
				? open === 1
					? "1 open comment"
					: `${open} open comments`
				: null,
		earlier,
		answered,
		countLine,
		countsComments: commentWords !== undefined,
		closedComments:
			// A closed ask has no dock to open its comments from.
			mode === "phone" && !live && all > 0 ? (
				<CommentsButton count={all} onClick={() => showSheet(true)} />
			) : null,
		thread: {
			notesShown: true,
			around: (turn) => (words) => partAt({ turn }, "the agent's answer", words),
			cameBack: (entry) => cameBack({ ask, entry, comments, draft }),
		},
		composing: { composing, setComposing },
		sheet:
			mode === "phone" ? (
				<CommentsSheet
					ask={ask}
					draft={draft}
					comments={comments}
					open={sheet}
					onClose={() => showSheet(false)}
					describe={describedOn}
				/>
			) : null,
		diagram: diagramNotes,
	};
};

/**
 * What holds a card drawn through `useCommenting`: which comment's composer is open, for each card
 * to draw it in its place, and on a phone, the sheet of comments after the card.
 */
export function CommentingLayer({
	notes,
	children,
}: {
	readonly notes: Commenting;
	readonly children: ReactNode;
}) {
	return (
		<ComposingContext value={notes.composing}>
			{children}
			{notes.sheet}
		</ComposingContext>
	);
}

/**
 * What an update or a question says of its comments above its content, as a review does: the draft
 * comments a new version couldn't hold, while it is the person's; Inline, how many are open; and once
 * closed, the line that counts them, which opens them out (E40-0), or on a phone, which opens them in
 * their sheet (`closedComments`), nothing here. Nothing at all while it has no comments.
 */
export function CommentsSaid({ notes }: { readonly notes: Commenting }) {
	return (
		<>
			{notes.dropped === null ? null : <div className="pt-6 md:pt-7">{notes.dropped}</div>}
			{notes.openLine === null ? null : (
				<p className="pt-6 text-[15px] leading-[22px] text-kumo-subtle md:pt-7">{notes.openLine}</p>
			)}
			{notes.countsComments && notes.mode !== "phone" ? (
				<div className="pt-6 md:pt-7">{notes.countLine}</div>
			) : null}
		</>
	);
}
