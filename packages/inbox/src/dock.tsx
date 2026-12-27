import { Banner, DropdownMenu, Loader } from "@cloudflare/kumo";
import { ChatTeardropText, CheckCircle, Eye, WarningCircle, X } from "@phosphor-icons/react";
import { Predicate } from "effect";
import {
	Component,
	createContext,
	use,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type { ReactNode, Ref, RefObject } from "react";
import { flushSync } from "react-dom";
import { busyButton } from "./busy.ts";
import { LANDED, useInboxKeys, WalledContext } from "./context.tsx";
import { useWide } from "./hooks.ts";
import type { Walled } from "./context.tsx";
import { isString } from "./guards.ts";
import { bringFocusClear } from "./in-sight.ts";
import { ANSWERS } from "./presses.ts";
import {
	LAID_OUT,
	leavesNoRoom,
	MOMENT,
	SAID,
	scrollersOver,
	SightContext,
	useWaits,
	windowShown,
} from "./sight.ts";
import type { ToCome, Waits } from "./sight.ts";
import { BottomSheet } from "./sheet.tsx";
import { buttonTone } from "./tone.ts";
import type { ButtonTone } from "./tone.ts";

/** The way on from a line on a yes that hasn't gone, for where the yes itself is out of sight. */
export interface Onward {
	/** On to the next part, or back to the yes, where no press could show more. */
	readonly to: "next" | "yes";
	/** Whether it goes back as all of the ask has been seen. */
	readonly isAll: boolean;
	/** How many more parts there are to come, where that is known: else 0, or `Infinity`. */
	readonly left: number;
	/** Makes the move, and says whether this press may. None of them ever says yes. */
	readonly go: () => boolean;
	/** Takes the line away. */
	readonly over: () => void;
}

/** What failed when a reply was sent, or why it can't be, in the person's terms. */
export interface Failure {
	readonly title: string;
	/** What follows the title on its line, for a screen reader alone where the window is tiny. */
	readonly rest?: string;
	/** How many more parts of a drawing are to come after that: empty where it is the last one. */
	readonly more?: string;
	readonly onward?: Onward;
	readonly description?: string;
	/** Whether nothing went wrong: it is said as calmly as the rest of the dock, not in red. */
	readonly quiet?: boolean;
	/** Whether it says that something is done, and not what's still to do. */
	readonly done?: boolean;
	/** `false` while what it says may still change: it is read out once that is over. */
	readonly isFinal?: boolean;
	/** When it was said, where the same words may be said again: each time is announced. */
	readonly at?: number;
}

/** Marks an ask's yes, by its name. */
const YES = "data-yes";

/** Marks a dock's line that stands by itself with a way on in it (`Onward`): it says it in fewer words. */
const ONWARD = "data-onward";

const isElement = (element: Element | null): element is HTMLElement =>
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	element instanceof HTMLElement;

const yesIn = (dock: Element): HTMLElement | null => {
	const yes = dock.querySelector(`[${YES}]`);

	return isElement(yes) ? yes : null;
};

/**
 * Keeps the focus in `around`, a dock or a part of the ask, as what had it goes: on nothing there, so no
 * key presses anything, and the page's own keys work as they do where nothing has it (`isOnPage`).
 */
export const restIn = (around: Element) => {
	if (isElement(around)) {
		around.tabIndex = -1;
		around.setAttribute(LANDED, "");
		around.focus({ preventScroll: true });

		around.addEventListener(
			"blur",
			() => {
				around.removeAttribute("tabindex");
				around.removeAttribute(LANDED);
			},
			{ once: true },
		);
	}
};

const letNone = (event: Event) => {
	event.preventDefault();
	event.stopPropagation();
};

/** Lets no click through to the dock for a moment: a second tap finds other moves under it than the first. */
const holdStill = (dock: Element) => {
	dock.addEventListener("click", letNone, true);
	setTimeout(() => dock.removeEventListener("click", letNone, true), MOMENT);
};

/**
 * Marks the place in a dock of what it says of a press, by whether the page stays there for it (`STAYS`).
 * It goes as the person moves the page or changes the window: they are doing something else by then.
 */
const PRESSED = "data-pressed";

const STAYS = "stays";

/**
 * The press whose mark has gone, by when it was answered (`Failure.at`). The agent's next version has the
 * line drawn afresh, and its mark with it, and the person has still moved on.
 */
let gone: number | null = null;

/** The place of the yes of an ask on screen, and what is said there of a press on it. */
interface Stood {
	readonly top: number;
	readonly pressed: string | null;
}

/**
 * Has the yes stand where it stood, as `on` changes at a press that leaves the page where it is: what the
 * dock says of the press comes, changes or goes, another line gives way to it, or the dock moves from the
 * window's foot to the end of the ask, as it has no room there any more. Any of these would take the yes
 * from under the finger that has just pressed it, and put another move there. The page goes along by as
 * much instead. Where it stood is read before the page changes, which only a class is told of.
 *
 * It is drawn before what it is about in `around`, so the yes is back before that is measured.
 */
export class YesStays extends Component<{
	readonly around: RefObject<Element | null>;
	readonly on: string;
}> {
	override getSnapshotBeforeUpdate(was: Readonly<{ on: string }>): Stood | null {
		const { around, on } = this.props;
		const yes = around.current === null ? null : yesIn(around.current);

		if (was.on === on || yes === null) {
			return null;
		}

		const { top, bottom } = yes.getBoundingClientRect();

		// One that is out of sight is under no finger, and what is read instead is to stay.
		return bottom > 0 && top < window.innerHeight ? { top, pressed: this.pressed() } : null;
	}

	override componentDidUpdate(
		_was: Readonly<{ on: string }>,
		_state: Readonly<object>,
		stood: Stood | null,
	) {
		const yes = this.props.around.current === null ? null : yesIn(this.props.around.current);

		// With a way on in what is said the page has gone elsewhere for the press.
		if (
			stood === null ||
			yes === null ||
			(this.pressed() ?? stood.pressed)?.startsWith(STAYS) !== true
		) {
			return;
		}

		let by = yes.getBoundingClientRect().top - stood.top;

		// The innermost first: whichever has room for it goes.
		for (const over of scrollersOver(yes).toReversed()) {
			const from = over.scrollTop;
			over.scrollTop += by;
			by -= over.scrollTop - from;
		}
	}

	private pressed(): string | null {
		return this.props.around.current?.querySelector(`[${PRESSED}]`)?.getAttribute(PRESSED) ?? null;
	}

	override render() {
		return null;
	}
}

/** How far from the edges of a narrow window the dock's line stands by itself, in pixels. */
const NARROW_EDGE = 8;

/** Whether all of `element` is on screen, past what cuts it off and a phone's bar. */
const isInSight = (element: HTMLElement): boolean => {
	const { top, bottom, height } = element.getBoundingClientRect();
	const over = scrollersOver(element);
	const shown = windowShown();
	const bar = over.at(-1)?.querySelector("[data-phone-bar]")?.getBoundingClientRect().bottom ?? 0;
	const edges = over.map((each) => each.getBoundingClientRect());

	return (
		height === 0 ||
		(top >= Math.max(shown.top, bar, ...edges.map((edge) => edge.top)) - 1 &&
			bottom <= Math.min(shown.bottom, ...edges.map((edge) => edge.bottom)) + 1)
	);
};

/**
 * Keeps what the dock says in sight: where the press it answers has taken the page to where the dock
 * isn't, as it rests at the end of the ask in a low window or at a large text size, the line stands by
 * itself at the foot of the screen, looking as the dock does, until the person moves the page. It is
 * one element all along, over the page as the browser's own top layer has it (`popover`), so it is
 * announced once, and its place in the dock is kept, so nothing there moves.
 *
 * It does so too where the line itself has pushed the yes out of a low window.
 *
 * A line that leads on through the ask gives way to it: where it would leave no room to read by itself
 * (`leavesNoRoom`), as in a window zoomed to 400%, it stays in its place in the dock. What the press went to
 * would else be under it for good, and no yes would ever go. It is announced there all the same. One that leads
 * nowhere, as when something new came in, has nothing under it that a press went to, and stands there still.
 *
 * Where the yes is out of sight, the line has a way on in it (`wayRef`), which takes the focus
 * from the yes, and `yes` is the name of what it leads back to: `null` where it has none. It then stays
 * until its way has come to an end, or the person moves the page, even as the dock comes into sight:
 * else the next tap on the same spot would find the yes there.
 */
const useInSight = (
	placeRef: RefObject<HTMLDivElement | null>,
	lineRef: RefObject<HTMLDivElement | null>,
	wayRef: RefObject<HTMLDivElement | null>,
	{ at, onward }: Failure,
) => {
	const sight = use(SightContext);
	const wide = useWide();
	const [yes, setYes] = useState<string | null>(null);
	const isAlone = useRef(false);
	const leads = onward !== undefined;
	const ends = useRef(() => {});

	useLayoutEffect(() => {
		ends.current = onward?.isAll === true ? onward.over : () => {};
	});

	useLayoutEffect(() => {
		const line = lineRef.current;
		const dock = placeRef.current?.closest(".surface-dock") ?? null;

		return () => {
			if (dock !== null && line?.contains(document.activeElement) === true) {
				restIn(dock);
			}
		};
	}, [placeRef, lineRef]);

	useLayoutEffect(() => {
		const place = placeRef.current;
		const line = lineRef.current;
		const way = wayRef.current;
		const dock = place?.closest(".surface-dock") ?? null;

		if (place === null || line === null || way === null || dock === null) {
			return undefined;
		}

		let moved = false;

		const leave = () => {
			place.removeAttribute(PRESSED);
			gone = at ?? null;
		};

		if (at !== undefined && gone === at) {
			leave();
		}

		// Where the line's place in the dock stood and how far the page was scrolled, which tell of the
		// person's scroll where no press has taken the page anywhere: in a dock at the window's foot that
		// place stays as the page goes. And how long the page was: one that has got longer or shorter
		// since, as by another line in the dock, has moved them by itself.
		let stood = 0;
		let far = 0;
		let long = 0;
		const farNow = () => scrollersOver(place).at(-1)?.scrollTop ?? 0;
		const longNow = () => scrollersOver(place).at(-1)?.scrollHeight ?? 0;

		// Whether the line would leave no room to read, by itself: found as the page is laid out, not at a scroll.
		let isCrowding = false;

		const lower = () => {
			line.removeAttribute("popover");
			line.removeAttribute(SAID);
			line.removeAttribute(ONWARD);
			way.hidden = true;
			line.style.removeProperty("left");
			line.style.removeProperty("width");
			place.style.removeProperty("height");
		};

		/** Puts the line back in its place in the dock, and the focus with it where the line had it. */
		const rest = () => {
			if (line.contains(document.activeElement)) {
				restIn(dock);
			}

			lower();
			isAlone.current = false;
			setYes(null);
		};

		/** Whether the line, by itself now, leaves no room to read between it and a phone's bar. */
		const crowds = () => {
			const shown = windowShown();
			const bar = scrollersOver(place).at(-1)?.querySelector("[data-phone-bar]");

			return leavesNoRoom(
				shown.bottom - shown.top,
				(bar?.getBoundingClientRect().height ?? 0) + line.offsetHeight + NARROW_EDGE,
			);
		};

		const lift = (anew: boolean) => {
			const lifted = line.hasAttribute("popover");

			// Its place is kept as high as it stood there, before it takes another width.
			if (!lifted) {
				place.style.height = `${place.offsetHeight}px`;
			}

			// As wide as the dock, or nearly as the window where that is a phone's or as narrow: a word may
			// be all that fits on a line there.
			const { left, width } = dock.getBoundingClientRect();
			line.style.left = `${wide ? left : NARROW_EDGE}px`;
			line.style.width = `${wide ? width : window.innerWidth - 2 * NARROW_EDGE}px`;

			if (!lifted) {
				line.setAttribute("popover", "manual");
				line.setAttribute(SAID, "");
				line.showPopover();

				const back = leads ? yesIn(dock) : null;
				const leadsBack = back !== null && (isAlone.current || !isInSight(back));

				if (leadsBack) {
					// At once, as what the line leaves free of the page is measured next.
					line.setAttribute(ONWARD, "");
					way.hidden = false;
				}

				isCrowding = leads && crowds();

				if (isCrowding) {
					rest();

					return;
				}

				if (leadsBack) {
					isAlone.current = true;
					setYes(back.getAttribute(YES));

					// From the dock too, which keeps it while nothing there had it (`restIn`).
					if (document.activeElement === back || document.activeElement === dock) {
						way.querySelector("button")?.focus({ preventScroll: true });
					}
				}

				// Where a press has taken the page to what it goes to, that is what stays in sight.
				if (sight.isMoved() === null) {
					bringFocusClear();
				}
			}

			// Not at every scroll: whoever reads on is never taken back.
			if (anew || !lifted) {
				sight.onSaid();
			}
		};

		/** Whether the line can be read in its place, and the yes it leads back to is still in sight below it. */
		const isInReach = () => {
			const back = leads ? yesIn(dock) : null;

			return isInSight(place) && (back === null || isInSight(back));
		};

		/** Puts the line where it can be read; `anew`, the page is laid out as it wasn't before. */
		const settle = (anew: boolean) => {
			if (moved || (!isAlone.current && isInReach())) {
				rest();

				// It says that there is no more to see, and where to go from here: nothing the dock has to say.
				if (moved) {
					ends.current();
				}
			} else if (anew || !isCrowding) {
				lift(anew);
			}

			stood = place.getBoundingClientRect().top;
			far = farNow();
			long = longNow();
		};

		const scrolled = () => {
			moved ||=
				sight.isMoved() ??
				(longNow() === long &&
					(Math.abs(place.getBoundingClientRect().top - stood) > 1 ||
						Math.abs(farNow() - far) > 1));

			if (moved) {
				leave();
			}

			settle(false);
		};

		const laidOut = () => settle(true);

		const resized = () => {
			leave();
			settle(true);
		};

		settle(true);
		window.addEventListener("scroll", scrolled, { capture: true, passive: true });
		window.addEventListener("resize", resized);
		window.addEventListener(LAID_OUT, laidOut);

		return () => {
			lower();
			window.removeEventListener("scroll", scrolled, true);
			window.removeEventListener("resize", resized);
			window.removeEventListener(LAID_OUT, laidOut);
		};
		// `at`: another press has been answered, and the page has gone elsewhere for it.
	}, [placeRef, lineRef, wayRef, sight, wide, leads, at]);

	return yes;
};

/** What a dock says beside a yes that would wait, for each thing it waits for. */
const LEFT: Record<Waits, string> = {
	Diagram: "There's more to see in the diagram.",
	Table: "There's more to see in the table.",
	Picture: "There's a picture you haven't seen yet.",
	Text: "There's more to read.",
	Covered: "Some words in the diagram are covered.",
	Ask: "There's more to see in the request.",
	loading: "Part of this is still loading.",
};

/** A yes that waits: what the dock says of it, and the id of that line, for its button to name. */
export interface Held {
	readonly id: string;
	readonly says: string;
	/** Shows a drawing as its text, and what comes before that offer in the line. */
	readonly asText: { readonly before: string; readonly show: () => void } | undefined;
}

/** So many more parts of a drawing to go through that its text is offered as well: it scrolls. */
const MANY = 3;

/** What a line that offers a drawing as its text calls that. */
const AS_TEXT = "show it as text";

/** What comes before the offer of a drawing's text, where there is a reason for one. */
const beforeText = (waits: Waits, { presses }: ToCome): string | undefined =>
	waits === "Covered"
		? "Move them apart, or"
		: waits === "Diagram" && presses !== undefined && presses >= MANY
			? "You can also"
			: undefined;

/**
 * What a dock with a yes says while that would wait for something of the ask that hasn't been on screen
 * (`Sight`): given to the dock and, by its id, to the button. The button still takes a press, which goes
 * to what is left. `asText` shows a diagram on its stage as its text: a way to read what is covered with
 * the keys alone, or a screen reader, and a shorter one through a very large drawing.
 */
export const useHeld = (asText?: () => void): Held | null => {
	const id = useId();
	const waits = useWaits();
	const sight = use(SightContext);
	const toCome = useSyncExternalStore(sight.follow, sight.toCome, sight.toCome);

	if (waits === null) {
		return null;
	}

	const before = beforeText(waits, toCome);

	return {
		id,
		says: LEFT[waits],
		asText: before === undefined || asText === undefined ? undefined : { before, show: asText },
	};
};

/**
 * How a yes that waits is drawn: not filled, its edge inside it, so it is as large as the one it turns
 * into and no move shifts. The edge is all there is to see of it as a button, so it has at least 3 to 1
 * to both of its sides, more than the other moves' edges have on a dark dock.
 */
const HELD =
	"bg-(--loopback-button,#ffffff0d) font-semibold text-kumo-default shadow-[inset_0_0_0_1px_var(--loopback-held-edge,#ffffff73)]";

/** How long after a press has arrived what it went to has been seen, and with it perhaps all of the ask. */
const SETTLES = 800;

/**
 * As high with its way on in it as the most that a count takes there (`data-most`), whatever the count is:
 * the line covers some of the drawing, so another height would change what it counts.
 */
const COUNTS =
	"group-data-onward/said:grid *:[grid-area:1/1] group-data-onward/said:after:invisible group-data-onward/said:after:[grid-area:1/1] group-data-onward/said:after:content-[attr(data-most)]";

/** Said to a screen reader alone where the line has its way on in it: the fewer lines, the more of the ask shows. */
const UNLESS_ONWARD = "group-data-onward/said:sr-only";

/** What the dock says went wrong, or why a yes hasn't gone: on screen wherever the page is (`useInSight`). */
function Said({ error, isRestBelow }: { readonly error: Failure; readonly isRestBelow: boolean }) {
	const place = useRef<HTMLDivElement | null>(null);
	const line = useRef<HTMLDivElement | null>(null);
	const way = useRef<HTMLDivElement | null>(null);
	const yes = useInSight(place, line, way, error);
	const { onward } = error;
	const isAll = yes !== null && onward?.isAll === true;

	// Read out once: while what it says may still change, it is there to see alone, and is drawn anew as
	// an alert once that stays so. The same words, said to another press, are read out again. With a way on
	// in it and no more to come that is known of, it may be about to say that this was all.
	const isCounted = error.isFinal !== false;
	const [settled, setSettled] = useState<number | undefined>(undefined);

	useEffect(() => {
		if (!isCounted) {
			return undefined;
		}

		const timer = setTimeout(() => setSettled(error.at), SETTLES);

		return () => clearTimeout(timer);
	}, [isCounted, error.at]);

	const mayEnd = yes !== null && onward?.to === "next" && !(onward.left > 0);
	const isFinal = isCounted && (!mayEnd || settled === error.at);
	const said = `${error.at} ${isAll ? "all" : isFinal ? "final" : "counting"}`;

	const move = () => {
		const dock = place.current?.closest(".surface-dock") ?? null;
		const to = dock === null ? null : yesIn(dock);

		if (onward?.to === "next") {
			onward.go();
		} else if (dock !== null && to !== null) {
			let goes = false;

			// The line goes from above the yes first, so the yes stands where it stays.
			flushSync(() => {
				goes = onward?.go() === true;
			});

			if (goes) {
				holdStill(dock);
				to.scrollIntoView({ block: "center" });
				to.focus({ preventScroll: true });
			}
		}
	};

	const look = {
		role: isFinal ? "alert" : undefined,
		variant: error.quiet === true ? "secondary" : "error",
		icon:
			error.done === true ? <CheckCircle /> : error.quiet === true ? <Eye /> : <WarningCircle />,
		className: `max-[10rem]:p-1.5 max-[10rem]:has-[svg]:[&>:first-child]:hidden ${error.quiet === true ? "text-kumo-default" : ""}`,
	} as const;

	return (
		<div ref={place} {...{ [PRESSED]: onward === undefined ? `${STAYS} ${error.at}` : "leads" }}>
			<div
				ref={line}
				className="group/said open:surface-note open:fixed open:inset-auto open:bottom-[max(env(safe-area-inset-bottom),8px)] md:open:bottom-3 open:m-0 open:overflow-hidden open:p-1.5 max-[10rem]:open:p-0.5 md:open:p-3"
			>
				{isAll ? (
					<Banner key={said} {...look} title="That was all of it." />
				) : error.rest === undefined ? (
					<Banner
						key={said}
						{...look}
						title={error.title}
						{...(error.description === undefined ? {} : { description: error.description })}
					/>
				) : (
					// Set as the banner sets its icon and its title, which takes words alone.
					<Banner
						key={said}
						{...look}
						icon={<span className="flex h-[1.375em] items-center">{look.icon}</span>}
					>
						<p
							className={`leading-snug font-medium ${error.more === undefined ? "" : COUNTS}`}
							data-most={error.more === undefined ? undefined : `${error.title} 88 more parts.`}
						>
							<span>
								{error.title}{" "}
								<span className={isRestBelow ? "sr-only" : "max-[10rem]:sr-only"}>
									{error.more === undefined ? (
										error.rest
									) : (
										<>
											<span className={UNLESS_ONWARD}>{error.rest}</span>
											{error.more === "" ? null : (
												<>
													{` ${error.more}`}
													<span className={UNLESS_ONWARD}> after this</span>.
												</>
											)}
										</>
									)}
								</span>
							</span>
						</p>
					</Banner>
				)}
				<div ref={way} hidden={yes === null} className="mt-1.5 flex justify-end">
					<DockButton tone="secondary" answers={false} onClick={move}>
						{onward?.to === "yes" ? (
							`Back to ${yes ?? ""}`
						) : (
							<>
								Next part
								{onward === undefined ||
								onward.left === 0 ||
								!Number.isFinite(onward.left) ? null : (
									<span className="sr-only">{`, ${onward.left} left`}</span>
								)}
							</>
						)}
					</DockButton>
				</div>
			</div>
		</div>
	);
}

/** `isRestBelow` is whether the dock's next line says the rest of it on screen as well. */
function SendError({
	error,
	isRestBelow = false,
}: {
	readonly error: Failure | null;
	readonly isRestBelow?: boolean;
}) {
	return error === null ? null : <Said error={error} isRestBelow={isRestBelow} />;
}

/** Whether this keyboard has a ⌘ key: a Mac's, an iPad's. */
const apple = (): boolean =>
	typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

/**
 * Whether a move carries ⌘↵: `true`, the keys press it, which shows its keycaps; `"held"`, they press
 * nothing now, as while there are words in a verdict's box with a new comment drafted, and the move
 * they pressed keeps its keycaps' room, hidden, so it stays as wide as it was and no move shifts as the
 * person types; and `false`, none.
 */
export type Keycaps = boolean | "held";

/**
 * ⌘↵, or Ctrl↵ off Apple's keyboards, as keycaps on the button the shortcut presses, so the
 * shortcut is learnt where it is used. The button names the shortcut to assistive technology itself.
 * A dock too narrow for them leaves them out (`fitMoves`), as a phone's has none. `held` keeps their
 * room with nothing drawn in it (`Keycaps`).
 */
function Keys({ held }: { readonly held: boolean }) {
	return (
		<span
			aria-hidden
			className={`flex items-center gap-[3px] pl-1 group-data-fit/dock:hidden ${held ? "invisible" : ""}`}
		>
			<kbd className="keycap font-sans">{apple() ? "⌘" : "Ctrl"}</kbd>
			<kbd className="keycap font-sans">↵</kbd>
		</span>
	);
}

/**
 * How a wide dock draws its moves where its width can't take them as they are, keycaps and all:
 * `compact` without the keycaps, at a tighter padding; `short` with a count of edits beside them
 * down to its pencil and its numbers too ("✎ 7"); `bare` without the icons beside their words as
 * well, Dismiss's × kept as part of its name. Squeezed further (`squeeze`), Dismiss is its × alone,
 * then Ask back its icon alone, each still named to assistive technology and in its tooltip; the
 * other moves keep their words.
 */
type Fit = "compact" | "short" | "bare";

/** Which moves a bare dock draws by their icon alone: Dismiss, then Ask back too. */
type Squeeze = "dismiss" | "ask";

/** A way of drawing a wide dock's moves, from the fullest to the most squeezed. */
interface Drawn {
	readonly fit?: Fit;
	readonly squeeze?: Squeeze;
}

const WAYS: ReadonlyArray<Drawn> = [
	{},
	{ fit: "compact" },
	{ fit: "short" },
	{ fit: "bare" },
	{ fit: "bare", squeeze: "dismiss" },
	{ fit: "bare", squeeze: "ask" },
];

/** A dock's moves, those of a phone's rows (`DockRow`) too. */
const movesIn = (row: HTMLElement): ReadonlyArray<Element> =>
	[...row.children].flatMap((each) => (each.matches("[data-row]") ? [...each.children] : [each]));

/** How many rows a dock's moves take as they are laid out now: one for each line they sit on. */
const rowsOf = (row: HTMLElement): number =>
	new Set(
		movesIn(row).map((move) => {
			const box = move.getBoundingClientRect();

			return Math.round(box.top + box.height / 2);
		}),
	).size;

/** Draws a wide dock's moves one way (`dock`'s `data-fit` and `data-squeeze`, which their classes read). */
const drawMoves = (dock: HTMLElement, { fit, squeeze }: Drawn): void => {
	if (fit === undefined) {
		delete dock.dataset.fit;
	} else {
		dock.dataset.fit = fit;
	}

	if (squeeze === undefined) {
		delete dock.dataset.squeeze;
	} else {
		dock.dataset.squeeze = squeeze;
	}
};

/**
 * Draws a wide dock's moves as fully as one row lets them be: as they are, then compact, then short,
 * then bare, then with Dismiss its × alone, then with Ask back its icon alone too, the first of them
 * that sits on one row. Only where none does do they wrap: the fullest of the ways past compact that
 * takes the fewest rows. Each is laid out and measured in turn before the screen is drawn, so the
 * person sees only the one that fits. A count of edits beside them never wraps: it keeps the row's
 * left.
 */
export const fitMoves = (dock: HTMLElement, row: HTMLElement): void => {
	for (const way of WAYS) {
		drawMoves(dock, way);

		if (rowsOf(row) <= 1) {
			return;
		}
	}

	let best: { readonly way: Drawn; readonly rows: number } | undefined;

	for (const way of WAYS.slice(2)) {
		drawMoves(dock, way);
		const rows = rowsOf(row);

		if (best === undefined || rows < best.rows) {
			best = { way, rows };
		}
	}

	drawMoves(dock, best?.way ?? {});
};

/**
 * Keeps a wide dock's moves fitted to its width (`fitMoves`): as it is first drawn, as its width
 * changes, and as its moves' words or number change. Typing in its box changes none of them, so it
 * refits nothing. A phone's dock is never fitted: its moves share its rows (`DockButton`).
 */
const useFit = (
	dockRef: RefObject<HTMLDivElement | null>,
	rowRef: RefObject<HTMLDivElement | null>,
	wide: boolean,
) => {
	// What the moves were last fitted to: the dock's width, and the moves' words and number.
	const fitted = useRef<string | null>(null);

	// No dependency list: it runs after every render, as a move's words can change on any of them.
	useLayoutEffect(() => {
		const dock = dockRef.current;
		const row = rowRef.current;

		if (dock === null || row === null) {
			return;
		}

		if (!wide) {
			drawMoves(dock, {});
			fitted.current = null;

			return;
		}

		const now = `${dock.clientWidth}|${movesIn(row).length}|${row.textContent}`;

		if (now !== fitted.current) {
			fitted.current = now;
			fitMoves(dock, row);
		}
	});

	useEffect(() => {
		const dock = dockRef.current;
		const row = rowRef.current;

		if (!wide || dock === null || row === null) {
			return undefined;
		}

		let width = dock.clientWidth;

		// Before the screen is drawn again, so a window resized or zoomed never shows moves that don't fit.
		const observer = new ResizeObserver(() => {
			if (dock.clientWidth !== width) {
				width = dock.clientWidth;
				fitted.current = `${width}|${movesIn(row).length}|${row.textContent}`;
				fitMoves(dock, row);
			}
		});

		observer.observe(dock);

		return () => observer.disconnect();
	}, [dockRef, rowRef, wide]);
};

/**
 * Says to assistive technology, where `said`, that ⌘↵ makes no move while there are words in the dock's
 * box, as on a verdict with a new comment drafted, as the keys drawn on no button say to everyone else.
 */
export function Keyless({ said }: { readonly said: boolean }) {
	return (
		<span aria-live="polite" className="sr-only">
			{said
				? `${apple() ? "Command" : "Control"} Enter sends nothing while there are words in the box. Press a button.`
				: ""}
		</span>
	);
}

/**
 * ⌘↵, or Ctrl↵ off Apple's keyboards, makes `move`, the dock's main move, wherever focus is in the
 * inbox: an ask that opens by itself has nothing focused. Nothing while `move` is `null`, as when the
 * main move has nothing to send yet, or while a reply is on its way, and nothing while the workspace
 * is walled, when the dock has no move to press (`Walled`).
 */
export const useSendKey = (move: (() => void) | null, busy: boolean) => {
	const walled = use(WalledContext) !== null;
	useInboxKeys((event) => {
		if (walled || busy || move === null) {
			return;
		}

		if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) {
			return;
		}

		// Held down, it is one press: the next ask may have opened meanwhile.
		if (event.repeat) {
			event.preventDefault();

			return;
		}

		event.preventDefault();
		move();
	});
};

