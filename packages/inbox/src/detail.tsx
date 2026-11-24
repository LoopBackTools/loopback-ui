import { Banner, Button } from "@cloudflare/kumo";
import type { Ask } from "@loopbacktools/client";
import { ArrowClockwise, ArrowLeft, WarningCircle, X } from "@phosphor-icons/react";
import { Cause, Effect, Exit } from "effect";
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
import { askKey, isPermission, isPlan } from "./asks.ts";
import type { KnownAsk } from "./asks.ts";
import { FocusTaken, ShownAsk, useClient, useNavigation } from "./context.tsx";
import { ActionView } from "./kinds/action.tsx";
import { ClosedView } from "./kinds/closed.tsx";
import { PermissionView } from "./kinds/permission.tsx";
import { PlanView } from "./kinds/plan.tsx";
import { QuestionView } from "./kinds/question.tsx";
import { ReviewView } from "./kinds/review.tsx";
import { UpdateView } from "./kinds/update.tsx";
import { PageMemoryContext } from "./memory.ts";
import { reloadPage } from "./page.ts";
import { useMoves } from "./people.tsx";
import { FailureContext } from "./send.ts";
import type { Shown } from "./send.ts";

const nothing = () => {};

/**
 * An ask the inbox could not draw, with the moves still open to the person: dismissing it, and, for
 * one sent by a newer version of Loopback than this page, reloading to see it.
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
	const dismissable = useMoves(ask).dismiss;
	const client = useClient();
	const [sending, setSending] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);

	const dismiss = async () => {
		setSending(true);
		setFailed(null);
		// A call of its own, as every reply is (`useSend`): another ask's reply never settles it.
		const exit = await Effect.runPromiseExit(client.reply(ask, { outcome: "dismissed" }));
		setSending(false);

		if (Exit.isSuccess(exit)) {
			onReplied();

			return;
		}

		const failure = Cause.squash(exit.cause);
		setFailed(failure instanceof Error ? failure.message : "no reason given");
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
				title="This ask can't be shown"
				description={
					newer
						? "It came from a newer version of Loopback than this page. Reload the page to see it."
						: "It doesn't match what this inbox knows how to draw, perhaps because it was sent while Loopback was being updated. Dismiss it, and the agent can send it again."
				}
			/>
			{failed === null ? null : (
				<Banner
					role="alert"
					variant="error"
					icon={<WarningCircle />}
					title="It was not dismissed"
					description={failed}
				/>
			)}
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
				{ask.status === "closed" || !dismissable ? null : (
					<Button
						className="w-fit"
						variant="ghost"
						size="lg"
						icon={<X />}
						loading={sending}
						onClick={() => void dismiss()}
					>
						Dismiss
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

export function AskDetail({
	ask,
	onReplied = nothing,
}: {
	readonly ask: Ask;
	/** Called once a reply is sent: the inbox moves on to whatever is next. */
	readonly onReplied?: () => void;
}) {
	if (ask.kind === "unknown") {
		return <CannotShow ask={ask} onReplied={onReplied} newer />;
	}

	return (
		<Drawable key={askKey(ask)} ask={ask} onReplied={onReplied}>
			<KeptFailure>
				<ShownAsk value={ask}>
					<ByKind ask={ask} onReplied={onReplied} />
				</ShownAsk>
			</KeptFailure>
		</Drawable>
	);
}

/**
 * What went wrong with the last move on this ask, kept for as long as the ask is on screen, past the
 * turns that draw its view afresh (`FailureContext`).
 */
function KeptFailure({ children }: { readonly children: ReactNode }) {
	const [shown, setShown] = useState<Shown | null>(null);
	const kept = useMemo(() => [shown, setShown] as const, [shown]);

	return <FailureContext value={kept}>{children}</FailureContext>;
}

/**
 * The turns taken on an update: every entry of its thread but the agent's edits of what it says,
 * which a live update has many of, and which redraw it in place.
 */
const updateTurns = (ask: Extract<KnownAsk, { readonly kind: "update" }>): number =>
	ask.thread.filter((entry) => !(entry.author === "agent" && entry.replaced !== undefined)).length;

/** A box the person was writing in, as the next view can find its counterpart, and their caret. */
interface Held {
	readonly tag: string;
	readonly label: string;
	readonly nth: number;
	readonly start: number | null;
	readonly end: number | null;
}

