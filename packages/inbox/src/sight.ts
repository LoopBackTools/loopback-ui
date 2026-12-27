import { DENY } from "@loopbacktools/client";
import type { ReplyBody } from "@loopbacktools/client";
import {
	createContext,
	use,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type { RefObject } from "react";
import { isPermission } from "./asks.ts";
import type { KnownAsk } from "./asks.ts";
import { coveredIn } from "./diagram/covered.ts";
import { canRead } from "./diagram/readable.ts";
import { timeOf } from "./glass.ts";
import { PageMemoryContext } from "./memory.ts";
import { LONG_ENOUGH, isBeyond, isShowing, look, unseenOf } from "./on-screen.ts";
import type { Looked, Strip } from "./on-screen.ts";
import { ASIDE } from "./review/anchor.ts";

/*
 * A part of an ask has been seen where it was free to be: inside its diagram's stage or the ask, inside
 * every box it lies in that the person can scroll, and clear of whatever is pinned over it there, as a
 * chart's dates and names are while the rest goes by under them. `freeFor` alone says where that is.
 * How a wide part is cut into slices, what counts as seen, where a press goes and whether it got there
 * all ask it: were one of them to go by another box, a press would go where nothing ever counts, and
 * the yes would stay shut.
 *
 * On a stage, a part whose words can't be read there hasn't been seen either, wherever it stands: a box
 * or a label of the drawing lies on them, or other words do (`coveredIn`).
 */

/**
 * Whether a reply says yes to what the agent sent, so that it goes only once all of that has been on
 * screen (`Sight`): Allow on a permission prompt, and whatever else but Deny is ever answered to one,
 * Approve on a plan or a review, and Done. Every reply passes here on its way out (`useSend`), so a new
 * kind of ask can't leave it out, and a new kind of reply doesn't compile until it says which it is.
 */
export const saysYes = (ask: KnownAsk, reply: ReplyBody): boolean => {
	switch (reply.outcome) {
		case "approved":
		case "done":
			return true;
		case "answered":
			return (
				isPermission(ask) &&
				!reply.answers.every(({ selected }) => selected.length === 1 && selected[0] === DENY)
			);
		case "changes_requested":
		case "cant_do":
		case "read":
		case "follow_up":
		case "dismissed":
			return false;
	}
};

/**
 * Marks what the inbox drew around an ask that isn't what the agent sent: who asked and when, the
 * person's own words, their comments. It needn't have been on screen, and some of it changes with the
 * clock, which would make it new again each minute.
 */
export const OURS = "data-ours";

/** Marks the dock with what it covers of the ask under it: a phone's fade counts as covered. */
export const DOCK = "data-dock";

/** Marks what comes into view as one with what has the focus in it, as the source's panel does. */
export const TOGETHER = "data-together";

/** Marks a part that folds, by a name of its own; the button that folds it is marked `FOLDS`. */
export const FOLD = "data-fold";
export const FOLDS = "data-folds";

/**
 * Marks what is drawn in one of several views, as "content/raw": what is in view, then the view it is
 * drawn in. Seeing all of any one view is seeing it, as a plan's Rendered and its Raw are.
 */
export const VIEWS = "data-views";

/**
 * What a view leaves out, and the way to it: a line marked `LEFT_OUT` shows in this view alone, and in
 * a view that leaves some out, the button to the one that has them is marked `HAS_THEM`. A plan's
 * hidden lines show in Raw, so seeing all of Rendered is seeing it all but them.
 */
export const LEFT_OUT = "data-hidden";
export const HAS_THEM = "data-has-hidden";

/** Marks what stands where something of the agent's is still to come: it hasn't been seen till it has. */
export const LOADING = "data-loading";

/**
 * Marks the dock's line on why nothing was sent, while it stands by itself at the foot of the screen,
 * its dock out of sight (`Said`). What it covers isn't seen, as under the dock.
 */
export const SAID = "data-said";

/** Marks what is drawn over the ask from inside it, as a box's editor at the foot of the screen: what it covers isn't seen. */
export const LAID_OVER = "data-laid-over";

/** Marks a field that shows something of the agent's, with what it shows: a field's own words are no text of the page. */
export const SHOWS = "data-shows";

/** Marks a diagram's drawing on its stage (`Stage`). */
export const STAGED = "data-staged";

/**
 * The attributes the parts are read by. The page is read again as any of them changes, so one that marks
 * anything has to be here: a mark that came or went unnoticed would leave a part as it was.
 */
const MARKS = [
	OURS,
	DOCK,
	FOLD,
	FOLDS,
	VIEWS,
	LEFT_OUT,
	HAS_THEM,
	LOADING,
	STAGED,
	SHOWS,
	"aria-expanded",
	"src",
];

/** What never holds the agent's words. */
const SKIPPED = [
	`[${ASIDE}]`,
	`[${OURS}]`,
	`[${DOCK}]`,
	".surface-dock",
	"[data-phone-bar]",
	"[data-note]",
	".sr-only",
	"script",
	"style",
	"template",
	"textarea",
	"title",
	"desc",
	"defs",
].join(", ");

/** What is seen as one picture, however it is drawn inside, as is whatever holds a shadow root. */
const PICTURES = "img, svg, video, canvas, iframe, audio, object, embed";

/** What of the page may change with no part of the ask changing. */
const BESIDE = `[${ASIDE}], [${OURS}], [${DOCK}], .surface-dock, [data-phone-bar], [data-note]`;

/** What the inbox puts over a drawing for a while: a selected part's tools, and where the others are. */
const OVER_IT = `${BESIDE}, [role="toolbar"], [data-peer-ring], [data-peer-cursor]`;

/**
 * Whether a drawing on its stage has a word that can't be read, however it is moved: something of the
 * drawing lies on it. What the inbox puts over it goes again, so that isn't asked.
 */
export const hasCovered = (drawing: Element): boolean => coveredIn(drawing, OVER_IT).size > 0;

/** How often what hasn't been seen is measured, between the scrolls that measure it too. */
const EVERY = 100;

/** How long after the page is where a press took it what it went to is on screen. */
const ARRIVED = 300;

/** How long a stage has to say that it stands where a press took it, before that counts as not shown. */
const LATEST = 3000;

/**
 * How long a press waits after what it is on has changed: a second tap that was already on its way was
 * meant for what stood there before.
 */
export const MOMENT = 500;

/** The keys that scroll a page. Space isn't one here, as after a press it presses the same button again. */
const SCROLL_KEYS: ReadonlySet<string> = new Set([
	"ArrowDown",
	"ArrowLeft",
	"ArrowRight",
	"ArrowUp",
	"End",
	"Home",
	"PageDown",
	"PageUp",
]);

/** How long after a key is pressed the click it makes comes, Space's as it is let go. */
const KEY_CLICK = 1000;

/** How many slices of what is wider than its box show in it at once, each seen by itself. */
const SLICES = 4;

/** What a measure may be off by, in pixels, before something counts as past an edge. */
const OFF = 2;

/** The rectangle of the screen something shows in. */
interface Box {
	readonly top: number;
	readonly right: number;
	readonly bottom: number;
	readonly left: number;
}

/**
 * A diagram's stage, as diagram mode gives it: its drawing scrolls and zooms on its own, under what
 * floats over it.
 */
export interface Stage {
	/** Where the drawing shows, clear of what floats over it: `null` before the stage is laid out. */
	readonly room: () => Box | null;
	/**
	 * Fits all of the drawing in its room, as Fit does, where it can be read at that size: else its start,
	 * at the least size that can (`READABLE`). `there` is told once it is drawn that way, and where it was
	 * already, too.
	 */
	readonly fit: (there: () => void) => void;
	/** Calls a Fit off that hasn't come to the drawing yet, and says whether there was one. */
	readonly stay: () => boolean;
	/**
	 * Moves the drawing by so many pixels of the screen, right and down, where it moves by itself, as a
	 * canvas does, and says whether it does: `there` is told once it is drawn there. What scrolls it
	 * otherwise is found where the part lies (`Under`).
	 */
	readonly move: (right: number, down: number, there: () => void) => boolean;
	/**
	 * Back to the ask, where the diagram is one part of it: the yes given here is to all of the ask,
	 * which has been seen there or not.
	 */
	readonly back?: (() => void) | undefined;
}

/** What has been seen of an ask at one of its turns: kept for the page, as its place is (`PageMemory`). */
export interface Sighted {
	readonly turn: string;
	readonly parts: Map<string, Looked>;
	/** The parts each fold held when it was last open. */
	readonly folds: Map<string, ReadonlyArray<string>>;
	/** The view each thing drawn in several was seen in full in, by what is in view (`VIEWS`). */
	readonly views: Map<string, string>;
	/** The folds the person shut themselves, by their place: what those hold isn't waited for. */
	readonly shut: Set<string>;
	/** Whether something of it that can't be shown as it should be has been reported. */
	reported: boolean;
	/** Whether all of the ask had been seen when it was last drawn, off a diagram's stage. */
	whole: boolean;
	/** Whether a press on a diagram's stage came back to the ask for what hadn't been seen of it. */
	goOn: boolean;
}

export const nothingSeen = (turn: string): Sighted => ({
	turn,
	parts: new Map(),
	folds: new Map(),
	views: new Map(),
	shut: new Set(),
	reported: false,
	whole: false,
	goOn: false,
});

/**
 * What a press for yes comes to: `yes`, all of the ask had been on screen before the press began;
 * `shown`, the page went to the first of it that hadn't; `loading`, that is still to come; `held`, the
 * press is one that has already taken the page somewhere, its key still down.
 */
export type Asked = "yes" | "shown" | "loading" | "held";

/** What a part of an ask is, as the person and an error report are told of one that can't be shown. */
export type PartKind = "Table" | "Picture" | "Diagram" | "Text";

/** What a press for yes can't bring on screen: a part, or what lies on a word of a drawing, `Covered`. */
export type Unshown = PartKind | "Covered";

/**
 * What a yes still waits for: the first part that hasn't all been on screen, one that is still to come,
 * or, on the stage of a diagram that is one part of the ask, something else in the ask.
 */
export type Waits = Unshown | "Ask" | "loading";

/** What is left of a drawing after what a press went to. */
export interface ToCome {
	/**
	 * How many more presses it takes, at the size it is read at: `Infinity` where a part of it is larger
	 * than the room, as that is gone through by itself and nothing says in how many; `undefined` where the
	 * press went to something else of the ask, which isn't counted.
	 */
	readonly presses: number | undefined;
	/** Whether that stays so: not while the page is still on its way, nor before the dock's line stands. */
	readonly isFinal: boolean;
}

export const NOTHING_TO_COME: ToCome = { presses: 0, isFinal: true };

/** What has been on screen of the ask that is open: the one place every yes asks (`useSend`). */
export interface Sight {
	/** `unshown` is told where the press then can't bring on screen what hadn't been seen. */
	readonly ask: (unshown: (kind: Unshown) => void) => Asked;
	/** Goes on to the first part that hasn't been seen, as a yes that waits does, and never says yes. */
	readonly next: (unshown: (kind: Unshown) => void) => Exclude<Asked, "yes">;
	/**
	 * Whether this press goes back to the yes: not one that was on its way as there was nothing more to go
	 * on to (`MOMENT`). It says no yes there however long it is held, nor does one right after it.
	 */
	readonly back: () => boolean;
	/** What a yes waits for now: `null` where it would go. */
	readonly waits: () => Waits | null;
	/**
	 * Whether some of what a yes waits for is out of sight, so that no moment longer on screen would be
	 * enough. Not before that is known: the browser says what is on screen a frame after it is drawn.
	 */
	readonly outOfSight: () => boolean;
	/** What is left of the drawing on its stage after what the last press went to. */
	readonly toCome: () => ToCome;
	/** Tells `tell` each time one of the three changes, until what it gives back is called. */
	readonly follow: (tell: () => void) => () => void;
	/** Says which diagram's stage is drawn in place of the ask, or that none is any more. */
	readonly onStage: (stage: Stage | null) => void;
	/** Reports that the inbox couldn't lay out a diagram it draws itself, whose source shows instead. */
	readonly undrawn: () => void;
	/** Says that the dock's line has come to stand over the ask, so what the last press went to shows. */
	readonly onSaid: () => void;
	/**
	 * Whether the person has moved the page since the last press took it somewhere, by whatever means, a
	 * screen reader's among them; `null` where no press has, or what it went to is gone.
	 */
	readonly isMoved: () => boolean | null;
	/**
	 * Forgets where the last press for yes went, as another reply goes out or is refused: what the dock
	 * says of that has nothing to do with it, and neither has where the page goes.
	 */
	readonly forget: () => void;
	/**
	 * Says that the page has gone over to another layout, as where the dock comes to rest after the ask:
	 * what has the focus is brought back into view, once, where that has taken it out of sight, and none
	 * of it is taken for the person's scroll. What they scrolled away from themselves stays where it is.
	 */
	readonly onLaidOut: () => void;
}

/** Whether a yes that nothing was followed for has been reported. */
let doubted = false;

/**
 * Where nothing says what has been on screen, no yes goes: as if the ask were still to come, and
 * reported, once for the page, as the inbox draws no way to say yes there.
 */
const NOT_FOLLOWED: Sight = {
	ask: () => {
		if (!doubted) {
			doubted = true;
			const error = new Error("A yes to an ask that isn't followed, so it doesn't go.");
			error.name = "AskNotFollowed";
			reportError(error);
		}

		return "loading";
	},
	next: () => "loading",
	back: () => false,
	waits: () => "loading",
	outOfSight: () => false,
	toCome: () => NOTHING_TO_COME,
	follow: () => () => {},
	onStage: () => {},
	undrawn: () => {},
	onSaid: () => {},
	isMoved: () => null,
	forget: () => {},
	onLaidOut: () => {},
};

/** Told to the window once a page has been laid out another way (`Sight.onLaidOut`). */
export const LAID_OUT = "loopback:laid-out";

/** The sight of the ask around. */
export const SightContext = createContext<Sight>(NOT_FOLLOWED);

/** A part of the ask as it is drawn: a paragraph, a line of code, a picture. */
interface Piece {
	readonly key: string;
	readonly element: Element;
	readonly picture: boolean;
	/** Whether it holds words of its own as well, as a line with an icon in it does. */
	readonly worded: boolean;
	/** Whether it stands for something that is still to come (`LOADING`). */
	readonly loading: boolean;
	/** What cuts it off at its edges, and may scroll to the rest, the innermost last. */
	readonly clips: ReadonlyArray<HTMLElement>;
	/** Whether it is on a diagram's stage, which moves on its own. */
	readonly drawn: boolean;
	readonly under: Under;
	readonly views: string | null;
}

/** A fold that is shut on something that hasn't been seen, or a view that leaves something out. */
interface Shut {
	readonly key: string;
	readonly views: string | null;
	readonly folds: HTMLElement;
	readonly clips: ReadonlyArray<HTMLElement>;
	/** Whether what it holds is somewhere else than under its button, so a press goes on to it. */
	readonly away: boolean;
}

type Part = Piece | Shut;

const isShut = (part: Part): part is Shut => "folds" in part;

/** Whether a part of a drawing on its stage is drawn too small to be read. */
const isTooSmall = ({ element, drawn }: Piece): boolean => drawn && !canRead(element);

const kindOf = ({ element, drawn, picture, worded }: Piece): PartKind => {
	if (drawn || element.matches("[data-drawn]") || element.querySelector("[data-drawn]") !== null) {
		return "Diagram";
	}

	return element.closest("table") === null ? (picture && !worded ? "Picture" : "Text") : "Table";
};

/**
 * Reports what of an ask can't be shown as it should be, as the page's other errors are: a fault of
 * the inbox's own, by its name alone, which says what the part is and nothing of what is in it. Once
 * for a turn, whatever else can't be shown in it.
 */
const reportOnce = (sighted: Sighted, name: string, says: string) => {
	if (sighted.reported) {
		return;
	}

	sighted.reported = true;
	const error = new Error(says);
	error.name = name;
	reportError(error);
};

/** A run of a part's width, in pixels from its left: all of it, or a slice where its box is narrower. */
interface Field extends Strip {
	readonly key: string;
}

/** The edges of what scrolls it that something stays at while the rest goes by under it. */
interface Edges {
	readonly top: boolean;
	readonly right: boolean;
	readonly bottom: boolean;
	readonly left: boolean;
}

const NO_EDGE: Edges = { top: false, right: false, bottom: false, left: false };

/** Something pinned (`position: sticky`), which covers what goes by under it. */
interface Pinned extends Edges {
	readonly element: HTMLElement;
}

/** What is pinned in a box around a part, how much of that comes before the part, and the box around. */
interface Beside {
	readonly pinned: ReadonlyArray<Pinned>;
	readonly before: number;
	readonly around: Beside | null;
}

/** What a part goes by under, and whether it is pinned itself. */
interface Under {
	/** The boxes of a diagram's stage that it lies in and a person can scroll, the innermost last. */
	readonly scrollers: ReadonlyArray<HTMLElement>;
	/** What the stage itself lies in, the innermost last: on a short window, a page that scrolls. */
	readonly page: ReadonlyArray<HTMLElement>;
	/** What is pinned in each box that holds it: nothing pinned ever leaves the box it is in. */
	readonly beside: Beside | null;
	/** Where it is pinned itself, in what scrolls it: there it goes by under nothing. */
	readonly stays: Edges;
}

/** Where all of a part is on the screen, past the edges of what cuts it off included. */
type Extent = Pick<DOMRect, "top" | "left" | "width" | "height">;

/**
 * All of a part: where its words run on past its own edge, as a line that doesn't wrap does, they are
 * measured to their end; and down as well where it cuts them off itself, as a title of three lines may.
 */
const extentOf = ({ element, clips, drawn }: Piece): Extent => {
	const { top, left, width, height } = element.getBoundingClientRect();

	// A drawing on its stage is measured as it is zoomed, which these widths don't say. What is laid out
	// in a line has no `clientWidth`, unlike what is squeezed to no width, whose words still show.
	if (drawn || (element.clientWidth === 0 && width > 0)) {
		return { top, left, width, height };
	}

	const cuts = clips.at(-1) === element;
	const wider = element.scrollWidth - element.clientWidth > OFF;
	const higher = cuts && element.scrollHeight - element.clientHeight > 1;

	return {
		top: higher ? top - element.scrollTop : top,
		left: wider ? left - element.scrollLeft : left,
		width: wider ? element.scrollWidth : width,
		height: higher ? element.scrollHeight : height,
	};
};

/** The first of an ask that hasn't been seen. */
type Next =
	| { readonly shut: Shut }
	| { readonly shut: null; readonly part: Piece; readonly field: Field; readonly unseen: Strip };

/** When all of a part had been seen, or else the first of it that hasn't, and whether some is out of sight. */
type Looks =
	| { readonly whole: number; readonly next: null }
	| { readonly whole: null; readonly next: Next; readonly beyond: boolean };

/** Before a press has said how to tell the person of what it can't bring on screen, no one is told. */
const untold = () => {};

/** Whether an element cuts off what runs past its edges, whether or not the person can scroll it. */
const cutsOff = (style: CSSStyleDeclaration): boolean =>
	/^(auto|scroll|hidden)$/.test(style.overflowY) || /^(auto|scroll|hidden)$/.test(style.overflowX);

/** Whether the person can scroll what an element cuts off, which a script can do to more than they can. */
const scrolls = (style: CSSStyleDeclaration): boolean =>
	/^(auto|scroll)$/.test(style.overflowY) || /^(auto|scroll)$/.test(style.overflowX);

/** Whether an edge, as a style says it, is one that something pinned stays at. */
const isSet = (edge: string) => edge !== "" && edge !== "auto";

/** What an element is pinned to, by its style: `null` where it goes along with the rest. */
const pinnedBy = (element: HTMLElement, style: CSSStyleDeclaration): Pinned | null => {
	if (style.position !== "sticky") {
		return null;
	}

	return {
		element,
		top: isSet(style.top),
		right: isSet(style.right),
		bottom: isSet(style.bottom),
		left: isSet(style.left),
	};
};

const isHtml = (element: Element | null): element is HTMLElement =>
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	element instanceof HTMLElement;

/** What cuts `element` off at its edges, the innermost last. */
export const scrollersOver = (element: Element): ReadonlyArray<HTMLElement> => {
	const over: Array<HTMLElement> = [];

	for (let around = element.parentElement; around !== null; around = around.parentElement) {
		if (around !== document.documentElement && cutsOff(getComputedStyle(around))) {
			over.unshift(around);
		}
	}

	return over;
};

/**
 * What tells a picture from another: what it shows, and whether that has arrived, so one that loads
 * after its place was seen is new. One that never does is its empty place, which can be seen.
 */
const pictureWords = (picture: Element): string => {
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	if (picture instanceof HTMLImageElement) {
		return `${picture.currentSrc || picture.src} ${picture.complete && picture.naturalWidth > 0}`;
	}

	return `${picture.getAttribute("src") ?? ""} ${(picture.shadowRoot ?? picture).textContent ?? ""}`;
};

/** Whether a picture is still to come: one that failed isn't, and shows what stands in for it. */
const isLoading = (picture: Element): boolean =>
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	picture instanceof HTMLImageElement && !picture.complete;

/** The place of what a view leaves out, whichever view is drawn (`LEFT_OUT`). */
const LEFT_OUT_PLACE = "/left-out";

/** A block of the ask as it is read, before its place among others of the same words is known. */
interface Block {
	readonly element: Element;
	readonly scope: string;
	readonly clips: ReadonlyArray<HTMLElement>;
	readonly drawn: boolean;
	readonly under: Under;
	readonly views: string | null;
	words: string;
	picture: boolean;
	worded: boolean;
	loading: boolean;
}

/** Where the ask is being read: in which fold and view, under which scrollers, in which block. */
interface Around {
	readonly scope: string;
	readonly clips: ReadonlyArray<HTMLElement>;
	readonly views: string | null;
	readonly drawn: boolean;
	readonly under: Under;
	readonly block: Element;
	/** Whether only what another view left out is still wanted here (`LEFT_OUT`). */
	readonly rest: boolean;
}

/** The parts of an ask, and each of its folds' buttons with the fold's place. */
interface Drawn {
	readonly parts: ReadonlyArray<Part>;
	readonly folds: ReadonlyMap<Element, string>;
	/** What was pinned in it as it was read. */
	readonly pins: ReadonlySet<Element>;
}

/**
 * The parts of the ask `box` draws, in the order they are read: each innermost block that holds words
 * or a picture of its own, whatever it is drawn as, so a kind of content no one told this about counts
 * as well. A part is known by its words, by which of those with the same words in its fold it is, and
 * by that fold: what opens, loads or is written beside it leaves it the part it was. A fold is known by
 * its place too: which of those with its name it is.
 */
const partsIn = (box: Element, sighted: Sighted): Drawn => {
	const blocks = new Map<Element, Block>();
	const order: Array<Block | Shut> = [];
	const inFold = new Map<string, Array<Block>>();
	const scopes = new Map<string, number>();
	const folding = new Map<Element, string>();
	const pins = new Set<Element>();
	const last: Array<Shut> = [];

	const isSeen = (scope: string): boolean => {
		const held = sighted.folds.get(scope);

		return (
			held !== undefined && held.every((key) => (sighted.parts.get(key)?.whole ?? null) !== null)
		);
	};

	const add = (
		element: Element,
		words: string,
		around: Around,
		{ picture = false, loading = false } = {},
	) => {
		if (around.rest) {
			return;
		}

		let block = blocks.get(element);

		if (block === undefined) {
			const { scope, clips, drawn, under, views } = around;
			block = {
				element,
				scope,
				clips,
				drawn,
				under,
				views,
				words: "",
				picture,
				worded: false,
				loading,
			};

			blocks.set(element, block);
			order.push(block);
			inFold.get(scope)?.push(block);
		}

		block.words += words;
		block.picture ||= picture;
		block.worded ||= !picture && !loading;
		block.loading ||= loading;
	};

	const into = (element: Element, outer: Around) => {
		const { under } = outer;
		// All of it, once this has been read: a part keeps the list, and where it stands in it.
		const pinned: Array<Pinned> = [];
		const beside = () => ({ pinned, before: pinned.length, around: under.beside });
		let around: Around = { ...outer, under: { ...under, beside: beside() } };

		for (const node of element.childNodes) {
			if (node.nodeType === Node.TEXT_NODE) {
				const words = node.nodeValue ?? "";

				if (words.trim() !== "") {
					add(around.block, words, around);
				}
			}

			// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
			if (node instanceof Element) {
				const over = read(node, around);

				if (over !== null) {
					pinned.push(over);
					pins.add(over.element);
					around = { ...outer, under: { ...under, beside: beside() } };
				}
			}
		}
	};

	/** Reads an element, and gives it back where it stays over what goes by under it. */
	const read = (element: Element, around: Around): Pinned | null => {
		// The button to what this view leaves out: wanted once the rest has been seen, so it comes last.
		if (isHtml(element) && element.hasAttribute(HAS_THEM)) {
			if (!isSeen(LEFT_OUT_PLACE)) {
				last.push({
					key: LEFT_OUT_PLACE,
					views: null,
					folds: element,
					clips: around.clips,
					away: true,
				});
			}

			return null;
		}

		// A button is the inbox's own, but one that folds, which names what it folds.
		const ours =
			element.matches(SKIPPED) ||
			(!around.drawn && element.matches("button") && !element.hasAttribute(FOLDS));

		if (ours) {
			return null;
		}

		const style = getComputedStyle(element);

		if (style.display === "none") {
			return null;
		}

		const inline = style.display.startsWith("inline") || style.display === "contents";
		const block = inline ? around.block : element;

		if (element.hasAttribute(LOADING)) {
			add(element, "", around, { loading: true });

			return null;
		}

		const shows = element.getAttribute(SHOWS);

		if (shows !== null) {
			add(block, shows, around, { picture: true });

			return null;
		}

		if (
			element.shadowRoot !== null ||
			(element.matches(PICTURES) && !(around.drawn && element.matches("svg")))
		) {
			add(block, pictureWords(element), around, { picture: true, loading: isLoading(element) });

			return null;
		}

		const clips = isHtml(element) && cutsOff(style) ? [...around.clips, element] : around.clips;

		const viewed = element.getAttribute(VIEWS);
		// Seen in full in another view, only what that one left out is still wanted of this. In the view it
		// was seen in, whatever comes later is new, as anywhere.
		const [thing = "", view] = (viewed ?? "").split("/");
		const seenIn = sighted.views.get(thing);
		const elsewhere = viewed !== null && seenIn !== undefined && seenIn !== view;
		const views = elsewhere ? null : (viewed ?? around.views);
		const drawn = around.drawn || element.hasAttribute(STAGED);
		const rest = around.rest || elsewhere;
		const over = isHtml(element) ? pinnedBy(element, style) : null;
		const { scrollers, page, beside, stays } = around.under;
		const moves = scrolls(style);

		const under: Under = {
			scrollers: around.drawn && isHtml(element) && moves ? [...scrollers, element] : scrollers,
			page: drawn && !around.drawn ? around.clips : page,
			beside,
			// What a box scrolls goes by under what is pinned in it, wherever the box itself is pinned.
			stays: moves
				? NO_EDGE
				: over === null
					? stays
					: {
							top: stays.top || over.top,
							right: stays.right || over.right,
							bottom: stays.bottom || over.bottom,
							left: stays.left || over.left,
						},
		};

		const inner: Around = { ...around, block, clips, views, drawn, under, rest };

		if (element.hasAttribute(LEFT_OUT)) {
			inFold.set(LEFT_OUT_PLACE, inFold.get(LEFT_OUT_PLACE) ?? []);

			into(element, { ...inner, scope: LEFT_OUT_PLACE, rest: false });

			return over;
		}

		const fold = element.getAttribute(FOLD);

		if (fold === null) {
			into(element, inner);

			return over;
		}

		const name = `${around.scope}/${fold}`;
		const nth = scopes.get(name) ?? 0;
		scopes.set(name, nth + 1);
		const scope = `${name}#${nth}`;
		inFold.set(scope, []);
		into(element, { ...inner, scope });
		const folds = element.querySelector(`[${FOLDS}]`);

		if (!isHtml(folds)) {
			return over;
		}

		folding.set(folds, scope);

		if (folds.getAttribute("aria-expanded") !== "false") {
			return over;
		}

		inFold.delete(scope);

		if (!rest && !sighted.shut.has(scope) && !isSeen(scope)) {
			order.push({ key: scope, views, folds, clips, away: false });
		}

		return over;
	};

	into(box, {
		scope: "",
		clips: scrollersOver(box),
		views: null,
		drawn: false,
		under: { scrollers: [], page: [], beside: null, stays: NO_EDGE },
		block: box,
		rest: false,
	});

	const named = new Map<string, number>();
	const keys = new Map<Block, string>();

	const parts = [...order, ...last].map((part): Part => {
		if ("folds" in part) {
			return part;
		}

		const { element, clips, drawn, under, views, picture, worded, loading } = part;
		const words = `${part.scope} ${part.words.replaceAll(/\s+/g, " ").trim()}`;
		const nth = named.get(words) ?? 0;
		named.set(words, nth + 1);
		const key = `${nth} ${words}`;
		keys.set(part, key);

		return { key, element, clips, drawn, under, views, picture, worded, loading };
	});

	for (const [scope, held] of inFold) {
		sighted.folds.set(
			scope,
			held.flatMap((block) => keys.get(block) ?? []),
		);
	}

	return { parts, folds: folding, pins };
};

/** What of the window shows: less than it all with a phone's keyboard up, or pinched in. */
export const windowShown = (): Box => {
	const { visualViewport: shown } = window;

	return shown === null || shown === undefined
		? { top: 0, right: window.innerWidth, bottom: window.innerHeight, left: 0 }
		: {
				top: shown.offsetTop,
				right: shown.offsetLeft + shown.width,
				bottom: shown.offsetTop + shown.height,
				left: shown.offsetLeft,
			};
};

/** The least of an ask what stays on screen over it leaves to read, in pixels: a few lines of it. */
const LEAST_ROOM = 96;

/**
 * Whether what stays on screen over an ask, `stays` pixels high in all, leaves no room to read it in a
 * window `height` high: then it goes along with the page instead.
 */
export const leavesNoRoom = (height: number, stays: number): boolean =>
	height > 0 && height - stays < LEAST_ROOM;

/** What two boxes share. */
const within = (one: Box, other: Box): Box => ({
	top: Math.max(one.top, other.top),
	right: Math.min(one.right, other.right),
	bottom: Math.min(one.bottom, other.bottom),
	left: Math.max(one.left, other.left),
});

/**
 * What of `scroller`'s box shows `focused`, clear of a phone's bar, of a dock that stands over it, and of
 * the dock's line where that stands by itself: the one place that says how much of the page they cover. A
 * dock out of the way, or at rest at the end of the ask, covers nothing.
 */
export const freeOver = (scroller: HTMLElement, focused: Element): Box => {
	const room = within(windowShown(), scroller.getBoundingClientRect());
	const bar = scroller.querySelector("[data-phone-bar]");
	const dock = scroller.querySelector(`[${DOCK}]`);
	const docked = dock?.getBoundingClientRect();
	const line = scroller.querySelector(`[${SAID}]`);

	const foot =
		line === null || line.contains(focused)
			? room.bottom
			: Math.min(room.bottom, line.getBoundingClientRect().top);

	return {
		...room,
		top:
			bar === null || bar.contains(focused)
				? room.top
				: Math.max(room.top, bar.getBoundingClientRect().bottom),
		bottom:
			dock === null ||
			docked === undefined ||
			docked.height === 0 ||
			dock.contains(focused) ||
			getComputedStyle(dock).position !== "sticky"
				? foot
				: Math.min(foot, docked.top),
	};
};

/** How far a box from `top` to `bottom` is from standing in `room`: none where it's in it, or fills it. */
const outOf = (room: Box, top: number, bottom: number): number => {
	if (bottom - top > room.bottom - room.top) {
		return top >= room.bottom || bottom <= room.top ? top - room.top : 0;
	}

	return top < room.top ? top - room.top : Math.max(0, bottom - room.bottom);
};

/** Where the person is in what has the focus: at the caret in an editor, which may be taller than the window. */
export const caretIn = (focused: Element): Box => {
	const selection = focused.matches("[contenteditable=true]") ? window.getSelection() : null;
	const node = selection?.focusNode ?? null;

	if (selection === null || node === null || !focused.contains(node)) {
		return focused.getBoundingClientRect();
	}

	const range = document.createRange();
	range.setStart(node, selection.focusOffset);
	const caret = range.getBoundingClientRect();

	if (heightOf(caret) > 0) {
		return caret;
	}

	// On an empty line a caret has no box of its own.
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	return (node instanceof Element ? node : (node.parentElement ?? focused)).getBoundingClientRect();
};

/** What the person can scroll `element` in, the innermost first. */
export const scrolledBy = (element: Element): ReadonlyArray<HTMLElement> =>
	scrollersOver(element)
		.filter((each) => scrolls(getComputedStyle(each)))
		.toReversed();

/** Whether the person can see where they are in what has the focus. */
const isFocusShown = (focused: Element): boolean => {
	const { top, bottom } = caretIn(focused);

	return scrolledBy(focused).every((each) => outOf(freeOver(each, focused), top, bottom) === 0);
};

/** What scrolls the page around `focused`, and how large that is. */
const pageOver = (focused: Element) => {
	const page = scrolledBy(focused).at(-1);

	return { page, size: `${page?.offsetWidth} ${page?.clientHeight}` };
};

/** How long after one step a scroll by hand may go on by itself until its next, in milliseconds. */
const BY_HAND = 150;

/**
 * Follows whether what has the focus in `box` is in sight for the person. Only the focus and a scroll
 * change that, whoever scrolls: what a window of another size or another layout has taken out of sight
 * was in sight for them. So a scroll between the two, as the page's end moves, tells nothing, unless it
 * comes from their hand, under which a phone's own bars come and go.
 */
const followFocus = (box: RefObject<Element | null>) => {
	let shown: Element | null = null;
	let byHandAt = Number.NEGATIVE_INFINITY;
	/** The page as it was last laid out: what scrolls it, and how large that was. */
	let laid: ReturnType<typeof pageOver> | null = null;

	const focus = (): Element | null => {
		const focused = document.activeElement;

		return focused !== null && box.current?.contains(focused) === true ? focused : null;
	};

	const look = () => {
		const focused = focus();
		shown = focused !== null && isFocusShown(focused) ? focused : null;
	};

	/** The focus has gone to something: the page is as it stands. */
	const focusIn = () => {
		const focused = focus();
		laid = focused === null ? null : pageOver(focused);
		look();
	};

	const scrolled = () => {
		const now = performance.now();
		const focused = focus();

		if (now - byHandAt < BY_HAND) {
			byHandAt = now;
			look();
		} else if (focused !== null && laid !== null) {
			const { page, size } = pageOver(focused);

			if (page === laid.page && size === laid.size) {
				look();
			}
		}
	};

	const byHand = () => {
		byHandAt = performance.now();
	};

	const passive = { capture: true, passive: true };
	focusIn();
	document.addEventListener("focusin", focusIn);
	window.addEventListener("scroll", scrolled, passive);
	window.addEventListener("wheel", byHand, passive);
	window.addEventListener("touchmove", byHand, passive);

	return {
		/**
		 * What has the focus, where that was in sight before the page went over to another layout. Not what a
		 * mouse or a finger has pressed: whoever did may be reading elsewhere since, and the dock stays in
		 * sight as they scroll. A field counts however the focus came to it, as somebody writes there.
		 */
		kept: (): Element | null => {
			const focused = focus();

			return focused === shown && focused?.matches(":focus-visible") === true ? focused : null;
		},
		/** The page is laid out: what has come into sight by that is in sight. */
		laidOut: () => {
			const focused = focus();

			if (focused !== null) {
				laid = pageOver(focused);
				shown = isFocusShown(focused) ? focused : shown;
			}
		},
		stop: () => {
			document.removeEventListener("focusin", focusIn);
			window.removeEventListener("scroll", scrolled, true);
			window.removeEventListener("wheel", byHand, true);
			window.removeEventListener("touchmove", byHand, true);
		},
	};
};

/**
 * Brings `focused` into view, no further than it takes and at once; gives whether anything had to move.
 * All of the dock or of the panel around it comes along where there's room.
 */
const bringFocus = (focused: Element): boolean => {
	if (isFocusShown(focused)) {
		return false;
	}

	const whole = focused.closest(`[${DOCK}], [${TOGETHER}], .surface-dock`);
	let { top, bottom } = caretIn(focused);
	let moved = false;

	for (const scroller of scrolledBy(focused)) {
		const free = freeOver(scroller, focused);
		const all = whole !== null && scroller.contains(whole) ? whole.getBoundingClientRect() : null;
		const to = all !== null && heightOf(all) <= heightOf(free) ? all : { top, bottom };
		const by = outOf(free, to.top, to.bottom);
		const went = by - scrollBy([scroller], "scrollTop", by);
		moved ||= went !== 0;
		top -= went;
		bottom -= went;
	}

	return moved;
};

/** A line's height in `element`, for how much of it a press keeps above what it goes to. */
const lineIn = (element: Element): number => {
	const style = getComputedStyle(element);
	const line = Number.parseFloat(style.lineHeight);

	return Number.isFinite(line) ? line : 1.5 * (Number.parseFloat(style.fontSize) || 16);
};

/** The page, which scrolls once nothing in it can. */
const pageOf = () => document.documentElement;

/**
 * Scrolls `scrollers` by `by`, each as far as it goes before the next; gives how much of that was left
 * once none could go further.
 */
const scrollBy = (
	scrollers: ReadonlyArray<Element>,
	way: "scrollTop" | "scrollLeft",
	by: number,
): number => {
	let left = by;

	for (const scroller of scrollers) {
		if (Math.abs(left) < 1) {
			break;
		}

		const was = scroller[way];
		scroller[way] = was + left;
		left -= scroller[way] - was;
	}

	return left;
};

/**
 * A part's width as it is seen: all of it where its box is as wide, or in slices, each seen by itself
 * from its top to its bottom. So a corner of something wide isn't taken for seen where only what is
 * above it and what is beside it have been.
 */
const fieldsOf = (key: string, width: number, room: number): ReadonlyArray<Field> => {
	if (width <= room + OFF || room <= 0) {
		return [{ key, from: 0, to: width }];
	}

	const many = Math.ceil((width * SLICES) / room);

	return Array.from({ length: many }, (_, nth) => ({
		// A part's words hold no line break, so no part is ever known by a slice's name.
		key: `${key}\n${nth}/${many}`,
		from: (width * nth) / many,
		to: (width * (nth + 1)) / many,
	}));
};

const widthOf = ({ left, right }: Box): number => right - left;

const heightOf = ({ top, bottom }: Box): number => bottom - top;

/** Whether all of a part is in `room`. */
const isIn = ({ top, left, width, height }: Extent, room: Box): boolean =>
	top >= room.top && left >= room.left && top + height <= room.bottom && left + width <= room.right;

/**
 * What cuts a part off and stays where it is as the part is brought on screen, down or across. On a
 * stage, what cuts off inside the innermost box that has anywhere to go that way goes along with the
 * part, as a name's own edge does, or a table that scrolls the other way alone.
 */
const staysOver = (
	{ clips, drawn, under }: Piece,
	way: "down" | "across",
): ReadonlyArray<HTMLElement> => {
	const inner = under.scrollers.findLast((box) =>
		way === "down"
			? box.scrollHeight - box.clientHeight > 1
			: box.scrollWidth - box.clientWidth > 1,
	);

	if (!drawn) {
		return clips;
	}

	return inner === undefined ? under.page : clips.slice(0, clips.indexOf(inner) + 1);
};

/** A press: when it began, and whether the page has gone anywhere for it. */
interface Press {
	readonly at: number;
	moved: boolean;
}

/**
 * Follows the person's presses, for when the one that asks began: at the pointer's or the key's going
 * down, however long it is held, and however late a busy page hears of it: what came on screen in between
 * wasn't there to be read. A click that neither made, as assistive technology's may be, begins as it
 * comes. Each is used up by its click, so none is taken for a later one.
 */
const followPresses = () => {
	let press: Press | null = null;
	let down: Press | null = null;
	let key: { readonly press: Press; last: number } | null = null;

	const pointer = (event: PointerEvent) => {
		down = { at: timeOf(event), moved: false };
	};

	const cancelled = () => {
		down = null;
	};

	const keyed = (event: KeyboardEvent) => {
		const at = timeOf(event);

		if (event.repeat && key !== null) {
			key.last = at;
		} else {
			key = { press: { at, moved: false }, last: at };
		}

		press = key.press;
	};

	const clicked = (event: MouseEvent) => {
		const at = timeOf(event);
		const byKey = key !== null && at - key.last < KEY_CLICK ? key.press : null;
		press = down ?? byKey ?? { at, moved: false };
		down = null;
	};

	window.addEventListener("pointerdown", pointer, true);
	window.addEventListener("pointercancel", cancelled, true);
	window.addEventListener("keydown", keyed, true);
	window.addEventListener("click", clicked, true);

	return {
		now: (): Press => press ?? { at: performance.now(), moved: false },
		stop: () => {
			window.removeEventListener("pointerdown", pointer, true);
			window.removeEventListener("pointercancel", cancelled, true);
			window.removeEventListener("keydown", keyed, true);
			window.removeEventListener("click", clicked, true);
		},
	};
};

/** Where the top left corner of something stands in the window. */
interface Spot {
	readonly top: number;
	readonly left: number;
}

/** Where a press has taken the page. */
interface Went {
	/** Goes there, or there again, and tells `there` once the page is: a stage draws itself there first. */
	readonly go: (there: () => void) => void;
	/** Where what it went to stands now, or `null` once that is gone from the page. */
	readonly now: () => Spot | null;
	/** Where it stood as the page got there, or `null` while the page is on its way. */
	stood: Spot | null;
	/** Whether a stage is on its way there: until it says that it is there, whatever moves is its own. */
	underWay: boolean;
	/** Whether to go there once more then, as the dock's line has come to stand over the ask. */
	anew: boolean;
	/** Whether the stage never got there in its time (`LATEST`): nothing moves by itself then. */
	over: boolean;
	/** Whether the person has moved the page since. */
	moved: boolean;
}

interface Watch extends Omit<Sight, "follow"> {
	/** Whether the page stands where the person's last press took it: they've done nothing since. */
	readonly isAtPress: () => boolean;
	readonly stop: () => void;
}

/**
 * Follows what has been on screen of the ask drawn in `box`, for as long as it is open. What shows is
 * what stands between the top of what scrolls it (a phone's bar) and the top edge of its dock, as both
 * are now, in a window that is visible, whether or not it is the active one; under a sheet or a dialog,
 * nothing does. `leaves` is told as a press takes the page somewhere, for whatever holds it still, and
 * `tell` as what a yes waits for (`Sight.waits`) changes.
 *
 * A press for yes that comes too soon goes to the first part that hasn't been seen, with up to two
 * lines above it kept in sight; or stays, where that part is on screen but hasn't been for long enough.
 * What one can't bring on screen, however the page scrolls, still hasn't been seen: the yes stays shut,
 * the person is told why, and it is reported, as nothing the inbox draws should ever be such a part.
 */
export const watchSight = (
	box: Element,
	sighted: Sighted,
	leaves: () => void,
	tell: () => void = () => {},
): Watch => {
	const presses = followPresses();
	let drawn: Drawn = { parts: [], folds: new Map(), pins: new Set() };
	let next: Next | null = null;
	let stale = true;
	let stage: Stage | null = null;
	let fitted = false;
	let toCome = NOTHING_TO_COME;
	/** The part of a drawing the last press went to, by its key: it is what comes next until it is seen. */
	let aim: string | null = null;
	let timer: ReturnType<typeof setInterval> | undefined;
	let arriving: ReturnType<typeof setTimeout> | undefined;
	/** Runs until a stage on its way has had its time. */
	let ending: ReturnType<typeof setTimeout> | undefined;
	let went: Went | null = null;
	// When all of it had been seen: `null` while some hasn't.
	let whole: number | null = null;
	let waits: Waits | null = null;
	let outOfSight = false;
	// When there last was something else to wait for, or nothing more that a press could show.
	let turned = Number.NEGATIVE_INFINITY;
	// Until when no press says yes, as one has just gone back to it.
	let shutUntil = Number.NEGATIVE_INFINITY;
	// Tells the person of what the last press couldn't bring on screen.
	let unshown: (kind: Unshown) => void = untold;
	// What stood on screen at the last look, by its key.
	let stood = new Set<string>();
	// What of the drawing on the stage is covered, at this look: all of it is gone through at once.
	const coveredNow = new Map<string | null, ReadonlySet<Element>>();
	// The fields on screen that stood long enough to have been seen, but for something of their own drawing on
	// them, and when that was last looked at.
	const lainOn = new Map<string, number>();
	// What the browser is asked to tell of, and what of it is on screen as it last told.
	const asked = new Set<Element>();
	const onScreen = new Set<Element>();
	// What it has told of at all, on screen or not.
	const toldOf = new WeakSet<Element>();
	// What scrolls each part whose words run on past its own edge: they may be on screen where it isn't.
	const runsOn = new WeakMap<Element, Element>();

	const tells = new IntersectionObserver((entries) => {
		for (const { target, isIntersecting } of entries) {
			toldOf.add(target);

			if (isIntersecting && asked.has(target)) {
				onScreen.add(target);
			} else {
				onScreen.delete(target);
			}
		}
	});

	/** Asks the browser to tell of what is new among `elements`, and no more of what is gone. */
	const askOf = (elements: ReadonlySet<Element>) => {
		for (const element of asked) {
			if (!elements.has(element)) {
				tells.unobserve(element);
				asked.delete(element);
				onScreen.delete(element);
				toldOf.delete(element);
			}
		}

		for (const element of elements) {
			if (!asked.has(element)) {
				asked.add(element);
				tells.observe(element);
			}
		}
	};

	const refresh = () => {
		if (stale) {
			drawn = partsIn(box, sighted);
			const elements = new Set<Element>();

			for (const part of drawn.parts) {
				if (!isShut(part) && !part.drawn) {
					elements.add(part.element);
					const scroller = runsOn.get(part.element);

					if (scroller !== undefined) {
						elements.add(scroller);
					}
				}
			}

			askOf(elements);
			stale = false;
		}
	};

	/**
	 * Whether the browser says that a part is on screen, late rather than early: only then is it measured,
	 * and only then can it be seen. A diagram's stage knows its own room.
	 */
	const isTold = ({ element, drawn: onStage }: Piece): boolean => {
		const scroller = runsOn.get(element);

		return onStage || onScreen.has(element) || (scroller !== undefined && onScreen.has(scroller));
	};

	/** Whether the browser has said that a part isn't on screen: more than that it hasn't said it is. */
	const isToldOff = (part: Piece): boolean => {
		const scroller = runsOn.get(part.element);

		return (
			!isTold(part) && toldOf.has(part.element) && (scroller === undefined || toldOf.has(scroller))
		);
	};

	/** Keeps what a look at a part, or at a slice of one, has come to. */
	const keep = (key: string, looked: Looked) => {
		sighted.parts.set(key, looked);

		if (looked.standing.length > 0) {
			stood.add(key);
		}
	};

	/**
	 * What stood and hasn't been looked at since no longer stands: it left the screen, or the page. So
	 * what comes back stands from when it does.
	 */
	const letGo = (keys: ReadonlySet<string>) => {
		for (const key of keys) {
			const looked = stood.has(key) ? undefined : sighted.parts.get(key);

			if (looked !== undefined && looked.standing.length > 0) {
				sighted.parts.set(key, { ...looked, standing: [] });
			}
		}
	};

	/** The top of the dock's line where it stands by itself: the foot of the window where it doesn't. */
	const footOf = (shownNow: Box): number =>
		Math.min(
			shownNow.bottom,
			box.querySelector(`[${SAID}]`)?.getBoundingClientRect().top ?? shownNow.bottom,
		);

	/** Where a stage's drawing shows, clear of what floats over it. */
	const stageRoom = (): Box | null => stage?.room() ?? null;

	const shows = () => {
		const shownNow = windowShown();
		const foot = footOf(shownNow);
		const bar = box.querySelector("[data-phone-bar]")?.getBoundingClientRect();
		const docked = box.querySelector(`[${DOCK}]`) ?? box.querySelector(".surface-dock");
		const dock = docked?.getBoundingClientRect();
		const under = bar === undefined || bar.height === 0 ? 0 : bar.bottom;
		const over = dock === undefined || dock.height === 0 ? shownNow.bottom : dock.top;
		const known = new Map<ReadonlyArray<HTMLElement>, Box>();

		return (clips: ReadonlyArray<HTMLElement>): Box => {
			let shown = known.get(clips);

			if (shown === undefined) {
				shown = {
					...shownNow,
					top: Math.max(shownNow.top, under),
					bottom: Math.min(foot, over),
				};

				for (const clip of clips) {
					shown = within(shown, clip.getBoundingClientRect());
				}

				known.set(clips, shown);
			}

			return shown;
		};
	};

	const NOWHERE: Box = { top: 0, right: 0, bottom: 0, left: 0 };

	/**
	 * Where a part is free to be seen: between what cuts it off, whether or not that scrolls, in its
	 * stage's room, and clear of what is pinned over it. At its top or its left, that hides what comes
	 * after it, and at its bottom or its right, what comes before; never what it holds, nor what is
	 * pinned at the same edge itself.
	 */
	const freeFor = (part: Piece, shownIn: ReturnType<typeof shows>, room: Box | null): Box => {
		const shown = shownIn(part.clips);
		const free = part.drawn ? within(shown, room ?? NOWHERE) : shown;
		const { beside, stays } = part.under;
		const { top, left, width, height } = extentOf(part);
		let edges = free;

		for (let box = beside; box !== null; box = box.around) {
			for (const [at, each] of box.pinned.entries()) {
				if (each.element.contains(part.element)) {
					continue;
				}

				const over = each.element.getBoundingClientRect();
				// Scrolling moves neither past the other the other way: what is above or below something
				// pinned at the left never goes by under it.
				const across = over.left < left + width && over.right > left;
				const down = over.top < top + height && over.bottom > top;
				const isBefore = at < box.before;

				edges = within(edges, {
					top: isBefore && each.top && !stays.top && across ? over.bottom : edges.top,
					right: !isBefore && each.right && !stays.right && down ? over.left : edges.right,
					bottom: !isBefore && each.bottom && !stays.bottom && across ? over.top : edges.bottom,
					left: isBefore && each.left && !stays.left && down ? over.right : edges.left,
				});
			}
		}

		return edges;
	};

	/** What shows down of a field of a part drawn at `rect`: nothing, unless all its width shows. */
	const visibleOf = (rect: Extent, field: Field, room: Box): Strip | null => {
		if (rect.left + field.from < room.left - OFF || rect.left + field.to > room.right + OFF) {
			return null;
		}

		const from = Math.max(rect.top, room.top) - rect.top;
		const to = Math.min(rect.top + rect.height, room.bottom) - rect.top;

		return to > from ? { from, to } : null;
	};

	/**
	 * Whether something is drawn over the ask, as a sheet, or a dialog and the page dimmed behind it. The
	 * column of comments is drawn over it from inside, in a window too narrow for both: the card behind it
	 * is out of reach then, and so nothing of it is seen.
	 */
	const covered = (): boolean => {
		const card = box.querySelector("article");

		if (card !== null && card.closest("[inert]") !== null) {
			return true;
		}

		const main = card?.getBoundingClientRect();

		if (main === undefined || main.height === 0) {
			return false;
		}

		const { top, bottom } = windowShown();
		const x = (main.left + main.right) / 2;
		const y = (Math.max(main.top, top) + Math.min(main.bottom, bottom)) / 2;
		const over = document.elementFromPoint(x, y);

		return over !== null && !box.contains(over) && !over.contains(box);
	};

	/**
	 * Whether a word of a part on a stage can't be read where it is drawn, as something lies on it: but
	 * for `beside`, whatever does.
	 */
	const isCovered = ({ element, drawn: onStage }: Piece, beside: string | null = null): boolean => {
		const drawing = onStage ? element.closest(`[${STAGED}]`) : null;

		if (drawing === null) {
			return false;
		}

		const covered = coveredNow.get(beside) ?? coveredIn(drawing, beside);
		coveredNow.set(beside, covered);

		return [...covered].some((holder) => element.contains(holder));
	};

	/** Measures one part, field by field. */
	const lookAt = (
		part: Piece,
		room: Box,
		// How wide the room is that it is gone through in: the same wherever it is scrolled to.
		wide: number,
		hidden: boolean,
		now: number,
	): Looks => {
		const rect = extentOf(part);
		const { width, height } = rect;
		const { element, picture, clips } = part;

		if (
			!part.drawn &&
			!runsOn.has(element) &&
			width - element.getBoundingClientRect().width > OFF
		) {
			const scroller = clips.at(-1) ?? pageOf();
			runsOn.set(element, scroller);
			askOf(new Set([...asked, scroller]));
		}

		const known = sighted.parts.get(part.key);
		const kept = look(known, { width, height, picture, visible: null }, now);

		if (kept.whole !== null) {
			keep(part.key, kept);

			return { whole: kept.whole, next: null };
		}

		const fields = fieldsOf(part.key, width, wide);
		let first: Next | null = null;
		let beyond = false;
		let last = 0;

		for (const field of fields) {
			// What is still to come, or is drawn with no size, isn't seen by where it would be.
			const nothing = hidden || part.loading || width <= 1 || height <= 1;

			const lookedWith = (visible: Strip | null): Looked =>
				look(
					sighted.parts.get(field.key),
					{ width: field.to - field.from, height, picture, visible },
					now,
				);

			const inRoom = nothing ? null : visibleOf(rect, field, room);
			// Letters too small to read are on screen, but not seen, however long they stand there.
			const visible = inRoom !== null && isTooSmall(part) ? null : inRoom;
			const shown = lookedWith(visible);
			// All of the drawing is gone through for this, so only for what would count as seen otherwise:
			// what is covered stands anew from then, and is asked for again once it has for long enough.
			const isLainOn = shown.whole !== null && isCovered(part);
			const looked = isLainOn ? lookedWith(null) : shown;

			// One that was covered is called so for as long as it's on screen with something on it. That's looked
			// at anew no more often than for the rest, as what is only partly on screen never counts as seen.
			const lainOnAt = visible === null || shown.whole !== null ? undefined : lainOn.get(field.key);
			const isDue = isLainOn || (lainOnAt !== undefined && now - lainOnAt >= LONG_ENOUGH);

			if (isDue && isCovered(part, OVER_IT)) {
				lainOn.set(field.key, now);
			} else if (isDue || lainOnAt === undefined) {
				lainOn.delete(field.key);
			}

			keep(field.key, looked);

			if (looked.whole === null) {
				first ??= { shut: null, part, field, unseen: unseenOf(looked) ?? { from: 0, to: height } };
				// What is on screen but covered, or too small to read, isn't out of sight.
				beyond ||= !nothing && isBeyond(looked, inRoom);
			} else {
				last = Math.max(last, looked.whole);
			}
		}

		if (first !== null) {
			return { whole: null, next: first, beyond };
		}

		// Seen in slices, it has been seen, however wide its box is later.
		sighted.parts.set(part.key, { width, height, seen: [], standing: [], whole: last });

		return { whole: last, next: null };
	};

	/** What a yes given now would wait for. */
	const waitsNow = (): Waits | null => {
		if (stage?.back !== undefined) {
			return sighted.whole ? null : "Ask";
		}

		if (whole !== null) {
			return null;
		}

		if (next === null) {
			return "loading";
		}

		// A fold is shut on lines, whatever they are.
		if (next.shut !== null) {
			return "Text";
		}

		if (next.part.loading) {
			return "loading";
		}

		return lainOn.has(next.field.key) ? "Covered" : kindOf(next.part);
	};

	const measure = () => {
		const now = performance.now();
		refresh();
		coveredNow.clear();
		const shownIn = shows();
		const room = stageRoom();
		const hidden = document.visibilityState === "hidden" || covered();

		const over = [...box.querySelectorAll(`[${LAID_OVER}]`)].map((lid) =>
			lid.getBoundingClientRect(),
		);

		/** Whether some of a part lies under what is drawn over the ask from inside it. */
		const isUnder = (part: Piece): boolean => {
			if (over.length === 0) {
				return false;
			}

			const { left, top, width, height } = extentOf(part);

			return over.some(
				(lid) =>
					lid.left < left + width && lid.right > left && lid.top < top + height && lid.bottom > top,
			);
		};

		const views = new Map<string, boolean>();
		const before = stood;
		stood = new Set();
		let last = 0;
		let beyond = false;
		next = null;
		let aimedAt: Next | null = null;

		for (const part of drawn.parts) {
			if (isShut(part)) {
				next ??= { shut: part };
				beyond = true;

				if (part.views !== null) {
					views.set(part.views, false);
				}

				continue;
			}

			// What was all seen stays so, but a picture, which may have loaded since.
			const known = part.picture ? null : (sighted.parts.get(part.key)?.whole ?? null);
			const told = isTold(part);
			const isSeen = (sighted.parts.get(part.key)?.whole ?? null) !== null;
			beyond ||= !isSeen && !part.loading && isToldOff(part);

			// Of what isn't on screen, only the first is measured, for a press to go to, and what one went to.
			if (known === null && !told && !part.picture && next !== null && part.key !== aim) {
				if (part.views !== null) {
					views.set(part.views, false);
				}

				continue;
			}

			const looked =
				known === null
					? lookAt(
							part,
							freeFor(part, shownIn, room),
							widthOf(freeFor(part, () => shownIn(staysOver(part, "across")), room)),
							hidden || !told || isUnder(part),
							now,
						)
					: { whole: known, next: null };

			last = Math.max(last, looked.whole ?? 0);
			next ??= looked.next;
			beyond ||= looked.whole === null && looked.beyond;

			if (part.key === aim) {
				aimedAt = looked.next;
			}

			if (part.views !== null) {
				views.set(part.views, (views.get(part.views) ?? true) && looked.whole !== null);
			}
		}

		next = aimedAt ?? next;
		letGo(before);

		for (const [name, seen] of views) {
			const [thing = "", view = ""] = name.split("/");

			if (seen) {
				sighted.views.set(thing, view);
			} else if (sighted.views.get(thing) === view) {
				// Something has come into it since.
				sighted.views.delete(thing);
			}
		}

		// Nothing drawn yet is nothing seen. A stage says so itself (`LOADING`): one that is drawn may
		// have nothing on it.
		whole = next === null && drawn.parts.length > 0 ? last : null;

		if (stage?.back === undefined) {
			sighted.whole = whole !== null;
		}

		const waited = waits;
		waits = waitsNow();
		const wasOut = outOfSight;
		// On the stage of a diagram opened from an ask, what is left of the ask is behind it.
		outOfSight = waits !== null && !hidden && (waits === "Ask" || beyond);

		if (waits !== waited) {
			turned = now;
		}

		if (waits !== waited || outOfSight !== wasOut) {
			tell();
		}
	};

	/**
	 * Scrolls to `y` on the screen, with `above` kept in sight over it, clear of what is pinned there:
	 * `hidden` says how much that hides, once it is there.
	 */
	const goTo = (
		over: ReadonlyArray<HTMLElement>,
		y: number,
		above: number,
		hidden: () => number = () => 0,
	) => {
		// A box that scrolls sideways alone counts as one that scrolls down too, by CSS's rule, but has
		// nowhere to go.
		const clips = over.filter((clip) => clip.scrollHeight - clip.clientHeight > 1);
		const outward = [...clips].toReversed().concat(pageOf());
		const stood = outward.map((scroller) => scroller.scrollTop);
		const short = scrollBy(outward, "scrollTop", y - shows()(clips).top);
		// What there is room for is known once it is there, as a dock at the end of the ask has scrolled
		// away. At the ask's end, which stops short of `y`, that much is in sight over it already.
		const { top, bottom } = shows()(clips);
		const pinned = hidden();

		let back = Math.min(
			0,
			short - pinned - Math.min(above, Math.max(0, bottom - top - pinned) / 3),
		);

		// First out of what went on last: a box at its own end is where it shows `y`, and going back in it
		// would hide that again.
		for (const [at, scroller] of [...outward.entries()].toReversed()) {
			const went = scroller.scrollTop - (stood[at] ?? scroller.scrollTop);
			const undo = Math.max(back, Math.min(0, -went));
			back += scrollBy([scroller], "scrollTop", undo) - undo;
		}

		scrollBy(outward, "scrollTop", back);
	};

	/** Scrolls sideways until a field of a part shows, with some of what is before it. */
	const goAcross = (part: Piece, field: Field) => {
		const { clips } = part;
		const { left, right } = freeFor(part, shows(), null);
		const { left: at } = extentOf(part);

		if (at + field.from >= left - OFF && at + field.to <= right + OFF) {
			return;
		}

		const room = right - left;
		const before = Math.max(0, Math.min(room / SLICES, room - (field.to - field.from)));

		scrollBy(
			clips.filter((clip) => clip.scrollWidth - clip.clientWidth > 1).toReversed(),
			"scrollLeft",
			at + field.from - left - before,
		);
	};

	/** Brings a diagram's stage on screen, where the page it lies in scrolls. */
	const goToStage = (page: ReadonlyArray<HTMLElement>) => {
		const room = stageRoom();
		const shown = shows()(page);

		if (room === null) {
			return;
		}

		if (room.top < shown.top - OFF || room.bottom > shown.bottom + OFF) {
			goTo(page, room.top, 0);
		}

		if (room.left < shown.left - OFF || room.right > shown.right + OFF) {
			scrollBy(page.toReversed(), "scrollLeft", room.left - shown.left);
		}
	};

	/**
	 * Where a part of a drawing is free to be seen on its stage, wherever that goes: beside the dock, its
	 * line and what is pinned. `null` for what is on no stage.
	 */
	const freeOnStage = (part: Piece): Box | null => {
		const room = stageRoom();

		if (!part.drawn || room === null) {
			return null;
		}

		const shown = shows();
		const { top, bottom } = freeFor(part, () => shown(staysOver(part, "down")), room);
		const { left, right } = freeFor(part, () => shown(staysOver(part, "across")), room);

		return { top, right, bottom, left };
	};

	/**
	 * What hasn't been seen of the drawing on its stage, of what moves with `part`, in the order one reads
	 * it: from its top, or from its left where all of it is laid out sideways. The page holds its parts in
	 * the order of the source, which may be any.
	 */
	const leftToRead = (part: Piece, room: Box) => {
		const all = drawn.parts.flatMap((each) =>
			!isShut(each) &&
			each.drawn &&
			!each.loading &&
			each.under.scrollers.at(-1) === part.under.scrollers.at(-1)
				? [{ each, at: extentOf(each) }]
				: [],
		);

		const across =
			Math.max(...all.map(({ at }) => at.left + at.width)) -
			Math.min(...all.map(({ at }) => at.left));

		const down =
			Math.max(...all.map(({ at }) => at.top + at.height)) -
			Math.min(...all.map(({ at }) => at.top));

		const isSideways = across / widthOf(room) > down / heightOf(room);

		const left = all.filter(({ each }) => (sighted.parts.get(each.key)?.whole ?? null) === null);

		return {
			isSideways,
			left: left.toSorted(({ at: one }, { at: other }) =>
				isSideways
					? one.left - other.left || one.top - other.top
					: one.top - other.top || one.left - other.left,
			),
		};
	};

	/**
	 * What a press shows next of a drawing that is too large for its room: from the first of what is `left`
	 * on, as much of it as the room holds. `null` where that first part itself is larger than the room.
	 */
	const screenOf = (left: ReadonlyArray<Extent>, room: Box): Box | null =>
		left.reduce<Box | null>((screen, { top, left: from, width, height }, at) => {
			if (screen === null && at > 0) {
				return null;
			}

			const grown = {
				top: Math.min(screen?.top ?? top, top),
				right: Math.max(screen?.right ?? from, from + width),
				bottom: Math.max(screen?.bottom ?? top, top + height),
				left: Math.min(screen?.left ?? from, from),
			};

			return widthOf(grown) <= widthOf(room) && heightOf(grown) <= heightOf(room) ? grown : screen;
		}, null);

	/** How many presses go through `left`, a screen of it with each (`ToCome.presses`). */
	const pressesFor = (left: ReadonlyArray<Extent>, room: Box): number => {
		let rest = left;
		let presses = 0;

		while (rest.length > 0) {
			const screen = screenOf(rest, room);

			if (screen === null) {
				return Number.POSITIVE_INFINITY;
			}

			presses += 1;
			rest = rest.filter((each, at) => at > 0 && !isIn(each, screen));
		}

		return presses;
	};

	const sayToCome = (presses: ToCome["presses"], isFinal: boolean) => {
		if (presses !== toCome.presses || isFinal !== toCome.isFinal) {
			toCome = { presses, isFinal };
			tell();
		}
	};

	/** Counts what is to come after the screen a press is on its way to: the room may still change. */
	const countAhead = (part: Piece) => {
		const room = freeOnStage(part);

		if (room === null) {
			sayToCome(undefined, true);

			return;
		}

		// Drawn too small, nothing says yet how many screens it takes.
		const left = isTooSmall(part) ? [] : leftToRead(part, room).left.map(({ at }) => at);
		sayToCome(Math.max(0, pressesFor(left, room) - 1), false);
	};

	/** Counts once more as the page stands there, the dock's line and all, and leaves it at that. */
	const countThere = (part: Piece) => {
		if (went?.underWay === true) {
			arriving = setTimeout(() => countThere(part), EVERY);

			return;
		}

		const room = freeOnStage(part);

		sayToCome(
			room === null
				? undefined
				: pressesFor(
						leftToRead(part, room).left.flatMap(({ at }) => (isIn(at, room) ? [] : [at])),
						room,
					),
			true,
		);
	};

	/** The first of a drawing's own that is left as one reads it, in place of the page's first. */
	const firstToRead = (of: Exclude<Next, { readonly shut: Shut }>): typeof of => {
		const { part } = of;
		const room = part.loading ? null : freeOnStage(part);

		if (room === null) {
			return of;
		}

		const [first] = leftToRead(part, room).left;

		if (first === undefined || first.each === part) {
			return of;
		}

		const { width, height } = first.at;
		const wide = widthOf(freeOnStage(first.each) ?? room);

		const field = fieldsOf(first.each.key, width, wide).find(
			({ key }) => (sighted.parts.get(key)?.whole ?? null) === null,
		);

		return field === undefined
			? of
			: { shut: null, part: first.each, field, unseen: { from: 0, to: height } };
	};

	/** Goes to what hasn't been seen of a part, unless that is on screen, and tells `there` once it is there. */
	const goToPiece = (
		piece: Exclude<Next, { readonly shut: Shut }>,
		there: () => void,
		// Whether this press has fitted the drawing already.
		isFitted = false,
	) => {
		const { part, field, unseen } = piece;
		const { element, clips } = part;
		const line = lineIn(element);

		const isThere = () => {
			return (
				!isTooSmall(part) &&
				isShowing(
					visibleOf(extentOf(part), field, freeFor(part, shows(), stageRoom())),
					unseen,
					line,
				)
			);
		};

		// Or nothing of it is drawn yet that a stage could go to.
		if (isThere() || (part.drawn && part.loading)) {
			there();

			return;
		}

		if (!part.drawn || stage === null) {
			goAcross(part, field);

			if (!isThere()) {
				goTo(clips, extentOf(part).top + unseen.from, 2 * line, () => {
					const shown = shows();

					return freeFor(part, shown, null).top - shown(clips).top;
				});
			}

			there();

			return;
		}

		goToStage(part.under.page);

		// All of the drawing at once, first; where that would be too small to read, or the person has zoomed
		// in again, on to each part that is left. One they have since zoomed out of is made large again.
		if (!isFitted && (!fitted || isTooSmall(part))) {
			fitted = true;

			// It may stand as it opened, with the part still out of sight: the same press goes on to it.
			stage.fit(() => goToPiece(piece, there, true));

			return;
		}

		const free = freeOnStage(part);

		if (free === null) {
			there();
		} else {
			const { scrollers, page, stays } = part.under;
			const { top, right, bottom, left } = free;
			const at = extentOf(part);
			// As much of what is left as the room holds. One part that doesn't fit is gone through by itself,
			// field by field.
			const rest = leftToRead(part, free);

			const screen = screenOf(
				[at, ...rest.left.flatMap((other) => (other.each === part ? [] : [other.at]))],
				free,
			);

			const wide = screen === null ? field.to - field.from : widthOf(screen);
			const tall = screen === null ? line : heightOf(screen);
			const from = screen === null ? at.left + field.from : screen.left;
			const start = screen === null ? at.top + unseen.from : screen.top;
			// At the edge it is read from, with what follows in sight after it. The other way a canvas stays as
			// it is while all of that is in sight, and else has it in its middle, as it opens.
			const isInMiddle = screen !== null && scrollers.length === 0;
			const isInSightAcross = isInMiddle && screen.left >= left && screen.right <= right;
			const isInSightDown = isInMiddle && screen.top >= top && screen.bottom <= bottom;
			const staysAcross = stays.left || stays.right || (!rest.isSideways && isInSightAcross);
			const staysDown = stays.top || stays.bottom || (rest.isSideways && isInSightDown);
			const besideMost = isInMiddle && !rest.isSideways ? Number.POSITIVE_INFINITY : 24;
			const aboveMost = isInMiddle && rest.isSideways ? Number.POSITIVE_INFINITY : 24;
			const beside = Math.max(0, Math.min(besideMost, (right - left - wide) / 2));
			const above = Math.max(0, Math.min(aboveMost, (bottom - top - tall) / 2));
			const outward = scrollers.toReversed();
			// What is pinned at an edge stays there, however far anything scrolls that way.
			const across = staysAcross ? 0 : from - left - beside;
			const down = staysDown ? 0 : start - top - above;
			const aside = scrollBy(outward, "scrollLeft", across);
			const further = scrollBy(outward, "scrollTop", down);

			// At its own end, what doesn't move by itself goes on with the page it lies in.
			if (!stage.move(-aside, -further, there)) {
				scrollBy(page.toReversed(), "scrollTop", further);
				there();
			}
		}
	};

	/**
	 * Whether what a press went to still isn't on screen at all, where the page stands as the press left
	 * it and shows the ask, or something of its drawing lies on it for good. What is still to come may be
	 * yet.
	 */
	const isUnshown = (of: Next): boolean => {
		measure();

		if (isMoved() === true || document.visibilityState === "hidden" || covered() || next === null) {
			return false;
		}

		if (of.shut !== null || next.shut !== null) {
			return of.shut !== null && next.shut !== null && of.shut.key === next.shut.key;
		}

		const { part, field, unseen } = next;

		if (part.loading) {
			return false;
		}

		if (field.key === of.field.key && isCovered(part, OVER_IT)) {
			return true;
		}

		const visible = visibleOf(extentOf(part), field, freeFor(part, shows(), stageRoom()));
		// What is left of it may be a strip no higher than the slack itself.
		const slack = Math.min(OFF, (unseen.to - unseen.from) / 4);

		const showsAny =
			visible !== null && visible.to > unseen.from + slack && visible.from < unseen.to - slack;

		return field.key === of.field.key && unseen.from <= of.unseen.from + OFF && !showsAny;
	};

	/** Says that what a press went to can't be brought on screen. */
	const cantShow = (of: Next) => {
		sayToCome(0, true);
		turned = performance.now();

		// Only a drawing the person has changed is left with such a word, so it is no fault to report.
		if (of.shut === null && isCovered(of.part, OVER_IT)) {
			unshown("Covered");

			return;
		}

		const kind = of.shut === null ? kindOf(of.part) : "Text";
		unshown(kind);

		reportOnce(
			sighted,
			`${kind}NotShown`,
			"Part of an ask can't be brought on screen, so no yes goes to it.",
		);
	};

	/**
	 * Looks, once a press has brought the page where it goes, whether that is on screen. Where it isn't,
	 * `again` goes on to it another way, if there is one.
	 */
	const arrive = (of: Next, { then, again }: { then?: () => void; again?: () => void } = {}) => {
		clearTimeout(arriving);

		arriving = setTimeout(() => {
			if (!isUnshown(of)) {
				if (!toCome.isFinal && of.shut === null) {
					countThere(of.part);
				}

				then?.();

				return;
			}

			if (again !== undefined) {
				again();

				return;
			}

			cantShow(of);
		}, ARRIVED);
	};

	/**
	 * Whether the person has moved the page since a press took it where it went: what it went to stands
	 * elsewhere in the window. Asked as something scrolls, as the page's own way there does too, and as
	 * the browser does to hold the page still where something above gets taller: neither moves it. Nor
	 * does a stage on its way there, however long it takes: only the person's hand tells then (`byHand`).
	 *
	 * A screen reader's scroll has none, so in those few frames it can't be told from the stage's own. No
	 * yes hangs on that, as `ask` reads none of this. What can come of it: the dock's line stays until the
	 * next scroll, and the page goes on to the part once more.
	 */
	const isMoved = (): boolean | null => {
		if (went === null) {
			return null;
		}

		if (went.underWay) {
			return false;
		}

		const now = went.now();

		if (now === null) {
			return went.moved || null;
		}

		if (went.stood !== null) {
			const { top, left } = went.stood;
			went.moved ||= Math.abs(now.top - top) > OFF || Math.abs(now.left - left) > OFF;
		}

		return went.moved;
	};

	/**
	 * Goes where a press takes the page. Once it is there, notes where that stands, and goes on with
	 * `then`. A stage that isn't there in its time, as one whose drawing breaks, holds nothing up: the page
	 * gives it up, calls off what was still to come, and goes on with `late`. The next press goes straight
	 * to the part.
	 */
	const goThere = (to: Went, then: () => void = () => {}, late: () => void = () => {}) => {
		to.stood = null;
		to.underWay = true;
		clearTimeout(ending);

		ending = setTimeout(() => {
			if (went === to && to.underWay) {
				stage?.stay();
				to.underWay = false;
				to.over = true;
				to.stood = to.now();
				sayToCome(toCome.presses, true);
				late();
			}
		}, LATEST);

		to.go(() => {
			// Another press has taken the page elsewhere meanwhile, or the person's hand has, or it is late.
			if (went !== to || !to.underWay) {
				return;
			}

			to.underWay = false;
			clearTimeout(ending);

			if (to.anew) {
				to.anew = false;
				goThere(to, then, late);

				return;
			}

			to.stood = to.now();
			then();
		});
	};

	/** Calls off a Fit that hasn't come yet: the next press fits then. */
	const callOff = () => {
		if (stage?.stay() === true) {
			fitted = false;
		}
	};

	/** The person moves the page while a stage is on its way: it is theirs, and the stage stays. */
	const byHand = () => {
		if (went?.underWay === true) {
			went.underWay = false;
			went.moved = true;
			sayToCome(toCome.presses, true);
			callOff();
		}
	};

	/** A pointer that goes down anywhere but on the dock takes hold of a scroll bar, or of the drawing. */
	const byPointer = ({ target }: PointerEvent) => {
		// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
		if (!(target instanceof Element) || target.closest(`[${DOCK}], .surface-dock`) === null) {
			byHand();
		}
	};

	const byKey = ({ key }: KeyboardEvent) => {
		if (SCROLL_KEYS.has(key)) {
			byHand();
		}
	};

	const go = () => {
		// A press while a stage is still on its way goes along with the one that sent it.
		if (next === null || went?.underWay === true) {
			return;
		}

		leaves();
		went = null;

		if (next.shut === null) {
			const piece = firstToRead(next);
			const wasFitted = fitted;
			countAhead(piece.part);
			aim = piece.part.drawn ? piece.part.key : null;

			const to: Went = {
				go: (there) => goToPiece(piece, there),
				now: () => (piece.part.element.isConnected ? extentOf(piece.part) : null),
				stood: null,
				underWay: false,
				anew: false,
				over: false,
				moved: false,
			};

			const take = (then: () => void) => {
				goThere(to, then, () => {
					if (isUnshown(piece)) {
						cantShow(piece);
					}
				});
			};

			went = to;

			take(() => {
				countAhead(piece.part);

				// Fit has nothing to make smaller where a stage shows lines of source: on to them, then.
				if (fitted === wasFitted) {
					arrive(piece);
				} else {
					arrive(piece, { again: () => take(() => arrive(piece)) });
				}
			});

			return;
		}

		sayToCome(undefined, true);
		const { folds, clips, away } = next.shut;
		const { top } = folds.getBoundingClientRect();
		const spot = () => (folds.isConnected ? folds.getBoundingClientRect() : null);
		// What the fold holds comes with its own time: until then nothing says where the page stands.
		went = {
			go: (there) => there(),
			now: spot,
			stood: null,
			underWay: false,
			anew: false,
			over: false,
			moved: false,
		};

		folds.click();
		stale = true;
		wake();

		if (away) {
			arrive(next, { then: go });
		} else {
			goTo(clips, top, 2 * lineIn(folds));

			went = {
				go: (there) => {
					goTo(clips, folds.getBoundingClientRect().top, 2 * lineIn(folds));
					there();
				},
				now: spot,
				stood: spot(),
				underWay: false,
				anew: false,
				over: false,
				moved: false,
			};

			// In a small window what it held may begin out of sight under its button: on to that, then.
			arrive(next, {
				then: () => {
					if (isMoved() !== true) {
						go();
					}
				},
			});
		}
	};

	const rest = () => {
		clearInterval(timer);
		timer = undefined;
	};

	const tick = () => {
		measure();

		if (went !== null && went.stood === null && !went.underWay) {
			went.stood = went.now();
		}

		if (sighted.goOn && stage === null && drawn.parts.length > 0) {
			sighted.goOn = false;
			go();
		}

		if (whole !== null) {
			rest();
		}
	};

	/** Measures until all has been seen: again from when something on the page may have changed. */
	const wake = () => {
		timer ??= setInterval(tick, EVERY);
	};

	const changed = new MutationObserver((records) => {
		const inAsk = records.some(({ target, attributeName }) => {
			// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
			const element = target instanceof Element ? target : target.parentElement;

			// A class may pin something, or let it go; whatever else it does changes no part.
			if (attributeName === "class" && isHtml(element)) {
				const isPinned = pinnedBy(element, getComputedStyle(element)) !== null;

				return isPinned !== drawn.pins.has(element);
			}

			return element?.closest(BESIDE) === null;
		});

		if (inAsk) {
			stale = true;
			wake();
		}
	});

	const scrolled = () => {
		isMoved();

		if (timer !== undefined) {
			measure();
		}
	};

	const loaded = () => {
		stale = true;
		wake();
	};

	/** The page is laid out anew, as the window takes another size: no one has moved it. */
	const resized = () => {
		if (went !== null && went.stood !== null) {
			went.stood = went.now();
		}

		loaded();
	};

	/** Notes a fold the person shuts, or opens again. A press only ever opens one, so it notes none. */
	const folded = (event: Event) => {
		// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
		const button = event.target instanceof Element ? event.target.closest(`[${FOLDS}]`) : null;

		if (button === null) {
			return;
		}

		refresh();
		const place = drawn.folds.get(button);

		if (place === undefined) {
			return;
		}

		if (button.getAttribute("aria-expanded") === "true") {
			sighted.shut.add(place);
		} else {
			sighted.shut.delete(place);
		}
	};

	changed.observe(box, {
		subtree: true,
		childList: true,
		characterData: true,
		attributes: true,
		attributeFilter: [...MARKS, "class"],
	});
	box.addEventListener("load", loaded, true);
	box.addEventListener("error", loaded, true);
	box.addEventListener("click", folded, true);
	window.addEventListener("scroll", scrolled, { capture: true, passive: true });
	window.addEventListener("wheel", byHand, { capture: true, passive: true });
	window.addEventListener("touchmove", byHand, { capture: true, passive: true });
	window.addEventListener("pointerdown", byPointer, true);
	window.addEventListener("keydown", byKey, true);
	window.addEventListener("resize", resized);
	document.addEventListener("visibilitychange", loaded);

	tick();

	if (whole === null) {
		wake();
	}

	/** Takes the page on to the first of it that hasn't been seen, once with each press. */
	const goOn = (press: Press): Exclude<Asked, "yes"> => {
		if (press.moved) {
			return "held";
		}

		press.moved = true;

		if (stage?.back !== undefined) {
			sighted.goOn = true;
			stage.back();

			return "shown";
		}

		// Something is still to come: where it will be is the most there is to see.
		const comes = next === null || (next.shut === null && next.part.loading);
		go();
		wake();

		return comes ? "loading" : "shown";
	};

	const forget = () => {
		clearTimeout(arriving);
		sayToCome(0, true);
		aim = null;

		if (went?.underWay === true) {
			callOff();
		}

		went = null;
	};

	return {
		ask: (tell) => {
			const press = presses.now();
			unshown = tell;
			let isSeen = sighted.whole;

			// On a diagram's stage that is one part of an ask, the yes is to the ask.
			if (stage?.back === undefined) {
				measure();
				isSeen = whole !== null && whole <= press.at;
			}

			if (!isSeen) {
				return goOn(press);
			}

			return press.moved || press.at < shutUntil ? "held" : "yes";
		},
		next: (tell) => {
			unshown = tell;

			if (stage?.back === undefined) {
				measure();

				if (whole !== null) {
					return "held";
				}
			}

			return goOn(presses.now());
		},
		back: () => {
			const press = presses.now();

			if (press.moved || press.at < turned + MOMENT) {
				return false;
			}

			press.moved = true;
			shutUntil = performance.now() + MOMENT;
			leaves();
			forget();

			return true;
		},
		waits: () => waits,
		outOfSight: () => outOfSight,
		toCome: () => toCome,
		onStage: (next) => {
			// The one that was on its way is gone, and won't say any more that it is there.
			if (went?.underWay === true) {
				went.underWay = false;
				went.stood = went.now();
			}

			stage = next;
			fitted = false;
			stale = true;
			wake();
		},
		undrawn: () => {
			reportOnce(sighted, "DiagramNotDrawn", "A diagram couldn't be laid out: its source shows.");
		},
		onSaid: () => {
			if (went !== null && !went.moved && !went.over && went.now() !== null) {
				// A stage on its way isn't sent elsewhere before it is there.
				if (went.underWay) {
					went.anew = true;
				} else {
					goThere(went);
				}
			}
		},
		isMoved,
		forget,
		onLaidOut: resized,
		isAtPress: () => presses.now().moved && isMoved() === false,
		stop: () => {
			presses.stop();
			rest();
			clearTimeout(arriving);
			clearTimeout(ending);
			changed.disconnect();
			tells.disconnect();
			const last = stood;
			stood = new Set();
			letGo(last);
			box.removeEventListener("load", loaded, true);
			box.removeEventListener("error", loaded, true);
			box.removeEventListener("click", folded, true);
			window.removeEventListener("scroll", scrolled, true);
			window.removeEventListener("wheel", byHand, true);
			window.removeEventListener("touchmove", byHand, true);
			window.removeEventListener("pointerdown", byPointer, true);
			window.removeEventListener("keydown", byKey, true);
			window.removeEventListener("resize", resized);
			document.removeEventListener("visibilitychange", loaded);
		},
	};
};

/**
 * The sight of the ask drawn in `box`, from the moment it opens: kept by the ask's key, for its turn,
 * as long as the page is open, so another ask or a diagram can be looked at meanwhile. A new turn, a
 * new version or a message from the agent, starts from nothing. While the move isn't the person's
 * (`theirs`), nothing is followed, as there is no yes to give.
 */
export const useSight = (
	box: RefObject<Element | null>,
	{
		askAt,
		turn,
		theirs,
	}: { readonly askAt: string; readonly turn: string; readonly theirs: boolean },
	leaves: () => void,
): Sight => {
	const memory = use(PageMemoryContext);
	const watched = useRef<Watch | null>(null);
	const followed = useRef<ReturnType<typeof followFocus> | null>(null);
	const stage = useRef<Stage | null>(null);
	const left = useRef(leaves);
	const [tells] = useState(() => new Set<() => void>());

	useLayoutEffect(() => {
		const following = followFocus(box);
		followed.current = following;

		return () => {
			following.stop();
			followed.current = null;
		};
	}, [box]);

	useLayoutEffect(() => {
		left.current = leaves;
	}, [leaves]);

	useLayoutEffect(() => {
		if (!theirs || box.current === null) {
			return undefined;
		}

		const kept = memory?.sights.get(askAt);
		const sighted = kept?.turn === turn ? kept : nothingSeen(turn);
		memory?.sights.set(askAt, sighted);

		const tell = () => {
			for (const each of tells) {
				each();
			}
		};

		const watch = watchSight(box.current, sighted, () => left.current(), tell);
		watch.onStage(stage.current);
		watched.current = watch;
		tell();

		return () => {
			watch.stop();
			watched.current = null;
			tell();
		};
	}, [box, askAt, turn, theirs, memory, tells]);

	return useMemo(
		() => ({
			ask: (tell) => (watched.current ?? NOT_FOLLOWED).ask(tell),
			next: (tell) => (watched.current ?? NOT_FOLLOWED).next(tell),
			back: () => (watched.current ?? NOT_FOLLOWED).back(),
			waits: () => watched.current?.waits() ?? null,
			outOfSight: () => watched.current?.outOfSight() ?? false,
			toCome: () => watched.current?.toCome() ?? NOTHING_TO_COME,
			follow: (tell) => {
				tells.add(tell);

				return () => tells.delete(tell);
			},
			onStage: (next) => {
				stage.current = next;
				watched.current?.onStage(next);
			},
			undrawn: () => watched.current?.undrawn(),
			onSaid: () => watched.current?.onSaid(),
			isMoved: () => watched.current?.isMoved() ?? null,
			forget: () => watched.current?.forget(),
			onLaidOut: () => {
				// What a press for yes has just brought on screen stays there, as the dock grows by its line.
				const kept =
					watched.current?.isAtPress() === true ? null : (followed.current?.kept() ?? null);

				if (kept !== null && bringFocus(kept)) {
					left.current();
				}

				followed.current?.laidOut();

				watched.current?.onLaidOut();
				window.dispatchEvent(new Event(LAID_OUT));
			},
		}),
		[tells],
	);
};

/**
 * How long a yes has waited before its button says so where nothing it waits for is out of sight. What is
 * on screen has been seen by then, so nothing flashes by.
 */
const SAYS_SO = 1000;

/**
 * What a yes to the ask around waits for, where its button says so, else `null`: at once where some of it
 * is out of sight, and from then on until all of it has been seen, so nothing comes and goes meanwhile.
 */
export const useWaits = (): Waits | null => {
	const sight = use(SightContext);
	const waits = useSyncExternalStore(sight.follow, sight.waits, sight.waits);
	const isOut = useSyncExternalStore(sight.follow, sight.outOfSight, sight.outOfSight);
	const [says, setSays] = useState(false);
	const isWaiting = waits !== null;

	if (isWaiting && isOut && !says) {
		setSays(true);
	}

	useEffect(() => {
		if (!isWaiting) {
			return undefined;
		}

		const timer = setTimeout(() => setSays(true), SAYS_SO);

		return () => {
			clearTimeout(timer);
			setSays(false);
		};
	}, [isWaiting]);

	return says ? waits : null;
};

/**
 * Tells the sight of the ask around each time the page goes over to another `layout`, or back: where the
 * dock comes to rest after the ask, from a wide screen's to a phone's, and in a window of another size.
 * It is told as the page is drawn that way, not as the window changes, which comes before.
 */
export const useLaidOut = (layout: string): void => {
	const sight = use(SightContext);
	const was = useRef(layout);

	useLayoutEffect(() => {
		if (was.current !== layout) {
			was.current = layout;
			sight.onLaidOut();
		}
	}, [layout, sight]);
};

/** Says that a diagram's stage is drawn in place of the ask, for as long as the caller is. */
export const useStage = (stage: Stage): void => {
	const sight = use(SightContext);
	const now = useRef(stage);

	// No dependency list: what the stage does is as its last render left it.
	useLayoutEffect(() => {
		now.current = stage;
	}, undefined);

	const goesBack = stage.back !== undefined;

	useLayoutEffect(() => {
		sight.onStage({
			room: () => now.current.room(),
			fit: (there) => now.current.fit(there),
			stay: () => now.current.stay(),
			move: (right, down, there) => now.current.move(right, down, there),
			back: goesBack ? () => now.current.back?.() : undefined,
		});

		return () => sight.onStage(null);
	}, [sight, goesBack]);
};
