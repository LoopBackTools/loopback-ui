import { Loader } from "@cloudflare/kumo";
import { pausedUntil } from "@loopbacktools/client";
import type { Ask, AskRef, InboxState } from "@loopbacktools/client";
import { CheckCircle, Tray, User, Users, WarningCircle } from "@phosphor-icons/react";
import { use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode, Ref } from "react";
import { askKey, headline, needsMe } from "./asks.ts";
import {
	AboveContext,
	AskRoom,
	NavigationContext,
	PutAway,
	RailContext,
	RootContext,
	SearchContext,
	SidebarContext,
	TellAsk,
	useClient,
	useInbox,
	useSidebar,
	WallsContext,
} from "./context.tsx";
import type {
	InboxClient,
	InboxNavigation,
	Notice,
	SearchFrom,
	SearchState,
	Walled,
} from "./context.tsx";
import { AskDetail } from "./detail.tsx";
import { sweepDrafts } from "./drafts.ts";
import { useAnsweredElsewhere } from "./elsewhere.ts";
import {
	CANVAS_AROUND,
	SIDEBAR,
	focusOf,
	listWidthIn,
	nextAfter,
	resizedTo,
	shared,
	sideOf,
	useFilter,
	useNow,
	useSidebarCollapsed,
	useSidebarWidth,
	useTheirsOpen,
	useWide,
	useWidthOf,
	whose,
} from "./hooks.ts";
import type { Filter } from "./hooks.ts";
import { focusHeading } from "./heading.ts";
import { HitsContext } from "./hits.tsx";
import { useAskFor } from "./opened.ts";
import type { Unfetched } from "./opened.ts";
import { AskList, AskRail, RailDivider } from "./list.tsx";
import { NoticeBanner } from "./notice.tsx";
import { PageMemoryContext } from "./memory.ts";
import { useMe, WhoamiFailed, WhoamiMark } from "./people.tsx";
import { SearchPanel } from "./search.tsx";
import { ResizeHandle } from "./resize.tsx";
import { Switch, SwitchChoice } from "./review/notes.tsx";
import { Lane, PhoneBar } from "./sheet.tsx";
import { useFocusInSight } from "./in-sight.ts";
import { StoppedBanner, StoppedMark, useFollowAgainOnReturn } from "./stopped.tsx";
import { untilLabel } from "./time.ts";
import { buttonTone } from "./tone.ts";
import { UpdateBanner, UpdateMark, useRecheckOnReturn, useReloadWhenRequired } from "./update.tsx";
import { queryWords } from "./words.ts";

/** The list card's style: its width, as `--sidebar`, which its classes read. */
interface SidebarStyle extends CSSProperties {
	readonly "--sidebar": string;
}

const sidebarStyle = (width: number): SidebarStyle => ({ "--sidebar": `${width}px` });

/**
 * The wall over each ask while its owner's asks are paused (`WallsContext`): the host's words, `walled`,
 * over the person's own, where it has any, and otherwise when they carry on.
 */
const useWalls = (
	inbox: Pick<InboxState, "paused">,
	me: string | undefined,
	now: number,
	walled: Walled | undefined,
): ((ask: Pick<Ask, "owner">) => Walled | null) => {
	const { paused } = inbox;

	return useMemo(() => {
		const walls = new Map<string, Walled>();

		for (const owner of paused.keys()) {
			const until = pausedUntil({ paused }, owner, now);

			if (until !== undefined) {
				const line = `Paused until ${untilLabel(until, new Date(now))}.`;
				walls.set(owner, owner === me && walled !== undefined ? walled : { line });
			}
		}

		return (ask) => walls.get(ask.owner) ?? null;
	}, [paused, me, now, walled]);
};

/** The list folded to its rail, in pixels. */
const RAIL = 72;