/** What names a box: its label, else its placeholder. */
const labelOf = (field: Element): string =>
	field.getAttribute("aria-label") ?? field.getAttribute("placeholder") ?? "";

/** The boxes in `within` named as `held` was. */
const boxesLike = (within: Element, tag: string, label: string): ReadonlyArray<Element> =>
	[...within.querySelectorAll(tag)].filter((each) => labelOf(each) === label);

/** The box with focus in `within`, as `Held`; `null` where focus is on anything else. */
const holding = (within: Element | null): Held | "elsewhere" | null => {
	const active = document.activeElement;

	if (within === null || active === null || !within.contains(active)) {
		return null;
	}

	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	if (!(active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement)) {
		return "elsewhere";
	}

	const tag = active.tagName.toLowerCase();
	const label = labelOf(active);

	return {
		tag,
		label,
		nth: boxesLike(within, tag, label).indexOf(active),
		start: active.selectionStart,
		end: active.selectionEnd,
	};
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

/** What scrolls `element`: the nearest element around it that scrolls up and down. */
const scrollerOf = (element: Element): HTMLElement | null => {
	for (let around = element.parentElement; around !== null; around = around.parentElement) {
		if (/^(auto|scroll)$/.test(getComputedStyle(around).overflowY)) {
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
 * inbox's `main`, or beside a review's comments the card's own column.
 */
const scrollerFor = (box: Element): HTMLElement | null => {
	const card = box.querySelector("article") ?? box.firstElementChild;

	return card === null ? null : scrollerOf(card);
};

/** How far from the top of what scrolls an ask, and from its dock, a message is brought to. */
const GAP = 16;

/**
 * Where `scroller` puts the latest message `box` draws in view: the last turn of its thread (marked
 * `data-turn` by `Thread`), its foot just above the dock, or its head at the top where it is taller
 * than the room above the dock. With no thread, the ask itself is the latest: its top.
 */
const latestTop = (box: Element, scroller: HTMLElement): number => {
	const latest = [...box.querySelectorAll("[data-turn]")].at(-1);

	if (latest === undefined) {
		return 0;
	}

	const view = scroller.getBoundingClientRect();
	const dock = box.querySelector(".surface-dock")?.getBoundingClientRect();
	const top = view.top + GAP;
	const bottom = Math.min(view.bottom, dock?.top ?? view.bottom) - GAP;
	const at = latest.getBoundingClientRect();
	const by = at.height > bottom - top ? at.top - top : at.bottom - bottom;

	return Math.max(0, scroller.scrollTop + by);
};

/** The moves that say the person is scrolling for themselves. */
const SCROLLING = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

/**
 * Holds `scroller` at where `at` says, as what it scrolls finishes laying out (a picture, a diagram
 * or a highlighted block of code that loads late moves what is under it), until the person scrolls
 * for themselves or a second and a half has passed. Returns what stops it.
 */
const settle = (scroller: HTMLElement, at: () => number): (() => void) => {
	const put = () => {
		scroller.scrollTop = at();
	};

	put();
	const observer = new ResizeObserver(put);

	for (const child of scroller.children) {
		observer.observe(child);
	}

	const stop = () => {
		observer.disconnect();
		clearTimeout(timer);

		for (const move of SCROLLING) {
			scroller.removeEventListener(move, stop);
		}
	};

	const timer = setTimeout(stop, 1500);

	for (const move of SCROLLING) {
		scroller.addEventListener(move, stop, { passive: true });
	}

	return stop;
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
 * whatever the new view draws above it. Focus in a box moves to
 * the same box in the new view, its caret where it was, so what they go on typing goes on into it.
 * Focus on anything else, or in a box the new view hasn't, is taken by the turn: `FocusTaken` says so
 * until the person clicks or focuses something, so a key typed meanwhile, a digit above all, answers
 * nothing.
 */
function KeepsFocus({
	askAt,
	turn,
	children,
}: {
	/** The ask's key, which its place is kept by for the page. */
	readonly askAt: string;
	readonly turn: string;
	readonly children: ReactNode;
}) {
	const boxRef = useRef<HTMLDivElement | null>(null);
	const heldRef = useRef<Held | "elsewhere" | null>(null);
	const placeRef = useRef<{ readonly scroller: HTMLElement; readonly place: Place } | null>(null);
	const takenRef = useRef(false);
	// The turn the view was last drawn for, to tell a new turn from a render of the same one.
	const drawnRef = useRef(turn);
	// What stops holding the ask at a place as it lays out (`settle`), while one is held.
	const settlingRef = useRef<(() => void) | null>(null);
	const memory = use(PageMemoryContext);
	// The turn drawn now, for the place kept as the ask is let go.
	const turnRef = useRef(turn);
	useLayoutEffect(() => {
		turnRef.current = turn;
	}, [turn]);

	// An ask opens at its latest message, the first time this page opens it; coming back to it on the
	// turn it was left at finds it scrolled where it was, and after a new turn, at the latest again.
	// Leaving it keeps where it is scrolled to, for the page.
	useLayoutEffect(() => {
		const box = boxRef.current;
		const scroller = box === null ? null : scrollerFor(box);
		const kept = memory?.places.get(askAt);

		if (box === null || scroller === null) {
			return undefined;
		}

		settlingRef.current =
			kept !== undefined && kept.turn === turnRef.current
				? settle(scroller, () => kept.top)
				: settle(scroller, () => latestTop(box, scroller));

		// Where it was last scrolled to, as its scrolls say: by the time the ask is let go, the page
		// may already be laid out for what comes next, as a phone's list is, which moves it.
		let last = scroller.scrollTop;

		const scrolled = () => {
			last = scroller.scrollTop;
		};

		scroller.addEventListener("scroll", scrolled, { passive: true });

		return () => {
			settlingRef.current?.();
			settlingRef.current = null;
			scroller.removeEventListener("scroll", scrolled);
			memory?.places.set(askAt, { top: last, turn: turnRef.current });
		};
	}, [askAt, memory]);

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

		if (turned && box !== null && scroller !== null && box.querySelector("[data-turn]") !== null) {
			settlingRef.current?.();
			settlingRef.current = settle(scroller, () => latestTop(box, scroller));
		} else if (read !== null && box !== null && read.scroller.contains(box)) {
			keepPlace(box, read.scroller, read.place);
		}

		if (held === null || box === null) {
			return;
		}

		if (held !== "elsewhere" && box.contains(document.activeElement)) {
			return;
		}

		const field = held === "elsewhere" ? undefined : boxesLike(box, held.tag, held.label)[held.nth];

		// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
		if (!(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement)) {
			takenRef.current = true;

			return;
		}

		field.focus({ preventScroll: true });

		if (held !== "elsewhere" && held.start !== null && held.end !== null) {
			field.setSelectionRange(held.start, held.end);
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

	return (
		<FocusTaken value={takenRef}>
			<div ref={boxRef} className="contents">
				<Leaving key={turn} onLeave={note} />
				{children}
			</div>
		</FocusTaken>
	);
}

/**
 * Each kind of ask in its own view, drawn afresh after every turn so what was on its way is let go;
 * what the person wrote is kept as a draft. A plan is a review with a view of its own, and a
 * permission prompt a question with one. A new version of a question, a review or an action is a
 * turn of its own, which lets go of picks and anchors made on the last; an update's edits are not,
 * so a person writing a question back, a chart, and a clip that is playing all stay as they are
 * while the agent edits it. A closed ask of any kind is drawn as it ended, with no dock
 * (`ClosedView`). The person's focus is kept across a turn (`KeepsFocus`).
 */
function ByKind({ ask, onReplied }: { readonly ask: KnownAsk; readonly onReplied: () => void }) {
	const turn = `${askKey(ask)}:${ask.kind === "update" ? updateTurns(ask) : ask.thread.length}`;

	return (
		<KeepsFocus askAt={askKey(ask)} turn={turn}>
			<Turn ask={ask} turn={turn} onReplied={onReplied} />
		</KeepsFocus>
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
			return isPlan(ask) ? (
				<PlanView key={turn} ask={ask} onReplied={onReplied} />
			) : (
				<ReviewView key={turn} ask={ask} onReplied={onReplied} />
			);
		case "action":
			return <ActionView key={turn} ask={ask} onReplied={onReplied} />;
		case "update":
			return <UpdateView key={turn} ask={ask} onReplied={onReplied} />;
	}
}