/**
 * Whether the dock is a phone's: the same dock, its box and moves at a thumb's size, the moves
 * sharing the width and wrapping where the screen is narrow.
 */
const PhoneContext = createContext(false);

/**
 * How a phone's moves give way in a window narrower than any phone's, as one zoomed to 200% is (195
 * pixels of the page's for a phone 390 wide): their words wrap, where on any phone a move stays one
 * line. Zoomed to 400%, they go without their icons and their side padding too, and a word longer
 * than the dock breaks, so no move ever runs past the dock's edge.
 */
const NARROW =
	"max-[16rem]:shrink max-[16rem]:px-2 max-[16rem]:py-1.5 max-[16rem]:text-center max-[16rem]:leading-5 max-[16rem]:wrap-break-word max-[16rem]:whitespace-normal max-[10rem]:px-0";

/**
 * One of the dock's moves: the main one filled, the others outlined, dismissing plain, and
 * discarding what the person wrote in red. Every dock, on any screen, draws its moves with this, so
 * their corners and colours match.
 */
export function DockButton({
	tone,
	icon,
	loading = false,
	disabled = false,
	keys = false,
	describedBy,
	held,
	yes,
	ref,
	onClick,
	alone,
	answers = true,
	children,
}: {
	readonly tone: ButtonTone;
	readonly icon?: ReactNode;
	readonly loading?: boolean;
	readonly disabled?: boolean;
	/**
	 * Whether ⌘↵ presses it: assistive technology is told, and on a wide screen its keycaps show, or
	 * keep their room while the keys press nothing (`Keycaps`). A phone has no keyboard to learn it on.
	 */
	readonly keys?: Keycaps;
	/** The id of what says why it is greyed out, for assistive technology to say with it. */
	readonly describedBy?: string;
	/** Where it is a yes that waits (`useHeld`): the id of what says for what. */
	readonly held?: string | undefined;
	/** Where it is the ask's yes: its name, for the line that leads back to it (`Onward`). */
	readonly yes?: string;
	/** The button itself, for a move that hands focus to it. */
	readonly ref?: Ref<HTMLButtonElement>;
	readonly onClick: () => void;
	/**
	 * Where a squeezed wide dock draws this move by its icon alone (`fitMoves`), Dismiss from the first
	 * squeeze and Ask back from the second, and its name: still said, and its tooltip.
	 */
	readonly alone?: { readonly at: Squeeze; readonly name: string };
	/** Whether it answers the ask, or may: a press on it that something new takes away is told (`Presses`). */
	readonly answers?: boolean;
	readonly children: ReactNode;
}) {
	const phone = use(PhoneContext);

	const named = alone === undefined ? {} : { "aria-label": alone.name, title: alone.name };

	// Its words, hidden from sight, never from assistive technology, where it is drawn by its icon alone.
	const words =
		alone === undefined ? (
			<span className="min-w-0">{children}</span>
		) : (
			<span
				className={`min-w-0 ${
					alone.at === "dismiss"
						? "group-data-squeeze/dock:sr-only"
						: "group-data-[squeeze=ask]/dock:sr-only"
				}`}
			>
				{children}
			</span>
		);

	return (
		<button
			ref={ref}
			type="button"
			{...busyButton({ busy: loading, disabled, onClick })}
			aria-keyshortcuts={keys === true ? "Meta+Enter Control+Enter" : undefined}
			aria-describedby={describedBy ?? held}
			data-tone={tone}
			data-yes={yes}
			{...(answers && { [ANSWERS]: "" })}
			{...named}
			className={`inline-flex shrink-0 items-center gap-2 rounded-lg whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-35 aria-busy:cursor-not-allowed aria-busy:opacity-35 ${
				phone
					? // Each takes an equal share of its row, Dismiss too, as ASS-0 draws them: a row wraps
						// where its moves' words no longer fit side by side. On a phone zoomed to 200% a move
						// is as wide as the dock at most, and its words take a second line.
						`min-h-11 max-w-full basis-0 grow justify-center px-3 text-[15px] leading-[22px] ${NARROW}`
					: // Dismiss's icon sits 12 from its edge (BUB-0); every other move's words or icon, 14,
						// Cancel's among them (C3H-0). A dock too narrow for that draws them closer
						// (`fitMoves`).
						`h-[38px] text-[15px] leading-[22px] ${
							tone === "ghost" && icon !== undefined
								? "px-3 group-data-fit/dock:px-2.5"
								: "px-3.5 group-data-[fit=bare]/dock:px-2.5 group-data-[fit=compact]/dock:px-3"
						}`
			} ${held !== undefined && tone === "primary" ? `${HELD} enabled:hover:bg-(--loopback-row-on,#ffffff17)` : buttonTone[tone]}`}
		>
			{loading ? (
				<Loader size="sm" />
			) : icon === undefined ? null : (
				// A bare dock's moves go without their icons, but Dismiss's ×, which is part of its name, and
				// Ask back's once it is drawn by its icon alone.
				<span
					aria-hidden
					className={`flex ${phone ? "max-[10rem]:hidden" : ""} ${tone === "ghost" ? "" : "group-data-[fit=bare]/dock:hidden"} ${
						alone?.at === "ask" ? "group-data-[squeeze=ask]/dock:flex!" : ""
					}`}
				>
					{held === undefined ? icon : <Eye size={16} />}
				</span>
			)}
			{words}
			{keys === false || phone ? null : <Keys held={keys === "held"} />}
		</button>
	);
}

/**
 * Ask back, on every ask's dock: a question to the agent from the dock's box, with a review's or a
 * plan's comments where any are drafted, or with nothing drafted, the way to the box. It is the main
 * move, with ⌘↵, for someone an agent's ask is shared with who can't answer it (`useSharee`), and on
 * an update an agent follows. A hook's ask shared see-only has no Ask back at all: its dock is
 * `SeeOnlyLine`.
 */
export function AskBackButton({
	main = false,
	loading,
	disabled,
	describedBy,
	onClick,
}: {
	readonly main?: boolean;
	readonly loading: boolean;
	readonly disabled: boolean;
	/** The id of what says why it is greyed out (`DockButton`'s). */
	readonly describedBy?: string;
	readonly onClick: () => void;
}) {
	return (
		<DockButton
			tone={main ? "primary" : "secondary"}
			icon={<ChatTeardropText size={16} />}
			keys={main}
			loading={loading}
			disabled={disabled}
			{...(describedBy === undefined ? {} : { describedBy })}
			onClick={onClick}
			alone={{ at: "ask", name: "Ask back" }}
		>
			Ask back
		</DockButton>
	);
}

/** One of the choices a split button's menu offers: its name, and a line on what it means. */
export interface SplitChoice {
	readonly value: string;
	readonly label: string;
	readonly detail?: string;
}

/** A tick, beside the choice that is made. */
function ChoiceTick() {
	return (
		<svg aria-hidden width="16" height="16" viewBox="0 0 24 24">
			<path
				d="m5 12.5 4.5 4.5L19 7.5"
				fill="none"
				stroke="currentColor"
				strokeWidth="2.5"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/** A choice's name and what it means, as D27-0 sets them: the tick's place kept when it has none. */
function ChoiceWords({
	choice,
	chosen,
	ids,
}: {
	readonly choice: SplitChoice;
	readonly chosen: boolean;
	readonly ids: { readonly label: string; readonly detail: string };
}) {
	return (
		<>
			<span className="flex h-[22px] w-[18px] shrink-0 items-center justify-center">
				{chosen ? <ChoiceTick /> : null}
			</span>
			<span className="flex min-w-0 flex-col gap-0.5 text-left">
				<span id={ids.label} className="text-[15px] leading-[22px] font-semibold text-kumo-strong">
					{choice.label}
				</span>
				{choice.detail === undefined ? null : (
					<span id={ids.detail} className="text-[14px] leading-5 text-kumo-subtle">
						{choice.detail}
					</span>
				)}
			</span>
		</>
	);
}

/** The ids a choice is named and described by, made once per choice of the menu. */
const choiceIds = (base: string, index: number) => ({
	label: `${base}-${index}-label`,
	detail: `${base}-${index}-detail`,
});

/** A choice's row, in the menu or the sheet: as D27-0 draws them, the chosen one on a faint ground. */
const CHOICE_ROW =
	"flex cursor-default items-start gap-3 rounded-[10px] p-2.5 text-kumo-strong select-none focus-visible:outline-solid";

/** The menu's title, at its top: "After you approve". */
const MENU_TITLE = "px-2.5 pt-2 pb-1.5 text-[14px] leading-5 font-semibold text-kumo-subtle";

/**
 * A move with a choice that goes with it, as D7B-0's Approve carries the mode: the move on the left,
 * with its ⌘↵ keycaps where it is the main move, and on the right what is chosen, which opens the
 * menu of choices above it, at the button's right edge, as D27-0 draws it. On a phone the button
 * takes a row of its own (DDL-0), and the choices open in a sheet from the foot of the screen, as a
 * phone's menus do.
 */
export function SplitButton({
	label,
	icon,
	keys = false,
	loading = false,
	disabled = false,
	held,
	yes,
	onClick,
	menu,
	value,
	onChange,
	tone = "primary",
	title,
}: {
	readonly label: string;
	readonly icon?: ReactNode;
	/** Whether ⌘↵ presses the move, as `DockButton`'s `keys`. */
	readonly keys?: Keycaps;
	readonly loading?: boolean;
	readonly disabled?: boolean;
	/** Where the move is a yes that waits, as `DockButton`'s `held`. */
	readonly held?: string | undefined;
	/** Where the move is the ask's yes, as `DockButton`'s `yes`. */
	readonly yes?: string;
	readonly onClick: () => void;
	readonly menu: ReadonlyArray<SplitChoice>;
	readonly value: string;
	readonly onChange: (value: string) => void;
	/** Filled as the main move, or outlined beside the one that is. */
	readonly tone?: "primary" | "secondary";
	/** What the choices are, at the top of their menu: "After you approve". */
	readonly title?: string;
}) {
	const phone = use(PhoneContext);
	const anchor = useRef<HTMLDivElement | null>(null);
	const ids = useId();
	const [sheet, setSheet] = useState(false);
	const chosen = menu.find((choice) => choice.value === value) ?? menu[0];
	const off = disabled || loading;
	const filled = tone === "primary" && held === undefined;

	const half = `inline-flex items-center transition-colors disabled:cursor-not-allowed ${
		filled
			? // The two halves are cut to one shape, so their ring is inside it, in the words' colour. Each
				// takes the button's corners on its own side, for the ring to go round with them.
				"enabled:hover:bg-kumo-brand-hover focus-visible:outline-current focus-visible:-outline-offset-4"
			: "enabled:hover:bg-(--loopback-row-on,#ffffff17)"
	}`;

	const caret = (
		<svg aria-hidden width="14" height="14" viewBox="0 0 24 24" className="shrink-0">
			<path
				d="m6 9 6 6 6-6"
				fill="none"
				stroke="currentColor"
				strokeWidth="2.25"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);

	const choiceLabel = <span className="min-w-0 font-medium">{chosen?.label}</span>;

	const choose = phone ? (
		<button
			type="button"
			disabled={off}
			aria-haspopup="dialog"
			onClick={() => setSheet(true)}
			className={`${half} shrink-0 rounded-r-[inherit] gap-1.5 px-3.5 max-[22rem]:min-h-11 max-[22rem]:justify-center max-[22rem]:rounded-tr-none max-[22rem]:rounded-bl-[inherit] ${NARROW}`}
		>
			{choiceLabel}
			{caret}
		</button>
	) : (
		<DropdownMenu>
			<DropdownMenu.Trigger>
				<button
					type="button"
					disabled={off}
					className={`${half} rounded-r-[inherit] gap-1.5 px-3 group-data-fit/dock:px-2.5`}
				>
					{choiceLabel}
					{caret}
				</button>
			</DropdownMenu.Trigger>
			<DropdownMenu.Portal>
				<DropdownMenu.Positioner anchor={anchor} side="top" align="end" sideOffset={8}>
					<DropdownMenu.Popup className="flex w-[360px] flex-col gap-0.5 rounded-[14px] border border-(--loopback-menu-edge,#ffffff26) bg-(--loopback-menu,#26272d) p-2 shadow-[0_16px_40px_#00000099] ring-0">
						<DropdownMenu.RadioGroup
							className="flex flex-col gap-0.5"
							value={value}
							onValueChange={(next) => {
								if (isString(next)) {
									onChange(next);
								}
							}}
						>
							{title === undefined ? null : (
								<DropdownMenu.Label className={MENU_TITLE}>{title}</DropdownMenu.Label>
							)}
							{menu.map((choice, index) => (
								<DropdownMenu.RadioItem
									key={choice.value}
									value={choice.value}
									closeOnClick
									aria-labelledby={choiceIds(ids, index).label}
									{...(choice.detail === undefined
										? {}
										: { "aria-describedby": choiceIds(ids, index).detail })}
									className={`${CHOICE_ROW} text-[15px] data-highlighted:bg-(--loopback-row-hover,#ffffff0d) aria-checked:bg-(--loopback-menu-on,#ffffff12)`}
								>
									<ChoiceWords
										choice={choice}
										chosen={choice.value === value}
										ids={choiceIds(ids, index)}
									/>
								</DropdownMenu.RadioItem>
							))}
						</DropdownMenu.RadioGroup>
					</DropdownMenu.Popup>
				</DropdownMenu.Positioner>
			</DropdownMenu.Portal>
		</DropdownMenu>
	);

	return (
		<div
			ref={anchor}
			className={`flex shrink-0 overflow-clip rounded-lg text-[15px] leading-[22px] whitespace-nowrap transition-opacity ${
				// Its halves sit one over the other on a phone too narrow for both, the smallest and one zoomed.
				phone ? "min-h-11 max-w-full basis-full max-[22rem]:flex-col" : "h-[38px]"
			} ${off ? "opacity-35" : ""} ${filled ? "bg-kumo-brand text-kumo-inverse" : tone === "primary" ? HELD : "border border-(--loopback-button-edge,#ffffff33) bg-(--loopback-button,#ffffff0d) text-kumo-default"}`}
		>
			<button
				type="button"
				disabled={off}
				aria-busy={loading || undefined}
				aria-keyshortcuts={keys === true ? "Meta+Enter Control+Enter" : undefined}
				aria-describedby={held}
				data-tone={tone}
				data-yes={yes}
				{...{ [ANSWERS]: "" }}
				onClick={onClick}
				className={`${half} rounded-l-[inherit] gap-2 ${tone === "primary" ? "font-semibold" : "font-medium"} ${
					phone
						? `grow justify-center px-3.5 max-[22rem]:min-h-11 max-[22rem]:rounded-tr-[inherit] max-[22rem]:rounded-bl-none ${NARROW}`
						: "px-3.5 group-data-[fit=bare]/dock:px-2.5 group-data-[fit=compact]/dock:px-3"
				}`}
			>
				{loading ? (
					<Loader size="sm" />
				) : icon === undefined ? null : (
					<span
						aria-hidden
						className={`flex group-data-[fit=bare]/dock:hidden ${phone ? "max-[10rem]:hidden" : ""}`}
					>
						{held === undefined ? icon : <Eye size={16} />}
					</span>
				)}
				<span className="min-w-0">{label}</span>
				{keys === false || phone ? null : <Keys held={keys === "held"} />}
			</button>
			{/* The line between the two halves, in the button's own colour. */}
			<span
				aria-hidden
				className={`w-px shrink-0 bg-[color-mix(in_srgb,currentColor_12%,transparent)] ${phone ? "max-[22rem]:h-px max-[22rem]:w-full" : ""}`}
			/>
			{choose}
			{phone ? (
				<BottomSheet
					open={sheet}
					onClose={() => setSheet(false)}
					title={title ?? chosen?.label ?? label}
					fit
				>
					<div className="flex flex-col gap-0.5 p-2 pb-4">
						{menu.map((choice, index) => (
							<button
								key={choice.value}
								type="button"
								aria-pressed={choice.value === value}
								aria-labelledby={choiceIds(ids, index).label}
								{...(choice.detail === undefined
									? {}
									: { "aria-describedby": choiceIds(ids, index).detail })}
								onClick={() => {
									onChange(choice.value);
									setSheet(false);
								}}
								className={`${CHOICE_ROW} cursor-pointer aria-pressed:bg-(--loopback-menu-on,#ffffff12)`}
							>
								<ChoiceWords
									choice={choice}
									chosen={choice.value === value}
									ids={choiceIds(ids, index)}
								/>
							</button>
						))}
					</div>
				</BottomSheet>
			) : null}
		</div>
	);
}

/**
 * Moves that take a row of their own on a phone, each an equal share of it, as DV1-0 sets Allow
 * beside Deny and Ask back beside Dismiss under them. On a wide screen they sit in the dock's one row
 * with the rest, as they do where `split` is false. The same element either way, so a move keeps focus
 * as a phone is turned.
 */
export function DockRow({
	split = true,
	children,
}: {
	readonly split?: boolean;
	readonly children: ReactNode;
}) {
	const phone = use(PhoneContext);

	return (
		<div
			data-row=""
			className={phone && split ? "flex min-w-0 basis-full flex-wrap gap-2" : "contents"}
		>
			{children}
		</div>
	);
}

/** Dismissing an ask: a labelled button, never a bare ×, so it is easy to hit. */
export function DismissButton({
	loading,
	disabled,
	onClick,
}: {
	readonly loading: boolean;
	readonly disabled: boolean;
	readonly onClick: () => void;
}) {
	return (
		<DockButton
			tone="ghost"
			icon={<X size={16} weight="bold" />}
			loading={loading}
			disabled={disabled}
			onClick={onClick}
			alone={{ at: "dismiss", name: "Dismiss" }}
		>
			Dismiss
		</DockButton>
	);
}

/** The box's words for someone who can ask the owner's agent back but not answer. */
export const askTheAgent = (owner: string): string => `Ask ${owner}'s agent a question`;

/** The line beside Ask back for the same reader. */
export const answersThis = (owner: string): string =>
	`${owner.charAt(0).toUpperCase()}${owner.slice(1)} answers this one. You can ask back.`;

/**
 * The whole dock for someone who can only see an ask, a hook's: a permission prompt or a plan is the
 * owner's alone to answer, so there is no box and no move, only who can. While the ask is paused it
 * is the wall's line, as every dock is (`Dock`).
 */
export function SeeOnlyLine({ owner }: { readonly owner: string }) {
	const walled = use(WalledContext);

	if (walled !== null) {
		return <WallDock walled={walled} phone={false} comments={undefined} />;
	}

	return (
		<div className="surface-dock flex flex-col gap-2.5 p-3">
			<div className="flex min-h-[38px] items-center gap-2.5 px-1">
				<Eye
					aria-hidden
					size={18}
					className="shrink-0 text-(--loopback-label,var(--text-color-kumo-subtle))"
				/>
				<span className="min-w-0 text-[15px] leading-[22px] text-(--loopback-body)">
					Only {owner} can answer this.
				</span>
			</div>
		</div>
	);
}

/** Fits a box to what is written in it, up to `max` pixels; beyond that it scrolls. */
export const fit = (box: HTMLTextAreaElement, max: number) => {
	// While it is measured the page is shorter, and what scrolls it may be cut back from where it stood.
	const places = scrollersOver(box).map((scroller) => [scroller, scroller.scrollTop] as const);
	box.style.height = "auto";
	box.style.height = `${Math.min(box.scrollHeight + box.offsetHeight - box.clientHeight, max)}px`;

	for (const [scroller, top] of places) {
		if (scroller.scrollTop !== top) {
			scroller.scrollTop = top;
		}
	}
};

/**
 * The dock's box for words: one line until written in, growing to eight before it scrolls. A
 * phone's is set at 16px, as a phone zooms into a box set smaller. A `tall` one starts at two lines'
 * height and more, as BYP-0's box for why the person can't do an action does.
 */
export function DockField({
	value,
	onChange,
	label,
	placeholder,
	disabled,
	tall = false,
	ref,
}: {
	readonly value: string;
	readonly onChange: (value: string) => void;
	readonly label: string;
	readonly placeholder: string;
	readonly disabled: boolean;
	readonly tall?: boolean;
	/** The box itself, for a move that takes the person to it. */
	readonly ref?: Ref<HTMLTextAreaElement>;
}) {
	const phone = use(PhoneContext);
	const max = phone ? 8 * 24 + 24 : 8 * 22 + 24;

	return (
		<textarea
			// Fitted on every render, so it shrinks back once a reply is sent and the box is emptied, as
			// well as growing as it is written in.
			ref={(element) => {
				if (element !== null) {
					fit(element, max);
				}

				if (Predicate.isFunction(ref)) {
					ref(element);
				} else if (ref !== null && ref !== undefined) {
					ref.current = element;
				}
			}}
			aria-label={label}
			value={value}
			onChange={(event) => onChange(event.target.value)}
			placeholder={placeholder}
			disabled={disabled}
			rows={1}
			className={`block w-full min-w-0 resize-none rounded-[10px] border border-(--loopback-field-edge) bg-(--loopback-field) px-3.5 py-[11px] max-[10rem]:px-1.5 text-kumo-default outline-none transition-colors placeholder:text-(--loopback-placeholder,var(--text-color-kumo-placeholder)) focus:border-kumo-line disabled:opacity-60 ${
				phone ? "text-[16px] leading-6" : "text-[15px] leading-[22px]"
			} ${tall ? "min-h-[76px]" : phone ? "min-h-12" : "min-h-[46px]"}`}
		/>
	);
}

/** A dock, as a kind draws one: what failed, its box, what is beside its moves, and its moves. */
interface DockProps extends DockAside {
	readonly phone?: boolean;
	readonly error: Failure | null;
	readonly field?: ReactNode;
	/** What its yes waits for, where it does (`useHeld`). */
	readonly held?: Held | null;
	/** Whether it has a yes that may wait: where the dock rests, the room to say so is kept (`Kept`). */
	readonly mayWait?: boolean;
	/** Whether that line may offer the ask as text (`useHeld`). */
	readonly offersText?: boolean;
	/** The moves, the main one first. */
	readonly children: ReactNode;
}

/** What a dock draws on the left of its moves. */
export interface DockAside {
	/** A hint, or a count of what goes with the reply. */
	readonly aside?: ReactNode;
	/**
	 * A phone's way to a review's comments ("2 comments"), where a hint would be. It stays while the
	 * workspace is walled, as commenting does.
	 */
	readonly comments?: ReactNode;
}

/** The dock's surface, over the bottom of the ask: a phone zoomed to 400% spends no room on its edge. */
const SURFACE = "surface-dock group/dock flex flex-col gap-2.5 p-3 max-[10rem]:p-1";

/** What a dock is to assistive technology, which says so as the focus comes to rest on it (`restIn`). */
const ANSWERING = { role: "group", "aria-label": "Your answer" } as const;

/**
 * What is beside a dock's moves: beside them while it has room to read on a line or two; above them,
 * on a line of its own, where they would squeeze it narrower than that. A count of edits (`data-edits`)
 * is never moved above them: it keeps its own width at the row's left, and the dock is fitted round it.
 */
function Hint({
	className = "",
	children,
}: {
	readonly className?: string;
	readonly children: ReactNode;
}) {
	const phone = use(PhoneContext);

	return (
		<div
			className={`min-w-[min(100%,12rem)] flex-1 px-1 text-[14px] leading-5 text-(--loopback-label,var(--text-color-kumo-subtle)) ${phone ? "" : "has-[[data-edits]]:min-w-fit"} max-[10rem]:px-0 ${className}`}
		>
			{children}
		</div>
	);
}

/** The words of the line of a yes that waits: `before` comes before the offer to show the ask as text. */
interface Line {
	readonly says: string;
	readonly before: string | undefined;
}

/**
 * What the line of a yes that waits says, or would say, with the last of it once the yes waits no more: its
 * room is kept for it (`Kept`). `offersText` is whether the ask can be shown as text (`useHeld`).
 */
const useRoom = (offersText: boolean): Line => {
	const sight = use(SightContext);
	const waits = useSyncExternalStore(sight.follow, sight.waits, sight.waits);
	const toCome = useSyncExternalStore(sight.follow, sight.toCome, sight.toCome);
	const before = waits === null || !offersText ? undefined : beforeText(waits, toCome);
	const now: Line | null = waits === null ? null : { says: LEFT[waits], before };
	const [last, setLast] = useState<Line>(now ?? { says: LEFT.Ask, before: undefined });

	if (now !== null && (now.says !== last.says || now.before !== last.before)) {
		setLast(now);
	}

	return now ?? last;
};

/** Draws an element's `data-words`, which are none of the page's text. */
const WORDS = "before:content-[attr(data-words)]";

/**
 * The room for the line of what a yes waits for, while that isn't said: as high as the same words, which
 * nobody sees or hears. Only where the dock rests at the end of the ask (`Frame`), as in a low window or one
 * zoomed far in: the line would push the buttons down there as it comes, and let them up as it goes, just as
 * somebody goes for them. Docked at the window's foot, the dock grows upwards and they stay where they are.
 */
function Kept({ line: { says, before } }: { readonly line: Line }) {
	return (
		<Hint className="invisible hidden group-data-rests/place:block short:block">
			<span
				aria-hidden
				data-words={before === undefined ? says : `${says} ${before} `}
				className={WORDS}
			/>
			{before === undefined ? null : (
				// As the button it stands for, which takes another line whole.
				<>
					<span
						aria-hidden
						data-words={AS_TEXT}
						className={`inline-block font-semibold ${WORDS}`}
					/>
					<span aria-hidden data-words="." className={WORDS} />
				</>
			)}
		</Hint>
	);
}

/**
 * The reply, docked over the bottom of the ask: what failed, if sending did, a box for words where
 * the ask takes them, and every move the ask allows, with a hint or what goes with them on the left.
 * A phone's is the same dock at a thumb's size, its moves sharing the width and wrapping onto a
 * second row where the screen is narrow, and its hint above them.
 *
 * While the workspace is walled (`Walled`) every dock, of every kind, is the wall's (`WallDock`). The
 * ask's own view stays mounted around it, so what the person wrote is in the box again once the wall
 * lifts.
 */
export function Dock(props: DockProps) {
	const walled = use(WalledContext);
	const { phone = false, comments } = props;

	return (
		<PhoneContext value={phone}>
			{walled === null ? (
				<MovesDock {...props} phone={phone} />
			) : (
				<WallDock walled={walled} phone={phone} comments={comments} />
			)}
		</PhoneContext>
	);
}

/**
 * The wall's dock: its line where the box was, and Subscribe, the main move, where the host offers
 * it, in place of the moves. A phone's way to a review's comments stays, as commenting does.
 */
function WallDock({
	walled,
	phone,
	comments,
}: {
	readonly walled: Walled;
	readonly phone: boolean;
	readonly comments: ReactNode;
}) {
	const line = (
		// Said as it appears, as the moves give way to it.
		<p
			role="status"
			className="min-w-[min(100%,12rem)] flex-1 px-1 py-2 text-[15px] leading-[22px] text-kumo-default"
		>
			{walled.line}
		</p>
	);

	const subscribe =
		walled.onSubscribe === undefined ? null : (
			<DockButton tone="primary" answers={false} onClick={walled.onSubscribe}>
				Subscribe
			</DockButton>
		);

	return (
		<div {...ANSWERING} className={SURFACE}>
			{phone ? (
				<>
					{line}
					{comments === undefined ? null : <Hint>{comments}</Hint>}
					{subscribe === null ? null : <div className="flex">{subscribe}</div>}
				</>
			) : (
				<div className="flex flex-wrap items-center gap-2">
					{line}
					{subscribe}
				</div>
			)}
		</div>
	);
}

/** The dock with the ask's moves, fitted to its width on a wide screen (`useFit`). */
function MovesDock({
	phone,
	error,
	field,
	held = null,
	mayWait = false,
	offersText = false,
	aside,
	comments,
	children,
}: DockProps & { readonly phone: boolean }) {
	const dock = useRef<HTMLDivElement | null>(null);
	const row = useRef<HTMLDivElement | null>(null);
	useFit(dock, row, !phone);
	const room = useRoom(offersText);
	const beside = aside ?? comments;
	const isFree = beside === undefined || beside === null;

	// Beside the moves where nothing else is, so the dock is as high with it as without; and to a screen
	// reader alone while the line on a press says it, but for one with a button in it.
	const isShown = error === null || held?.asText !== undefined;

	const waits =
		held === null ? null : (
			<p id={held.id} className={isShown ? "" : "sr-only"}>
				{held.says}
				{held.asText === undefined ? null : (
					<>
						{` ${held.asText.before} `}
						<button
							type="button"
							onClick={held.asText.show}
							className="cursor-pointer font-semibold text-kumo-default underline underline-offset-2"
						>
							{AS_TEXT}
						</button>
						.
					</>
				)}
			</p>
		);

	// Kept where its words would be on screen, so that they never let the buttons up as they come.
	const isSeen = error === null || room.before !== undefined;
	const kept = mayWait && isSeen ? <Kept line={room} /> : null;
	// With no line of its own for a screen reader alone: one with nothing to see in it takes a gap in the dock.
	const says = waits === null ? kept : isShown ? <Hint>{waits}</Hint> : waits;
	const hint = isFree ? says : <Hint>{beside}</Hint>;

	return (
		<div ref={dock} {...ANSWERING} className={SURFACE}>
			<YesStays around={dock} on={error === null ? "" : `${error.at} ${error.title}`} />
			<SendError
				error={error}
				isRestBelow={held?.asText !== undefined && error?.rest === held.says}
			/>
			{field}
			{isFree ? null : says}
			{/* The same elements on a phone, so a move keeps focus as one is turned. */}
			<div
				className={
					phone ? "contents" : "flex flex-wrap items-center gap-2 has-[[data-edits]]:flex-nowrap"
				}
			>
				{hint ?? (phone ? null : <div className="flex-1" />)}
				<div
					ref={row}
					className={
						phone
							? "flex flex-wrap gap-2"
							: // At the right on a line of its own too: a hint that comes or goes beside it moves no button.
								"ml-auto flex flex-wrap items-center justify-end gap-2 self-end group-data-rests/place:self-start group-data-fit/dock:gap-1.5 short:self-start"
					}
				>
					{children}
				</div>
			</div>
		</div>
	);
}
