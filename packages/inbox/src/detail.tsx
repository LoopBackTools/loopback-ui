import { Banner, Button, Loader } from "@cloudflare/kumo";
import { principalsOf } from "@loopbacktools/client";
import type { Ask } from "@loopbacktools/client";
import { ArrowClockwise, ArrowLeft, WarningCircle, X } from "@phosphor-icons/react";
import { Cause, Exit } from "effect";
import {
	Component,
	use,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { ReactNode } from "react";
import { askKey, isDiagramReview, isPermission, isPlan, turnOf } from "./asks.ts";
import { busyButton } from "./busy.ts";
import type { DiagramAsk, KnownAsk } from "./asks.ts";
import {
	FocusTaken,
	LANDED,
	ShownAsk,
	useClient,
	useNavigation,
	useWallOver,
	WalledContext,
} from "./context.tsx";
import { restIn } from "./dock.tsx";
import { onceDrawn } from "./glass.ts";
import { ActionView } from "./kinds/action.tsx";
import { ClosedView } from "./kinds/closed.tsx";
import { editableDiagrams } from "./diagram/working.ts";
import { DiagramReviewView } from "./kinds/diagram.tsx";
import { PermissionView } from "./kinds/permission.tsx";
import { PlanView } from "./kinds/plan.tsx";
import { QuestionView } from "./kinds/question.tsx";
import { ReviewView } from "./kinds/review.tsx";
import { UpdateView } from "./kinds/update.tsx";
import { PageMemoryContext } from "./memory.ts";
import { reloadPage } from "./page.ts";
import { AskMoves } from "./moves-place.tsx";
import { ANSWERS } from "./presses.ts";
import { useMe, useMoves } from "./people.tsx";
import { reasonOf } from "./refusal.ts";
import { useReplying } from "./replying.ts";
import { HereContext, useThreadPresence } from "./room/presence.ts";
import { ThreadRoom } from "./room/provider.tsx";
import { writableAudience } from "./share.tsx";
import { LOADING, SightContext, useSight } from "./sight.ts";
import { SaidContext } from "./send.ts";
import type { Said } from "./send.ts";

const nothing = () => {};

/**
 * An ask the inbox could not draw, with the moves still open to the person: dismissing it, and, for
 * one sent by a newer version of Loopback than this page, reloading to see it. While the workspace is
 * walled (`Walled`), the wall's line, and Subscribe where the host offers it, stand in for Dismiss.
 */
function CannotShow({
	ask,
	onReplied,
	newer = false,
}: {
	readonly ask: Ask;
	readonly onReplied: () => void;
	/** Whether it is an ask of a kind this page doesn't know, from a newer version. */
	readonly newer?: boolean;
}) {
	const { onSelect } = useNavigation();
	// Dismissed only by someone the ask says may: one of a kind this page can't read may not say.
	const dismissable = useMoves(ask).dismiss && ask.status !== "closed";
	const walled = use(WalledContext);
	const { replying, post } = useReplying(ask);
	const { sending, failure } = replying;

	const dismiss = async () => {
		const posted = await post("dismiss", { outcome: "dismissed" });

		if (posted === undefined) {
			return;
		}

		const { exit, end } = posted;

		if (Exit.isFailure(exit)) {
			const description = reasonOf(Cause.squash(exit.cause));
			end({ failure: { title: "It was not dismissed", description } });
		} else if (end()) {
			onReplied();
		}
	};

	return (
		<article className="mx-auto flex w-full max-w-[49rem] flex-col gap-4 px-5 py-4 md:px-8 md:pt-12">
			<button
				type="button"
				onClick={() => onSelect(null)}
				className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[17px] text-kumo-default md:hidden"
			>
				<ArrowLeft size={20} /> Inbox
			</button>
			<Banner
				variant="error"
				icon={<WarningCircle />}
				title="This thread can't be shown"
				description={
					newer
						? "It came from a newer version of Loopback than this page. Reload the page to see it."
						: "It doesn't match what this inbox knows how to draw, perhaps because it was sent while Loopback was being updated. Dismiss it, and the agent can send it again."
				}
			/>
			{failure === undefined ? null : (
				<Banner
					role="alert"
					variant="error"
					icon={<WarningCircle />}
					title={failure.title}
					description={failure.description}
				/>
			)}
			{dismissable && walled !== null ? (
				<p role="status" className="text-[15px] leading-[22px] text-kumo-default">
					{walled.line}
				</p>
			) : null}
			<div className="flex gap-2">
				{newer ? (
					<Button
						className="w-fit"
						variant="secondary"
						size="lg"
						icon={<ArrowClockwise />}
						onClick={reloadPage}
					>
						Reload
					</Button>
				) : null}
				{!dismissable ? null : walled === null ? (
					<Button
						className="w-fit aria-busy:cursor-not-allowed aria-busy:opacity-50"
						variant="ghost"
						size="lg"
						// Not Kumo's own `loading`, which disables the button (`busyButton`).
						icon={sending !== null ? <Loader size="sm" /> : <X />}
						{...busyButton({
							busy: sending !== null,
							disabled: false,
							onClick: () => void dismiss(),
						})}
					>
						Dismiss
					</Button>
				) : walled.onSubscribe === undefined ? null : (
					<Button className="w-fit" variant="primary" size="lg" onClick={walled.onSubscribe}>
						Subscribe
					</Button>
				)}
			</div>
		</article>
	);
}

/** Keeps one ask that cannot be drawn from taking the whole inbox down with it. */
class Drawable extends Component<
	{ readonly ask: Ask; readonly onReplied: () => void; readonly children: ReactNode },
	{ readonly failed: boolean }
> {
	override state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	override componentDidCatch(cause: unknown) {
		// oxlint-disable-next-line no-console -- the inbox has no log helper, and the error goes as is
		console.error(`Ask ${this.props.ask.id} could not be shown:`, cause);
	}

	override render() {
		return this.state.failed ? (
			<CannotShow ask={this.props.ask} onReplied={this.props.onReplied} />
		) : (
			this.props.children
		);
	}
}

/**
 * How many times somebody else may have come to read the page while it was open, as when the account is
 * switched in another tab: another client, as a deployment makes for another account, or another person
 * on the same one. Finding out who is reading at first is none.
 */
const useReaders = (): number => {
	const client = useClient();
	const me = useMe();
	const [now, setNow] = useState({ client, me, count: 0 });

	const isOther =
		client !== now.client || (me !== undefined && now.me !== undefined && me !== now.me);

	if (!isOther && (me === undefined || me === now.me)) {
		return now.count;
	}

	const next = { client, me, count: isOther ? now.count + 1 : now.count };
	setNow(next);

	return next.count;
};

export function AskDetail({
	ask,
	onReplied = nothing,
}: {
	readonly ask: Ask;
	/** Called once a reply is sent: the inbox moves on to whatever is next. */
	readonly onReplied?: () => void;
}) {
	const walled = useWallOver(ask);
	// Drawn afresh for whoever comes next: what the view holds, an edit or words being typed, is one person's.
	const readers = useReaders();
	const presses = use(PageMemoryContext)?.presses;
	const version = `${askKey(ask)}@${ask.kind === "unknown" ? "" : ask.version}`;

	useLayoutEffect(() => presses?.shows(version, ask.updatedAt), [presses, version, ask.updatedAt]);

	return (
		<WalledContext value={walled}>
			{ask.kind === "unknown" ? (
				<CannotShow ask={ask} onReplied={onReplied} newer />
			) : (
				<Drawable key={`${readers}:${askKey(ask)}`} ask={ask} onReplied={onReplied}>
					<KeptSaid>
						<ShownAsk value={ask}>
							<AskMoves ask={ask}>
								<ByKind ask={ask} onReplied={onReplied} />
							</AskMoves>
						</ShownAsk>
					</KeptSaid>
				</Drawable>
			)}
		</WalledContext>
	);
}

/**
 * What the dock says of a move that wasn't sent, kept for as long as the ask is on screen, past the turns
 * that draw its view afresh (`SaidContext`).
 */
function KeptSaid({ children }: { readonly children: ReactNode }) {
	const [said, setSaid] = useState<Said | null>(null);
	const kept = useMemo(() => [said, setSaid] as const, [said]);

	return <SaidContext value={kept}>{children}</SaidContext>;
}

/** What had the focus, as the next view can find its counterpart, and the caret where they were writing in it. */
interface Held {
	readonly tag: string;
	readonly name: string;
	/** Which of those by that name it was, and which of all with its tag. */
	readonly nth: number;
	readonly at: number;
	readonly inDock: boolean;
	/** Whether it is a button that answers the ask: one of the dock's, or a choice that is sent at once. */
	readonly answers: boolean;
	readonly caret: { readonly start: number | null; readonly end: number | null } | null;
}

const isBox = (element: Element | undefined): element is HTMLTextAreaElement | HTMLInputElement =>
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement;

/** What names something with the focus: its label, else a box's placeholder, or the words on anything else. */
const nameOf = (element: Element): string =>
	element.getAttribute("aria-label") ??
	(isBox(element) ? (element.getAttribute("placeholder") ?? "") : wordsOf(element));

/** What is in `within` by `held`'s tag, in the dock where it was there, and out of it where not. */
const alikeIn = (within: Element, tag: string, inDock: boolean): ReadonlyArray<Element> =>
	[...within.querySelectorAll(tag)].filter(
		(each) => (each.closest(".surface-dock") !== null) === inDock,
	);

/** What has the focus in `within`, as `Held`. */
const holding = (within: Element | null): Held | null => {
	const active = document.activeElement;

	if (within === null || active === null || !within.contains(active)) {
		return null;
	}

	const tag = active.tagName.toLowerCase();
	const name = nameOf(active);
	const inDock = active.closest(".surface-dock") !== null;
	const alike = alikeIn(within, tag, inDock);

	return {
		tag,
		name,
		nth: alike.filter((each) => nameOf(each) === name).indexOf(active),
		at: alike.indexOf(active),
		inDock,
		answers: active.closest(`[${ANSWERS}]`) !== null,
		caret: isBox(active) ? { start: active.selectionStart, end: active.selectionEnd } : null,
	};
};

/**
 * Puts the focus on `held`'s counterpart in `within`, a box's caret where it was. Where there is none, it
 * rests in the dock, or by what stands where it stood in the ask: on nothing that a key would press. From
 * a button that answers it rests in the dock too, one Tab before the first: whoever hears the page has
 * yet to be told what they would be answering now. Answers whether the person can go on writing in it.
 */
const holdAgain = (
	within: Element,
	{ tag, name, nth, at, inDock, answers, caret }: Held,
): boolean => {
	const alike = alikeIn(within, tag, inDock);
	const named = alike.filter((each) => nameOf(each) === name);
	const same = answers ? undefined : (named[nth] ?? named[0]);

	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	if (same instanceof HTMLElement) {
		same.focus({ preventScroll: true });

		if (isBox(same) && caret !== null && caret.start !== null && caret.end !== null) {
			same.setSelectionRange(caret.start, caret.end);
		}

		return isBox(same);
	}

	const beside =
		inDock || answers
			? within.querySelector(".surface-dock")
			: alike[Math.min(at, alike.length - 1)]?.parentElement;

	const near = beside ?? within.querySelector("article");

	if (near !== null) {
		restIn(near);
	}

	return false;
};

/** What a person reads by: the blocks of words a view is drawn in, of which the innermost count. */
const READ_BY = "p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td, th, dt, dd, figcaption";

/**
 * Where the person is reading: the words of the block at or nearest the top of what scrolls the
 * ask, which of the blocks with those words it is, and how far below that top it sits.
 */
interface Place {
	readonly words: string;
	readonly nth: number;
	readonly offset: number;
}

/** An element's words, its spacing as a reader sees it. */
const wordsOf = (element: Element): string =>
	(element.textContent ?? "").replaceAll(/\s+/g, " ").trim();

/** Whether an element scrolls up and down. */
const scrolls = (element: Element): boolean =>
	/^(auto|scroll)$/.test(getComputedStyle(element).overflowY);

/** What scrolls `element`: the nearest element around it that scrolls up and down. */
const scrollerOf = (element: Element): HTMLElement | null => {
	for (let around = element.parentElement; around !== null; around = around.parentElement) {
		if (scrolls(around)) {
			return around;
		}
	}

	return null;
};

/** The innermost blocks of words in `within`, in the order they are read. */
const blocksIn = (within: Element): ReadonlyArray<Element> =>
	[...within.querySelectorAll(READ_BY)].filter(
		(block) => block.querySelector(READ_BY) === null && wordsOf(block) !== "",
	);

/** Where the person is reading in `within`, as `scroller` shows it: the first block not above its top. */
const placeIn = (within: Element, scroller: HTMLElement): Place | null => {
	const top = scroller.getBoundingClientRect().top;
	const blocks = blocksIn(within);
	const block = blocks.find((each) => each.getBoundingClientRect().bottom > top);

	if (block === undefined) {
		return null;
	}

	const words = wordsOf(block);

	return {
		words,
		nth: blocks.filter((each) => wordsOf(each) === words).indexOf(block),
		offset: block.getBoundingClientRect().top - top,
	};
};

/**
 * Scrolls `scroller` so the block read at `place` sits as far below its top as it did, where `within`
 * still draws those words; otherwise leaves it where it is.
 */
const keepPlace = (within: Element, scroller: HTMLElement, place: Place): void => {
	const same = blocksIn(within).filter((each) => wordsOf(each) === place.words);
	const block = same[place.nth] ?? same[0];

	if (block === undefined) {
		return;
	}

	scroller.scrollTop +=
		block.getBoundingClientRect().top - scroller.getBoundingClientRect().top - place.offset;
};

/**
 * What scrolls an ask's view: the nearest element around its card that scrolls up and down, the
 * inbox's `main`, or beside a review's comments the card's own column. Over a diagram's stage the
 * card scrolls itself.
 */
const scrollerFor = (box: Element): HTMLElement | null => {
	const card = box.querySelector("article") ?? box.firstElementChild;

	if (card === null) {
		return null;
	}

	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	return card instanceof HTMLElement && scrolls(card) ? card : scrollerOf(card);
};

/** How far from the top of what scrolls an ask, and from its dock, a message is brought to. */
const GAP = 16;

/**
 * Where `scroller` puts the latest message `box` draws in view: the last turn of its thread (marked
 * `data-turn` by `Thread`), with what the person answers it with under it, a question's choices or an
 * action's steps (`data-answer`). Its foot is just above the dock, or its head at the top where it is
 * taller than the room above the dock, under a phone's bar, which stays over what scrolls. With no
 * thread, the ask itself is the latest: its top.
 */
const latestTop = (box: Element, scroller: HTMLElement): number => {
	const latest = [...box.querySelectorAll("[data-turn]")].at(-1);

	if (latest === undefined) {
		return 0;
	}

	const view = scroller.getBoundingClientRect();
	const dock = box.querySelector(".surface-dock")?.getBoundingClientRect();
	// A phone's bar stays over what scrolls it; a diagram's card is under the bar, clear of it.
	const bar = scroller.querySelector("[data-phone-bar]")?.getBoundingClientRect().height ?? 0;
	const top = view.top + bar + GAP;
	const bottom = Math.min(view.bottom, dock?.top ?? view.bottom) - GAP;
	const head = latest.getBoundingClientRect().top;
	const foot = (box.querySelector("[data-answer]") ?? latest).getBoundingClientRect().bottom;
	const by = foot - head > bottom - top ? head - top : foot - bottom;

	return Math.max(0, scroller.scrollTop + by);
};

/** The moves that say the person is on their way for themselves. */
const MOVES = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

/** Whether something in `box` is still to come that may move what is under it as it does. */
const isLoading = (box: Element): boolean =>
	box.querySelector(`[${LOADING}]`) !== null ||
	[...box.querySelectorAll("img")].some((image) => !image.complete) ||
	document.fonts?.status === "loading";

/**
 * The boxes in `element` that what scrolls lays out: each child, and in place of one that draws no
 * box of its own (`display: contents`, as `KeepsFocus`'s doesn't, so nothing hears it change size),
 * the boxes in it.
 */
const boxesIn = (element: Element): ReadonlyArray<Element> =>
	[...element.children].flatMap((child) =>
		getComputedStyle(child).display === "contents" ? boxesIn(child) : [child],
	);

/** Where an ask is held as it lays out: the place it was left at, or its latest message. */
type Aim = number | "latest";

/** An ask held at its aim (`settle`). */
interface Hold {
	readonly aim: Aim;
	/** Whether it still holds: something in it is still to come, and the person hasn't moved for themselves. */
	readonly holding: () => boolean;
	/** Lets it go, as the ask is let go or held anew. */
	readonly stop: () => void;
}

/**
 * Holds `scroller` at `aim` in `box`'s ask while what it scrolls is still laying out, as a picture, a
 * diagram or a font that comes late moves what is under it. It holds until all of that has come
 * (`isLoading`), or the person moves for themselves, whichever is first, and `ended` hears of either.
 *
 * They move by a wheel, a finger, a pointer or a key, by putting the focus somewhere, as a screen reader
 * does with none of those, or by scrolling some other way, as a search in the page does. The focus that
 * the inbox puts on a heading itself isn't theirs (`LANDED`), nor is a scroll that comes of the page
 * changing size, as a browser keeps the words on screen where they are, or can't scroll as far any more.
 */
const settle = (box: Element, scroller: HTMLElement, aim: Aim, ended: () => void): Hold => {
	let holding = true;
	// Whether it has been drawn once: until then, a part with something to come may not have said so.
	let isDrawn = false;
	// Where it was last put, and how large what it scrolls and it itself were then.
	let was = { top: 0, height: 0, room: 0 };

	const now = () => ({
		top: scroller.scrollTop,
		height: scroller.scrollHeight,
		room: scroller.clientHeight,
	});

	const put = () => {
		scroller.scrollTop = aim === "latest" ? latestTop(box, scroller) : aim;
		was = now();
	};

	const end = () => {
		stop();
		ended();
	};

	/** Something in it has come, or there is more of it: it is put where it was, and let go with the last. */
	const came = () => {
		put();

		if (isDrawn && !isLoading(box)) {
			end();
		}
	};

	const focused = ({ target }: FocusEvent) => {
		// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
		if (!(target instanceof Element && target.hasAttribute(LANDED))) {
			end();
		}
	};

	const scrolled = () => {
		const { top, height, room } = now();

		if (height === was.height && room === was.room && top !== was.top) {
			end();
		}
	};

	put();
	const sizes = new ResizeObserver(put);

	for (const each of boxesIn(scroller)) {
		sizes.observe(each);
	}

	const marks = new MutationObserver(came);
	marks.observe(box, { subtree: true, childList: true, attributeFilter: [LOADING] });
	// Neither goes up from the image, so both are heard on their way down.
	scroller.addEventListener("load", came, true);
	scroller.addEventListener("error", came, true);
	document.fonts?.addEventListener("loadingdone", came);
	scroller.addEventListener("focusin", focused);
	scroller.addEventListener("scroll", scrolled, { passive: true });

	for (const move of MOVES) {
		scroller.addEventListener(move, end, { passive: true });
	}

	const undrawn = onceDrawn(() => {
		isDrawn = true;
		came();
	});

	const stop = () => {
		holding = false;
		undrawn();
		sizes.disconnect();
		marks.disconnect();
		scroller.removeEventListener("load", came, true);
		scroller.removeEventListener("error", came, true);
		document.fonts?.removeEventListener("loadingdone", came);
		scroller.removeEventListener("focusin", focused);
		scroller.removeEventListener("scroll", scrolled);

		for (const move of MOVES) {
			scroller.removeEventListener(move, end);
		}
	};

	return { aim, holding: () => holding, stop };
};

/**
 * Notes where the person's focus is as the view it is drawn with is let go: its layout effect's
 * cleanup runs while that view, and the focus in it, are still on the page.
 */
function Leaving({ onLeave }: { readonly onLeave: () => void }) {
	useLayoutEffect(() => onLeave, [onLeave]);

	return null;
}

/**
 * Keeps the person where they were. An ask opens at its latest message the first time the page
 * opens it, and where the person left it when they come back, unless a new turn came since, which
 * opens it at the latest again. A new turn that draws the view afresh brings its latest message into
 * view; where the new view has no thread, as a closed ask's hasn't, the line the person was reading
 * stays where it was on screen: the block of words at or nearest the top of what scrolls the ask is
 * found again in the new view, by its words, and scrolled back to as far below that top as it was,
 * whatever the new view draws above it. Focus moves to the same control in the new view, by its name
 * (`holdAgain`), in a box its caret where it was, so what they go on typing goes on into it. On anything
 * else the turn put it there, and not the person: `FocusTaken` says so until they click or focus
 * something, so a digit typed meanwhile answers nothing. What the agent's turn brought is read out, once.
 *
 * What has been on screen of the ask is followed here too, around every kind of ask there is, for each
 * yes to ask before it goes (`Sight`).
 */
function KeepsFocus({
	askAt,
	turn,
	theirs,
	news,
	children,
}: {
	/** The ask's key, which its place is kept by for the page. */
	readonly askAt: string;
	readonly turn: string;
	/** Whether the move is the person's, who may then say yes to it (`useSight`). */
	readonly theirs: boolean;
	/** What the turn brought, for a screen reader. */
	readonly news: string;
	readonly children: ReactNode;
}) {
	const boxRef = useRef<HTMLDivElement | null>(null);
	const heldRef = useRef<Held | null>(null);
	const placeRef = useRef<{ readonly scroller: HTMLElement; readonly place: Place } | null>(null);
	const takenRef = useRef(false);
	// The turn the ask opened at: what that brought is on the page as they come.
	const [opened] = useState(turn);
	// The turn the view was last drawn for, to tell a new turn from a render of the same one.
	const drawnRef = useRef(turn);
	// The ask held at a place as it lays out (`settle`), while one is.
	const holdRef = useRef<Hold | null>(null);
	// Where it was last scrolled to once no longer held, as its scrolls say: by the time the ask is
	// let go, the page may already be laid out for what comes next, as a phone's list is, which moves
	// it.
	const lastRef = useRef(0);
	const memory = use(PageMemoryContext);
	// The turn drawn now, for the place kept as the ask is let go.
	const turnRef = useRef(turn);
	useLayoutEffect(() => {
		turnRef.current = turn;
	}, [turn]);

	const hold = useCallback((box: Element, scroller: HTMLElement, aim: Aim) => {
		holdRef.current?.stop();
		holdRef.current = settle(box, scroller, aim, () => {
			lastRef.current = scroller.scrollTop;
		});
	}, []);

	// An ask opens at its latest message, the first time this page opens it; coming back to it on the
	// turn it was left at finds it scrolled where it was, and after a new turn, at the latest again.
	// Leaving it keeps where it is scrolled to, for the page; left while still held, as it lays out,
	// it keeps where it was being held, a place it can't yet scroll to included, and where that is its
	// latest message, it opens there again.
	useLayoutEffect(() => {
		const box = boxRef.current;
		const scroller = box === null ? null : scrollerFor(box);
		const kept = memory?.places.get(askAt);

		if (box === null || scroller === null) {
			return undefined;
		}

		lastRef.current = scroller.scrollTop;
		hold(box, scroller, kept !== undefined && kept.turn === turnRef.current ? kept.top : "latest");

		const scrolled = () => {
			if (holdRef.current?.holding() !== true) {
				lastRef.current = scroller.scrollTop;
			}
		};

		scroller.addEventListener("scroll", scrolled, { passive: true });

		return () => {
			const held = holdRef.current;
			const aim = held?.holding() === true ? held.aim : lastRef.current;
			held?.stop();
			holdRef.current = null;
			scroller.removeEventListener("scroll", scrolled);

			if (aim === "latest") {
				memory?.places.delete(askAt);
			} else {
				memory?.places.set(askAt, { top: aim, turn: turnRef.current });
			}
		};
	}, [askAt, memory, hold]);

	const note = useCallback(() => {
		const box = boxRef.current;
		heldRef.current = holding(box);
		const scroller = box === null ? null : scrollerOf(box);
		const place = box === null || scroller === null ? null : placeIn(box, scroller);
		placeRef.current = scroller === null || place === null ? null : { scroller, place };
	}, []);

	// Once a turn's new view is on the page: a new turn brings its latest message into view, and a
	// view with no thread, as a closed ask's, keeps the place read; then focus is put back.
	useLayoutEffect(() => {
		const held = heldRef.current;
		const read = placeRef.current;
		const turned = drawnRef.current !== turn;
		drawnRef.current = turn;
		heldRef.current = null;
		placeRef.current = null;
		const box = boxRef.current;
		const scroller = box === null ? null : scrollerFor(box);

		// What was noted is the last turn's, read as the new turn's view is drawn. A render of the same
		// turn has none: StrictMode's second run of a new view's effects notes again with no turn.
		if (!turned) {
			return;
		}

		if (held !== null && box !== null) {
			const isThere = box.contains(document.activeElement);

			// Set after the focus is: it was put there by the turn, and not by the person.
			takenRef.current = !(isThere ? held.caret !== null : holdAgain(box, held));
		}

		// After the focus, which lets go of a hold where the person moves it.
		if (box !== null && scroller !== null && box.querySelector("[data-turn]") !== null) {
			hold(box, scroller, "latest");
		} else if (read !== null && box !== null && read.scroller.contains(box)) {
			// The place read is kept, which a hold from before the turn would move.
			holdRef.current?.stop();
			holdRef.current = null;
			keepPlace(box, read.scroller, read.place);
			lastRef.current = read.scroller.scrollTop;
		}
	});
	useEffect(() => {
		const given = () => {
			takenRef.current = false;
		};

		document.addEventListener("pointerdown", given, true);
		document.addEventListener("focusin", given, true);

		return () => {
			document.removeEventListener("pointerdown", given, true);
			document.removeEventListener("focusin", given, true);
		};
	}, []);

	// A press that goes to what hasn't been seen moves the ask from where it was being held.
	const letGo = useCallback(() => {
		holdRef.current?.stop();
		holdRef.current = null;
	}, []);

	const sight = useSight(boxRef, { askAt, turn, theirs }, letGo);

	return (
		<FocusTaken value={takenRef}>
			<SightContext value={sight}>
				<div ref={boxRef} className="contents">
					<Leaving key={turn} onLeave={note} />
					{children}
				</div>
				<div aria-live="polite" className="sr-only">
					{turn === opened ? null : <ReadOut key={turn} words={news} />}
				</div>
			</SightContext>
		</FocusTaken>
	);
}

/** The most of the agent's own words that are read out as they come: the whole of it is on the page. */
const READ_OUT = 200;

/** The beginning of `words`, on one line, ending at a word. */
const beginningOf = (words: string): string => {
	const line = words.replaceAll(/\s+/g, " ").trim();

	return line.length <= READ_OUT ? line : line.slice(0, READ_OUT).replace(/\s\S*$/, "");
};

/** What the agent's last turn brought, for a screen reader: nothing where the turn was somebody's reply. */
const newsOf = (ask: KnownAsk): string => {
	const entry = ask.thread.at(-1);

	if (entry?.author !== "agent" || ask.status === "closed") {
		return "";
	}

	const said = beginningOf(entry.message ?? "");

	if (entry.replaced === undefined) {
		return said === "" ? "" : `The agent replied: ${said}`;
	}

	return said === "" ? "There's a new version." : `There's a new version. The agent says: ${said}`;
};

/** How long after a turn is drawn it is read out: a screen reader drops what comes as the focus moves. */
const READ_AFTER = 500;

/** Reads `words` out, once it has been on the page for a moment. */
function ReadOut({ words }: { readonly words: string }) {
	const [isSaid, setIsSaid] = useState(false);

	useEffect(() => {
		const timer = setTimeout(() => setIsSaid(true), READ_AFTER);

		return () => clearTimeout(timer);
	}, []);

	return isSaid ? words : null;
}

/**
 * Each kind of ask in its own view, drawn afresh after every turn so what was on its way is let go;
 * what the person wrote is kept as a draft. A plan is a review with a view of its own, as is a review
 * of one Mermaid diagram (diagram mode), and a permission prompt a question with one. A new version of a question, a review or an action is a
 * turn of its own, which lets go of picks and anchors made on the last; an update's edits are not,
 * so a person writing a question back, a chart, and a clip that is playing all stay as they are
 * while the agent edits it. A closed ask of any kind is drawn as it ended, with no dock
 * (`ClosedView`). The person's focus is kept across a turn (`KeepsFocus`).
 */
function ByKind({ ask, onReplied }: { readonly ask: KnownAsk; readonly onReplied: () => void }) {
	const turn = turnOf(ask);

	return (
		<KeepsFocus
			askAt={askKey(ask)}
			turn={turn}
			theirs={ask.status === "awaiting_human"}
			news={newsOf(ask)}
		>
			<ThreadRoom key={askKey(ask)} thread={ask}>
				<WhoIsHere ask={ask}>
					<Turn ask={ask} turn={turn} onReplied={onReplied} />
				</WhoIsHere>
			</ThreadRoom>
		</KeepsFocus>
	);
}

/**
 * Whether someone other than the person reading can see an ask: it is shared beyond its owner, or the
 * person reading isn't its owner. Only such a thread's room says who is here.
 */
const seenByOthers = (ask: KnownAsk, me: string | undefined): boolean =>
	principalsOf({ owner: ask.owner, audience: writableAudience(ask.audience) }).length > 1 ||
	(me !== undefined && me !== ask.owner);

/**
 * Who is here, on an open thread someone other than the person reading can see: its presence is a
 * part of the thread's room, which opens it on every such thread, and its header draws everyone in
 * the room, a waiting agent among them (`HereContext`). A thread only its owner sees opens no room
 * for it.
 */
function WhoIsHere({ ask, children }: { readonly ask: KnownAsk; readonly children: ReactNode }) {
	const watched = seenByOthers(ask, useMe()) && ask.status !== "closed";
	const here = useThreadPresence(watched);

	return <HereContext value={watched ? here : null}>{children}</HereContext>;
}

/** A diagram's stage, which draws who is here itself: the header draws no one beside it. */
function OnStage({ children }: { readonly children: ReactNode }) {
	return <HereContext value={null}>{children}</HereContext>;
}

/**
 * An ask whose Mermaid diagrams each have Edit on their figure, a review's, a plan's and an update's
 * alike: Edit opens diagram mode on that diagram, and Back, or Esc with nothing selected and no part
 * being edited, comes back to the ask (`view`). What is edited there goes with the person's reply on
 * the ask, as the ask's own dock sends it.
 */
function WithDiagramMode({
	ask,
	onReplied,
	view,
}: {
	readonly ask: DiagramAsk;
	readonly onReplied: () => void;
	readonly view: (onEdit: (block: number) => void) => ReactNode;
}) {
	const [editing, setEditing] = useState<number | null>(null);
	// What takes focus over as the stage goes, once the ask is drawn again in its place.
	const next = useRef<(() => void) | null>(null);

	/**
	 * Back to the ask. A yes given on the stage goes on there, so the button of its dock that gave it
	 * hands focus to the same one in the ask's. Left in any other way, as by Esc, focus goes where it
	 * came from: to Edit on that very diagram, and never to a button that answers.
	 */
	const back = (yes: boolean) => {
		const pressed = document.activeElement?.closest(".surface-dock button")?.textContent;
		const at = editableDiagrams(ask).findIndex((diagram) => diagram.number === editing);

		next.current = () => {
			const buttons = [
				...document.querySelectorAll<HTMLElement>(
					yes ? ".surface-dock button" : "[data-opens-stage]",
				),
			];

			if (yes) {
				buttons.find((button) => button.textContent === pressed)?.focus({ preventScroll: true });
			} else {
				buttons[at]?.focus();
			}
		};

		setEditing(null);
	};

	useLayoutEffect(() => {
		if (editing === null) {
			next.current?.();
			next.current = null;
		}
	}, [editing]);

	const shown =
		editing !== null && editableDiagrams(ask).some((diagram) => diagram.number === editing);

	return editing !== null && shown ? (
		<OnStage>
			<DiagramReviewView ask={ask} onReplied={onReplied} block={editing} onBack={back} />
		</OnStage>
	) : (
		view(setEditing)
	);
}

/** The ask's view for this turn (`ByKind`). */
function Turn({
	ask,
	turn,
	onReplied,
}: {
	readonly ask: KnownAsk;
	readonly turn: string;
	readonly onReplied: () => void;
}) {
	if (ask.status === "closed") {
		return <ClosedView key={turn} ask={ask} />;
	}

	switch (ask.kind) {
		case "question":
			return isPermission(ask) ? (
				<PermissionView key={turn} ask={ask} onReplied={onReplied} />
			) : (
				<QuestionView key={turn} ask={ask} onReplied={onReplied} />
			);
		case "review":
			if (isPlan(ask)) {
				return (
					<WithDiagramMode
						key={turn}
						ask={ask}
						onReplied={onReplied}
						view={(onEdit) => <PlanView ask={ask} onReplied={onReplied} onEdit={onEdit} />}
					/>
				);
			}

			// Its working document's changes are not turns: they draw the stage again, never the view.
			return isDiagramReview(ask) ? (
				<OnStage key={turn}>
					<DiagramReviewView ask={ask} onReplied={onReplied} />
				</OnStage>
			) : (
				<WithDiagramMode
					key={turn}
					ask={ask}
					onReplied={onReplied}
					view={(onEdit) => <ReviewView ask={ask} onReplied={onReplied} onEdit={onEdit} />}
				/>
			);
		case "action":
			return <ActionView key={turn} ask={ask} onReplied={onReplied} />;
		case "update":
			return (
				<WithDiagramMode
					key={turn}
					ask={ask}
					onReplied={onReplied}
					view={(onEdit) => <UpdateView ask={ask} onReplied={onReplied} onEdit={onEdit} />}
				/>
			);
	}
}