/** The sidebar drawn in the design's own line: a panel, its divider, and the way it points. */
function SidebarIcon({ open }: { readonly open: boolean }) {
	return (
		<svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor">
			<rect x="3" y="4" width="18" height="16" rx="4" strokeWidth="2" />
			<path
				d={open ? "M9.5 4v16M16 10l-2 2 2 2" : "M9.5 4v16M14 10l2 2-2 2"}
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/**
 * Folds the list to a rail, or opens it out: the list's own control, for the host to place in its
 * header, after Search and notifications in full and at the top of the rail. Nothing on a phone, where
 * the list doesn't fold.
 *
 * With `mark`, the host's own mark is the button on the rail: it stands there until the pointer or the
 * keyboard is on it, and then the sidebar's icon does. Without one, the icon always does.
 */
export function FoldButton({ mark }: { readonly mark?: ReactNode }) {
	const { collapsed, foldable, toggle } = useSidebar();

	if (!foldable) {
		return null;
	}

	if (collapsed && mark !== undefined) {
		return (
			<button
				type="button"
				data-fold-list
				aria-label="Expand the inbox list"
				aria-expanded={false}
				onClick={toggle}
				className="group flex size-11 shrink-0 items-center justify-center rounded-[10px] text-kumo-default transition-colors hover:bg-(--loopback-row-hover)"
			>
				<span className="group-hover:hidden group-focus-visible:hidden">{mark}</span>
				<span className="hidden group-hover:block group-focus-visible:block">
					<SidebarIcon open={false} />
				</span>
			</button>
		);
	}

	return (
		<button
			type="button"
			data-fold-list
			aria-label={collapsed ? "Expand the inbox list" : "Collapse the inbox list"}
			aria-expanded={!collapsed}
			onClick={toggle}
			className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-(--loopback-row-on) text-kumo-default transition-colors hover:bg-kumo-tint"
		>
			<SidebarIcon open={!collapsed} />
		</button>
	);
}

/**
 * The inbox: every ask in a list, and the one open beside it, answered in place. It fills the
 * element it is drawn in, which needs a height. Which ask is open is the host's to keep, in its
 * own routes or anywhere else, through `selected`, `onSelect` and `hrefFor`, each naming an ask by
 * its owner and id.
 *
 * On a wide screen the list and the ask are cards on a canvas. The list can be resized by its edge
 * or folded to a rail of icons. `header` sits at the top of the list and `footer` at its foot: the
 * host's name, notifications and account, say. Both read `useSidebar()` to draw themselves compact
 * on the rail, and the header places `FoldButton`, the list's fold. On a phone the list and the ask
 * take the screen in turn.
 *
 * While someone's asks are paused, as the feeds say (`InboxState.paused`), each such ask's dock draws a
 * wall's line in place of its box and moves, it offers no snooze or archive, and nothing says an agent
 * waits. Once they carry on, each comes back, the dock with whatever the person wrote in it. `walled` is
 * the host's own words for the person's, and its Subscribe, where it offers one (`Walled`); without it,
 * and for anyone else's, the line says until when.
 *
 * Once Loopback has been updated under the page, the list says so at its top, with a reload, as it
 * says when Loopback couldn't say who the person is, with a way to ask again. Where the list can't show
 * them, folded to its rail or out of sight on a phone, the rail or the phone's bar marks each, and each
 * is drawn above whatever is open, the host's notice first.
 */
export function Inbox({
	selected: picked,
	onSelect,
	hrefFor,
	header,
	footer,
	banner,
	main,
	cover,
	walled,
	empty,
}: InboxNavigation & {
	readonly header?: ReactNode;
	readonly footer?: ReactNode;
	/**
	 * The host's notice: above whatever is open beside the list, as wide as it, or on a phone at the
	 * top of the list, the screen the person comes back to.
	 */
	readonly banner?: ReactNode;
	/** A page of the host's own, open beside the list in place of an ask: drawn in a `Sheet`. */
	readonly main?: ReactNode;
	/**
	 * Something of the host's in place of whatever ask is open, the person's pick or one that opened by
	 * itself, as a wall at a plan's limit: on a phone it takes the screen, over the list too. The ask under
	 * it is kept as the person left it, what they wrote in it included, and is open again once it goes.
	 */
	readonly cover?: ReactNode;
	/** The host's words on the person's own asks while they are paused, and its way to subscribe. */
	readonly walled?: Walled;
	/**
	 * The host's start, while a workspace has nothing to show, as one no agent has connected to yet:
	 * `list` in the list in place of Nothing yet, and `main` beside it in place of All done. A phone
	 * has no room beside the list, so there `main` stands in the list instead. A thread that needs
	 * the person still opens by itself and is listed; the host takes its start away once it no longer
	 * applies.
	 */
	readonly empty?: { readonly list: ReactNode; readonly main: ReactNode };
}) {
	const root = useRef<HTMLDivElement>(null);
	const besideRef = useRef<HTMLElement>(null);
	useFocusInSight(root);
	const everything = useInbox();
	const me = useMe();
	const wide = useWide();
	const [filter, setFilter] = useFilter();
	// Whose asks is a choice only where other people's agents ask too.
	const choosing = shared(everything, me);

	const inbox = choosing && me !== undefined ? whose(everything, me, filter) : everything;

	// A snoozed ask that wakes needs the person again the moment it does: it may open by itself. This
	// ticks the page's clock then for everything drawn with it: the list, the rail, the host's header,
	// and the count on whose asks of either side.
	const now = useNow(everything.open, [...everything.paused.values()]);
	const walls = useWalls(everything, me, now, walled);
	// What was kept for an ask that has closed, however it closed, is let go.
	useEffect(() => sweepDrafts(everything.recent), [everything.recent]);
	// On a wide screen the top ask that needs the person opens by itself; on a phone the list comes
	// first. A page of the host's open beside the list stands in for an ask: none opens by itself.
	// Once on screen, the ask that opened by itself is the one the person is on, as one they picked
	// is, until they move: a newer ask, another handed back to them, its own agent closing it, the host's
	// cover or a reconnect never swaps it for another, and closed by its agent it stays on screen as it
	// closed. It is let go as they move: picking an ask, a reply that moves them on (`advance`), one from
	// another device that does (`useAnsweredElsewhere`), a snooze or an archive that
	// takes them home (`home`), a page of the host's, a phone's list, another workspace. Once they have
	// been in it (`entered`), as by writing a reply, it stays open where the window becomes a phone's, as
	// when they zoom in to read what they write, and lets go as they go back to the list.
	const client = useClient();
	const presses = use(PageMemoryContext)?.presses;

	const [shownByItself, setShownByItself] = useState<{
		readonly client: InboxClient;
		readonly ask: AskRef;
		readonly entered: boolean;
	} | null>(null);

	// The asks the person's own moves took off the screen (a reply, a snooze or an archive), each as it
	// was when they made its move, until the feeds hear of it: what opens by itself meanwhile is never one
	// of them again, nor are they counted among those that need them, as Loopback has already answered
	// that the move went. Each is let go once the feeds say it no longer needs them, or say anything newer
	// of it, as the agent's answer to a question back is.
	const [moved, setMoved] = useState<ReadonlyArray<{ readonly key: string; readonly at: string }>>(
		[],
	);

	const unheard = moved.filter((move) =>
		everything.open.some(
			(ask) => askKey(ask) === move.key && ask.updatedAt === move.at && needsMe(ask, now),
		),
	);

	if (unheard.length !== moved.length) {
		setMoved(unheard);
	}

	// Every ask, of whichever side, less those the person's moves took off the screen; and those of
	// the side the list shows.
	const awakeAll =
		unheard.length === 0
			? everything
			: {
					...everything,
					open: everything.open.filter((ask) => !unheard.some((move) => move.key === askKey(ask))),
				};

	const awake = choosing && me !== undefined ? whose(awakeAll, me, filter) : awakeAll;

	// How many asks need the person on each side of whose asks, as "Needs you" would list them there:
	// together, what the tab's title counts.
	const needing = (side: Filter) =>
		me === undefined ? 0 : whose(awakeAll, me, side).open.filter((ask) => needsMe(ask, now)).length;

	// No ask is drawn under the host's cover, so none opens by itself there, but the one that had is still
	// held for when it goes.
	const covered = cover !== undefined;
	const drawn = main === undefined && !covered;
	// It opens at its top, however far the ask under it was scrolled, which is kept as that goes. A page of
	// the host's own is drawn over it, and stays where the person is reading it.
	const covering = covered && main === undefined;
	useLayoutEffect(() => {
		if (covering && besideRef.current !== null) {
			besideRef.current.scrollTop = 0;
		}
	}, [covering]);
	const byItself = shownByItself?.client === client ? shownByItself : null;
	const isEntered = byItself?.entered === true;
	const holding = (wide || isEntered) && picked === null && main === undefined;
	const held = holding && byItself !== null ? byItself.ask : null;

	// The top ask that needs the person on the side the list shows opens by itself, or, with none there,
	// the top one on the other side, so nothing that needs them waits behind whose asks.
	const focused = drawn
		? (focusOf(awake, picked ?? held, now) ?? focusOf(awakeAll, null, now))
		: null;

	if (!holding && shownByItself !== null) {
		setShownByItself(null);
	} else if (holding && held === null && focused !== null) {
		setShownByItself({ client, ask: focused, entered: false });
	}

	// Whose asks follows the ask that opens, from a notification, a link or by itself, to the side
	// that holds it, so the ask on screen is in the list beside it. Only as another opens: the person
	// can still look at the other side with it on screen.
	const opened = picked ?? held;
	const openedKey = opened === null ? null : askKey(opened);
	const openedSide = opened === null || me === undefined ? null : sideOf(opened, me);
	useLayoutEffect(() => {
		if (choosing && openedSide !== null) {
			setFilter(openedSide);
		}
	}, [choosing, openedKey, openedSide, setFilter]);

	// Search in the list's place: where it last started from (each start draws it afresh), the words
	// it searched for last, and the ask the person opened from its results.
	const [search, setSearch] = useState<{
		readonly from: SearchFrom;
		readonly run: number;
		readonly query: string;
		readonly opened: string | null;
	} | null>(null);

	// Whether the person is in search. A window that becomes a phone's then keeps to it, whatever stands
	// beside it: an ask, or a page of the host's, until they open another or go into the one on screen.
	const [seeking, setSeeking] = useState(false);
	const [soughtBeside, setSoughtBeside] = useState(openedKey);

	// Another ask opened some other way, as by the browser's own way back, shows as well.
	if (soughtBeside !== openedKey) {
		setSoughtBeside(openedKey);
		setSeeking(false);
	}

	const isSought = search !== null && seeking;

	// The list marks the ask on screen, by its key: on a phone, only one the person opened.
	const markedAsk = wide ? focused : drawn ? opened : null;
	const marked = markedAsk === null ? null : askKey(markedAsk);
	// On a phone the list takes the screen until something is open beside it.
	// On a wide screen it already says which of the two a phone's would show: the page's styles follow the
	// window at once, before this is drawn again, and what they hide for a moment loses the focus.
	const listShown = isSought || (picked === null && drawn && !(held !== null && isEntered));
	// What needs the person: "Needs you", which a reply, or an ask leaving the feeds, moves them on to.
	const yours = awake.open.filter((ask) => needsMe(ask, now));

	// An ask the person opened stays open, whichever asks the list shows; one the lists don't hold,
	// archived, found by a search or linked to, is loaded by its owner and id. One that left the feeds
	// while open, and that Loopback then has none of for them, as when its owner stops sharing it,
	// moves them on as a reply does: to the next ask that needs them, or the list. Only a link to an
	// ask the inbox never held says it is gone.
	const {
		ask: selected,
		missing,
		loading,
		failure,
		tell,
	} = useAskFor(focused, (left) => {
		setShownByItself(null);
		onSelect(nextAfter(yours, left));
	});

	const [chosen, resize] = useSidebarWidth();
	// The list gives way to the ask in a narrow window, down to its own narrowest.
	const room = useWidthOf(root);
	const roomy = listWidthIn(SIDEBAR.max, room);
	const width = Math.min(chosen, roomy);
	const [folded, toggleFolded] = useSidebarCollapsed();
	// How many things open beside the list ask it to fold to its rail (`useRailWhile`): a review with
	// its comments in a column of their own.
	const [asking, setAsking] = useState(0);

	const askRail = useCallback(() => {
		setAsking((count) => count + 1);

		return () => setAsking((count) => count - 1);
	}, []);

	const asked = asking > 0;
	// Whether the person opened the list out while it was asked to fold: it stays open for as long as
	// it is asked, and the next ask folds it again.
	const [openedOut, setOpenedOut] = useState(false);

	if (openedOut && !asked) {
		setOpenedOut(false);
	}

	const start = useCallback(
		(from: SearchFrom = {}) =>
			setSearch((was) => ({
				from,
				run: (was?.run ?? 0) + 1,
				query: from.query ?? "",
				opened: null,
			})),
		[],
	);

	const close = useCallback(() => setSearch(null), []);

	const setQuery = useCallback(
		(query: string) => setSearch((was) => (was === null ? was : { ...was, query })),
		[],
	);

	const setOpened = useCallback(
		(ask: Ask) => {
			setSearch((was) => (was === null ? was : { ...was, opened: askKey(ask) }));
			tell(ask);
		},
		[tell],
	);

	// Another workspace, as the host hands over another client, starts without the last one's search:
	// its words, filter and projects were the last workspace's.
	const [searchedIn, setSearchedIn] = useState(client);

	if (searchedIn !== client) {
		setSearchedIn(client);
		setSearch(null);
		setOpenedOut(false);
	}

	const searching = search !== null;
	// Only a wide screen has room for a rail beside the ask; a phone always shows the list in full.
	const folds = wide && (folded || (asked && !openedOut));
	// Search takes the list's place, so it opens the list out from its rail while it is open, the
	// person's own fold and a review's ask for the rail kept for when it closes.
	const rail = folds && !searching;
	// The update, an inbox that has stopped and a failed whoami are the list's while the list is drawn
	// in full; otherwise each is marked on the rail or in a phone's bar, and drawn above what is open.
	// The update reloads by itself wherever it is (`useReloadWhenRequired`). The page asks Loopback
	// again which code serves it as it comes back into view, focused or online (`useRecheckOnReturn`),
	// and follows an inbox that has stopped again then too (`useFollowAgainOnReturn`).
	useReloadWhenRequired();
	useRecheckOnReturn();
	useFollowAgainOnReturn();
	const inList = !rail && (wide || listShown);

	// Try again goes once the ask is there, whoever asked for it, and the focus would go with it to
	// nothing: it goes to the heading of what came in its place, unless the person has put it elsewhere
	// or opened another ask meanwhile. A click in Safari gives a button no focus, so a press counts too.
	const openKey = focused === null ? null : askKey(focused);
	const pressedRef = useRef<string | null>(null);
	const leftRef = useRef<string | null>(null);
	const trying = failure?.trying ?? false;
	const failed = failure !== undefined;

	const tryRef = useCallback(
		(button: HTMLButtonElement) => () => {
			leftRef.current = button === document.activeElement ? openKey : null;
		},
		[openKey],
	);

	useEffect(() => {
		if (trying) {
			pressedRef.current = openKey;

			return;
		}

		const wasOnIt = [pressedRef.current, leftRef.current].includes(openKey);
		pressedRef.current = null;
		leftRef.current = null;

		if (openKey !== null && wasOnIt && !failed && document.activeElement === document.body) {
			focusHeading(besideRef.current);
		}
	}, [trying, failed, openKey]);

	// Over an ask that Loopback couldn't give again: it stays on screen as it last was.
	const notAgain =
		selected === undefined || failure === undefined ? null : (
			<NotLoadedAgain failure={failure} tryRef={tryRef} />
		);

	// Above what is open on a wide screen: the host's notice, then whatever the list can't show, and what
	// is said of the ask itself, each in its lane as wide as the card, unless what is open takes them
	// (`useNoticesTaken`).
	const notices: ReadonlyArray<Notice> = [
		...(banner === undefined || !wide ? [] : [{ key: "host", node: banner }]),
		...(inList || !wide
			? []
			: [
					{ key: "update", node: <UpdateBanner /> },
					{ key: "stopped", node: <StoppedBanner /> },
					{ key: "whoami", node: <WhoamiFailed /> },
				]),
		...(wide && notAgain !== null ? [{ key: "again", node: notAgain }] : []),
	];

	const [noticesTaken, setNoticesTaken] = useState(0);

	const takeNotices = useCallback(() => {
		setNoticesTaken((count) => count + 1);

		return () => setNoticesTaken((count) => count - 1);
	}, []);

	const above =
		noticesTaken > 0 ? null : notices.map(({ key, node }) => <Lane key={key}>{node}</Lane>);

	// Whether the fold's button had the focus as it was pressed.
	const foldHadFocus = useRef(false);

	// Folding and opening out the list: the person's own fold, kept, unless the list is folded only
	// because it was asked to be, which they open out for as long as it is asked. Folding while search
	// is open closes it, and folds the list where closing it doesn't.
	const toggle = () => {
		const list = root.current;
		foldHadFocus.current =
			list !== null && list.querySelector("[data-fold-list]") === list.ownerDocument.activeElement;

		if (searching) {
			close();

			if (folds) {
				return;
			}
		}

		if (!asked) {
			toggleFolded();
		} else if (folds) {
			setOpenedOut(true);

			if (folded) {
				toggleFolded();
			}
		} else {
			setOpenedOut(false);
		}
	};

	// A host draws another header on the rail than in full, and the button pressed goes with it: the
	// focus goes on to the one that takes its place.
	useLayoutEffect(() => {
		if (foldHadFocus.current) {
			foldHadFocus.current = false;
			root.current?.querySelector<HTMLElement>("[data-fold-list]")?.focus();
		}
	}, [rail]);

	const searchState: SearchState = {
		open: searching,
		start,
		close,
		from: search?.from ?? {},
		query: search?.query ?? "",
		setQuery,
		opened: search?.opened ?? null,
		setOpened,
		shown: selected,
	};

	// The host's selection, as of the last view the person saw, by its key: `null` with nothing
	// picked, and `undefined` under the host's cover, which no reply moves on. A reply reads it as it
	// lands, which can be well after the view that sent it.
	const choice = covered ? undefined : picked === null ? null : askKey(picked);
	const selection = useRef(choice);
	// The ask a reply has just moved the person on from, until the focus has moved on too.
	const movedOn = useRef<string | null>(null);
	useLayoutEffect(() => {
		selection.current = choice;
	}, [choice]);

	// What a screen reader says as the page goes on by itself from an ask answered elsewhere: how it was
	// answered, and what is in front now. Nothing once the person moves on themselves.
	const [wentOn, setWentOn] = useState("");

	/** Keeps an ask the person's move took off the screen from opening by itself before the feeds hear. */
	const leave = (ask: Ask) =>
		setMoved((was) => [
			...was.filter((move) => move.key !== askKey(ask)),
			{ key: askKey(ask), at: ask.updatedAt },
		]);

	// Once an ask is answered, open whatever else needs the person; with nothing left, clear the
	// view so it shows that everything is done rather than the ask just answered. Only while the
	// host's selection is still the one the reply was sent from: a reply that lands after the person
	// moved on, to another ask or back to the list, never moves them. With nothing picked, the
	// selection stays unset while the next ask opens by itself, and the host is moved on to it.
	const advance = (
		answered: Ask,
		sentFrom: string | null | undefined,
		queue: ReadonlyArray<Ask> = yours,
	) => {
		if (selection.current === sentFrom) {
			movedOn.current = askKey(answered);
			setWentOn("");
			setShownByItself(null);
			leave(answered);
			onSelect(nextAfter(queue, answered));
		}
	};

	// The feeds have taken it out of those that need the person by then: what comes next is what stood
	// after it.
	useAnsweredElsewhere(selected, openedKey, yours, (answered, at, how) => {
		const key = askKey(answered);
		const rest = yours.filter((ask) => askKey(ask) !== key);
		const queue = [...rest.slice(0, at), answered, ...rest.slice(at)];
		const next = nextAfter(queue, answered) ?? focusOf(awakeAll, null, now);
		const front = awakeAll.open.find((ask) => next !== null && askKey(ask) === askKey(next));
		advance(answered, choice, queue);
		setWentOn(`${how} ${front === undefined ? "All done." : `Next: ${headline(front)}`}`);
	});

	// As a reply moves the person on, the button they pressed goes, and the focus with it: it goes to the
	// heading of what stands there now, which a screen reader reads out. Whoever has put the focus
	// somewhere else meanwhile keeps it.
	useLayoutEffect(() => {
		const from = movedOn.current;

		if (from === null || (selected !== undefined && askKey(selected) === from)) {
			return;
		}

		const isLost = document.activeElement === null || document.activeElement === document.body;

		// Until the next ask has loaded there is no heading yet.
		if (!isLost || focusHeading(besideRef.current) || focusHeading(root.current)) {
			movedOn.current = null;
		}
	});

	// Once the person put the ask on screen away, snoozed or archived, back to the inbox's home through
	// the host, as the phone's way back goes: on a phone the list; on a wide screen the list, with whatever
	// else needs them opened by itself, or All done. The ask that opened by itself is let go, so the home
	// opens afresh. Only while the host's selection is still the one the move was sent from, as a reply
	// moves on: one that lands after the person moved on never moves them.
	const home = (ask: Ask, sentFrom: string | null | undefined) => {
		if (selection.current === sentFrom) {
			setShownByItself(null);
			leave(ask);
			onSelect(null);
		}
	};

	/** The host's own move to another ask, or to the list, which lets go of the one that opened by itself. */
	const select = (ask: AskRef | null) => {
		setSeeking(false);
		setWentOn("");

		if (ask === null) {
			setShownByItself(null);
		} else {
			// On a phone it opens where the list was, under the finger that picked it.
			presses?.arrived("ask");
		}

		onSelect(ask);
	};

	/** The person is in the list's place: in search, if that has it. */
	const seek = () => setSeeking(search !== null);

	const enter = () => {
		setSeeking(false);

		if (held !== null && !isEntered) {
			setShownByItself({ client, ask: held, entered: true });
		}
	};

	const theirsFold = useTheirsOpen();
	// All done only once nothing needs the person on either side of whose asks.
	const allDone = inbox.status === "live" && !awakeAll.open.some((ask) => needsMe(ask, now));
	// On a phone search takes the whole screen, with Cancel as its way back, as ESD-0 draws it.
	const fullScreen = searching && !wide;

	// The ask open beside the list marks the words search looked for while it is the one the person
	// opened from the results, as EJ6-0 bolds them; the marks go when search closes.
	const hits =
		search === null || selected === undefined || search.opened !== askKey(selected)
			? null
			: queryWords(search.query);

	const list =
		inbox.status === "connecting" ? (
			<div className="flex justify-center p-8">
				<Loader />
			</div>
		) : rail ? (
			<AskRail inbox={inbox} selected={marked} />
		) : inbox.open.length === 0 && inbox.recent.length === 0 ? (
			// One that has stopped can't say that nothing was asked: its notice stands alone.
			inbox.status === "stopped" ? null : empty === undefined ? (
				<EmptyState
					icon={<Tray size={44} weight="duotone" />}
					title="Nothing yet"
					description={
						inbox === everything
							? "When an agent asks you something, it appears here."
							: "When one of your agents asks something, it appears here."
					}
				/>
			) : wide ? (
				empty.list
			) : (
				empty.main
			)
		) : (
			<AskList inbox={inbox} selected={marked} theirs={theirsFold} />
		);

	return (
		<WallsContext value={walls}>
			<NavigationContext value={{ selected: picked, onSelect: select, hrefFor }}>
				<RailContext value={askRail}>
					<RootContext value={root}>
						<SidebarContext value={{ collapsed: rail, foldable: wide, toggle }}>
							<SearchContext value={searchState}>
								<AskRoom
									value={
										wide && room !== null ? room - CANVAS_AROUND - (rail ? RAIL : width) : null
									}
								>
									{/*
									 * A diagram's stage (`[data-stage]`, diagram mode) is everything right of the
									 * list, from its edge to 12 from the right, as the list starts 12 from the left:
									 * so its rail and its drawing sit where the boards put them, and its dock is as
									 * wide as they draw it.
									 */}
									<div
										ref={root}
										className="relative flex h-full min-h-0 flex-1 bg-kumo-canvas md:canvas-dots md:gap-4 md:pr-4 md:pl-3 md:has-[[data-stage]]:gap-0 md:has-[[data-stage]]:pr-3"
									>
										<div aria-live="polite" className="sr-only">
											{wentOn}
										</div>
										<div
											className={`relative min-h-0 w-full md:flex md:w-auto md:shrink-0 md:py-3 ${
												listShown ? "flex" : "hidden"
											}`}
											onFocus={seek}
											onInput={seek}
										>
											{/* `relative`, so that it holds its hidden labels too: past it, they make the page scroll. */}
											<aside
												style={sidebarStyle(width)}
												className={`relative flex min-h-0 w-full flex-col overflow-hidden py-3 short:overflow-y-auto md:surface-card ${
													rail
														? "items-center px-3 [scrollbar-width:none] md:w-[72px]"
														: "px-2 md:w-(--sidebar)"
												}`}
											>
												{/*
												 * The host's header stays mounted while search has a phone's screen, only hidden:
												 * what it runs, the tab's count and notifications (`useAttention`), keeps running.
												 */}
												{header === undefined ? null : (
													<div className="shrink-0" hidden={fullScreen}>
														{header}
													</div>
												)}
												{banner === undefined || wide || fullScreen ? null : (
													<div className="shrink-0 px-1 pt-4 empty:hidden">{banner}</div>
												)}
												{rail ? <RailDivider /> : null}
												{rail ? (
													// What the list can't show, marked, set apart from the asks under it.
													<div className="flex shrink-0 flex-col items-center has-[>div:empty]:hidden">
														<div className="flex flex-col items-center gap-1">
															<UpdateMark place="rail" />
															<StoppedMark place="rail" />
															<WhoamiMark place="rail" />
														</div>
														<RailDivider />
													</div>
												) : inList ? (
													// Inside the list's padding, as wide as what it leaves.
													<div className="flex shrink-0 flex-col gap-2 p-2 empty:hidden">
														<UpdateBanner />
														<StoppedBanner />
														<WhoamiFailed />
													</div>
												) : null}
												{search !== null ? (
													<SearchPanel key={search.run} />
												) : choosing ? (
													<div
														className={`shrink-0 ${rail ? "flex w-full flex-col items-center" : "pt-3"}`}
													>
														<Switch legend="Whose asks" track={rail ? "stacked" : "full"}>
															<SwitchChoice
																on={filter === "mine"}
																onClick={() => setFilter("mine")}
																count={needing("mine")}
																icon={rail ? <User size={16} aria-hidden /> : undefined}
																iconOnly={rail}
															>
																My agents
															</SwitchChoice>
															<SwitchChoice
																on={filter === "others"}
																onClick={() => setFilter("others")}
																count={needing("others")}
																icon={rail ? <Users size={16} aria-hidden /> : undefined}
																iconOnly={rail}
															>
																Team agents
															</SwitchChoice>
														</Switch>
														{rail ? <RailDivider /> : null}
													</div>
												) : null}
												{search !== null ? null : (
													<div
														// In a short window the list scrolls whole, header and footer with it,
														// rather than between them in what little room they leave.
														className={`min-h-0 flex-1 overflow-y-auto short:flex-none short:overflow-visible ${
															rail ? "-mx-3 px-3 [scrollbar-width:none]" : "pt-6"
														}`}
													>
														{list}
													</div>
												)}
												{fullScreen ? null : (
													<div className={`shrink-0 ${rail ? "pt-1" : "pt-3"}`}>{footer}</div>
												)}
											</aside>
											{wide && !rail ? (
												<ResizeHandle
													label="Resize the inbox list"
													edge="right"
													width={width}
													min={SIDEBAR.min}
													max={roomy}
													onResize={(next) => resize(resizedTo(chosen, next, roomy))}
													onReset={() => resize(SIDEBAR.initial)}
												/>
											) : null}
										</div>
										<main
											ref={besideRef}
											onFocus={enter}
											className={`min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable] has-[[data-beside]]:[scrollbar-gutter:auto] md:flex ${listShown ? "hidden" : "flex"}`}
										>
											{above}
											{wide || inList ? null : (
												<div className="flex shrink-0 flex-col gap-2 px-5 pt-3 pb-2 empty:hidden">
													<UpdateBanner />
													<StoppedBanner />
													<WhoamiFailed />
													{notAgain}
												</div>
											)}
											{main !== undefined ? (
												main
											) : covered ? (
												cover
											) : selected !== undefined ? (
												<HitsContext value={hits === null || hits.size === 0 ? null : hits}>
													<TellAsk value={tell}>
														<PutAway value={() => home(selected, choice)}>
															<AboveContext
																value={{ notices, take: takeNotices, taken: noticesTaken > 0 }}
															>
																<AskDetail
																	ask={selected}
																	onReplied={() => advance(selected, choice)}
																/>
															</AboveContext>
														</PutAway>
													</TellAsk>
												</HitsContext>
											) : missing ? (
												<InsteadOfAsk>
													<EmptyState title="This thread is gone" />
												</InsteadOfAsk>
											) : failure !== undefined ? (
												<InsteadOfAsk>
													<EmptyState
														title="This thread didn't load"
														description={<WhyUnfetched failure={failure} />}
													>
														<button
															ref={tryRef}
															type="button"
															onClick={failure.tryAgain}
															className={`mt-2 min-h-11 max-w-full rounded-[10px] px-4 text-[15px] leading-[22px] transition-colors ${buttonTone.secondary}`}
														>
															Try again
														</button>
													</EmptyState>
												</InsteadOfAsk>
											) : loading ? (
												<InsteadOfAsk>
													<div className="flex flex-1 justify-center p-8">
														<Loader />
													</div>
												</InsteadOfAsk>
											) : allDone && empty !== undefined && wide ? (
												<div className="flex min-h-0 flex-1">{empty.main}</div>
											) : (
												<div className="hidden flex-1 items-center justify-center pb-24 md:flex">
													{allDone ? (
														<EmptyState
															icon={<CheckCircle size={48} weight="duotone" />}
															title="All done"
															description="Nothing needs you right now. When an agent asks, it appears here."
														/>
													) : null}
												</div>
											)}
										</main>
									</div>
								</AskRoom>
							</SearchContext>
						</SidebarContext>
					</RootContext>
				</RailContext>
			</NavigationContext>
		</WallsContext>
	);
}

/** Says that an ask on screen couldn't be loaded again, and why: it is shown as it was before. */
function NotLoadedAgain({
	failure,
	tryRef,
}: {
	readonly failure: Unfetched;
	readonly tryRef: Ref<HTMLButtonElement>;
}) {
	return (
		<NoticeBanner
			tone="danger"
			icon={<WarningCircle />}
			title="This thread didn't load again"
			description={<WhyUnfetched failure={failure} before="You see it as it was before. " />}
			move="Try again"
			onMove={failure.tryAgain}
			moveRef={tryRef}
		/>
	);
}

/**
 * Why an ask didn't load, after `before`, and what came of Try again: for everyone to read and for a
 * screen reader to say as it changes, as nothing else on the page does where it fails once more. From
 * the start it is as high as the most it may come to say, so Try again stays under the finger.
 */
function WhyUnfetched({
	failure: { why, trying, stillFailed },
	before = "",
}: {
	readonly failure: Unfetched;
	readonly before?: string;
}) {
	const unreached = `Loopback ${stillFailed ? "still " : ""}couldn't be reached.`;
	const came = trying ? ` ${TRYING}` : stillFailed && why !== null ? ` ${STILL}` : "";
	const most = why === null ? `Loopback still couldn't be reached. ${TRYING}` : `${why} ${STILL}`;

	return (
		<span
			data-most={`${before}${most}`}
			className="max-md:grid max-md:*:[grid-area:1/1] max-md:after:invisible max-md:after:[grid-area:1/1] max-md:after:content-[attr(data-most)]"
		>
			<span>
				{before}
				<span role="status">
					{why ?? unreached}
					{came}
				</span>
			</span>
		</span>
	);
}

const TRYING = "Trying again.";
const STILL = "It still didn't load.";

/**
 * What stands where an ask would be while it loads, or once it can't be shown: on a phone, under the
 * way back to the list that an ask's own view has (`PhoneBar`), as the phone's list is out of sight.
 */
function InsteadOfAsk({ children }: { readonly children: ReactNode }) {
	const wide = useWide();

	if (wide) {
		return children;
	}

	return (
		<div className="flex w-full flex-1 flex-col px-5">
			<PhoneBar />
			{children}
		</div>
	);
}

/** A calm, centred message where there is nothing to act on. */
function EmptyState({
	icon,
	title,
	description,
	children,
}: {
	readonly icon?: ReactNode;
	readonly title: string;
	readonly description?: ReactNode;
	/** What the person can do about it. */
	readonly children?: ReactNode;
}) {
	return (
		<div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-12 text-center">
			{icon === undefined ? null : <span className="text-kumo-default">{icon}</span>}
			<h2 className="pt-2 text-[28px] leading-[34px] font-bold tracking-[-0.02em] text-kumo-strong">
				{title}
			</h2>
			{description === undefined ? null : (
				<p className="text-[17px] leading-[26px] text-kumo-subtle">{description}</p>
			)}
			{children}
		</div>
	);
}
