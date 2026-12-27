import { allowsCall } from "@loopbacktools/client";
import type { Reply } from "@loopbacktools/client";
import { use, useMemo, useRef, useState } from "react";
import type { ReactNode, RefCallback } from "react";
import { editedAt, endingOf, isDiagramReview, isPermission, isPlan, lastChange } from "./asks.ts";
import type { KnownAsk } from "./asks.ts";
import { ShownAsk, useNoticesTaken } from "./context.tsx";
import { Avatars } from "./diagram/presence.tsx";
import { YesStays } from "./dock.tsx";
import { ago, useNow, useWide } from "./hooks.ts";
import { MovesPlace } from "./moves-place.tsx";
import { asker, useMe, useSharee, whoIs } from "./people.tsx";
import { useHere } from "./room/presence.ts";
import { SharedWith } from "./share.tsx";
import { DOCK, OURS, scrollersOver, useLaidOut } from "./sight.ts";
import { PhoneBar, useSheetWidth } from "./sheet.tsx";
import { stampLabel, whenLabel } from "./time.ts";
import { Characters } from "./unseen.tsx";
import { useWaiting, WaitingDot } from "./waiting.tsx";

/** The least of an ask its docked reply leaves to read, in pixels: a few lines of it. */
const LEAST_ROOM = 96;

/**
 * Whether what stays on screen over an ask, `stays` pixels high in all, leaves no room to read it in a
 * window `height` high: then it goes along with the page instead.
 */
export const leavesNoRoom = (height: number, stays: number): boolean =>
	height > 0 && height - stays < LEAST_ROOM;

/**
 * Whether the reply rests at the end of the ask, for docked it would leave no room to read it in: a
 * box grown long in a low window, or at a large text size. Takes the dock's element, and tells what
 * has the focus as that changes, or the size of the window it is read in.
 */
const useRests = (
	wide: boolean,
	beside: boolean,
): readonly [boolean, RefCallback<HTMLDivElement>] => {
	const [rests, setRests] = useState(false);
	const [size, setSize] = useState("");
	useLaidOut(`${rests} ${wide} ${size}`);

	// A dock outlives a change of layout, in which another part of the page may scroll it: it is
	// measured afresh in each.
	const dock = useMemo(
		() => (element: HTMLDivElement | null) => {
			const scroller = element === null ? undefined : scrollersOver(element).at(-1);

			if (element === null || scroller === undefined) {
				return undefined;
			}

			const measure = () => {
				const bar = scroller.querySelector("[data-phone-bar]")?.getBoundingClientRect().height ?? 0;
				setRests(leavesNoRoom(scroller.clientHeight, bar + element.offsetHeight));
				setSize(`${scroller.offsetWidth} ${scroller.clientHeight}`);
			};

			const observer = new ResizeObserver(measure);
			observer.observe(element);
			observer.observe(scroller);

			return () => observer.disconnect();
		},
		// oxlint-disable-next-line react/exhaustive-deps -- a new ref for each layout, as said above
		[wide, beside],
	);

	return [rests, dock];
};

/**
 * Where an ask is read. On a wide screen, a card on the canvas, 960 wide beside the list and beside
 * its rail alike, with the reply docked over the bottom of the screen at the card's width and
 * aligned with it: it rides 12px off the bottom, as the rail does, while the ask scrolls under it,
 * and rests below the card once the ask ends. On a phone, the full width, with the phone's bar at
 * the top and the reply's dock at the bottom, over a fade. In a window too short for a docked reply
 * to leave room to read, as a desktop browser zoomed to 200% or more makes it (`short`), the reply
 * rests at the end of the ask instead, on either, as it does wherever it has grown to leave none
 * (`useRests`).
 *
 * `aside` is a column of the ask's own on a wide screen: 360 wide on the right by default, as wide
 * as the person drags it (`CommentsColumn`), as tall as the screen, with the card beside it still
 * 960 and scrolling under its dock on its own, as A48-0 lays a review's comments out. A phone has no
 * room for one. Both layouts are the same elements, drawn otherwise: a phone turned on its side or a
 * page zoomed goes from one to the other, and whoever was writing is still in the same field. With a column beside it, what the inbox draws above what is open (the host's notice,
 * the update, a failed whoami) is drawn over the card, as wide as it, in the card's column
 * (`useNoticesTaken`).
 */
export function Frame({
	dock,
	aside,
	over = false,
	children,
}: {
	/** The reply, docked at the bottom of the screen. A closed ask has none. */
	readonly dock?: ReactNode;
	/** Beside the card, on the right, on a wide screen: a review's comments. */
	readonly aside?: ReactNode;
	/** Whether `aside` is drawn over the card, which is out of reach until it closes. */
	readonly over?: boolean;
	readonly children: ReactNode;
}) {
	const wide = useWide();
	const width = useSheetWidth();
	const shown = use(ShownAsk);
	const here = useHere();
	const beside = aside !== undefined && !over;
	const notices = useNoticesTaken(beside);
	const [rests, docked] = useRests(wide, beside);
	const sheet = useRef<HTMLDivElement | null>(null);

	return (
		// The card scrolls in its own column, so the comments beside it stay where they are.
		<div className={beside ? "flex min-h-0 flex-1 gap-3" : "contents"}>
			<div
				inert={over}
				className={beside ? "flex min-w-0 flex-1 flex-col overflow-y-auto" : "contents"}
			>
				<div
					ref={sheet}
					className={
						wide
							? "flex flex-1 flex-col items-center pt-3 pb-3"
							: "mx-auto flex w-full flex-1 flex-col px-5"
					}
				>
					{wide ? (
						notices.map(({ key, node }) => (
							<div key={key} {...{ [OURS]: "" }} className={`w-full ${width} pb-3 empty:hidden`}>
								{node}
							</div>
						))
					) : (
						<PhoneBar
							{...(shown === null
								? {}
								: {
										end:
											shown.status === "closed" ? (
												<SharedWith ask={shown} />
											) : (
												<>
													{here === null ? null : <Avatars seen={here} bare />}
													<MovesPlace />
												</>
											),
									})}
						/>
					)}
					<article
						className={
							wide
								? `surface-card flex w-full ${width} flex-col px-10 pt-9 pb-10`
								: "flex flex-col pb-6"
						}
					>
						{children}
					</article>
					{dock === undefined ? null : (
						<>
							<YesStays around={sheet} on={`${rests}`} />
							<div aria-hidden className={wide ? "min-h-6 flex-1" : "hidden"} />
							<div
								ref={docked}
								{...{ [DOCK]: "" }}
								data-rests={rests ? "" : undefined}
								className={
									wide
										? `group/place ${rests ? "" : "sticky bottom-3"} z-10 w-full short:static ${width}`
										: `group/place ${rests ? "" : "sticky bottom-0"} z-10 mt-auto bg-linear-to-b from-transparent via-kumo-canvas/90 via-40% to-kumo-canvas pt-8 pb-[max(env(safe-area-inset-bottom),24px)] max-[10rem]:-mx-3 short:static short:pt-2`
								}
							>
								{dock}
							</div>
						</>
					)}
				</div>
			</div>
			{aside === undefined ? null : (
				<div {...{ [OURS]: "" }} className={beside ? "flex min-h-0 shrink-0 py-3" : "contents"}>
					{aside}
				</div>
			)}
		</div>
	);
}

/**
 * The ask, at the size of a headline: a short question or a title reads as the page's heading. A
 * question long enough to be a paragraph is set smaller (`kinds/question.tsx`).
 */
export const HEADLINE =
	"text-[24px] leading-[30px] font-bold tracking-[-0.02em] text-kumo-strong [--prose-leading:30px] md:text-[34px] md:leading-[42px] md:tracking-[-0.025em] md:[--prose-leading:42px]";

/**
 * What an action or an update is about, at the size of a headline: 34/42 on a wide screen as every
 * card's title, and 26/32 on a phone, as C8S-0 and CL3-0 set it.
 */
export const TITLE =
	"text-[26px] leading-8 font-bold tracking-[-0.02em] text-kumo-strong md:text-[34px] md:leading-[42px] md:tracking-[-0.025em]";

/**
 * A closed ask's headline and title: as an open ask's, but tracked -0.02em on a wide screen, as DXI-0
 * and E40-0 set them, where the open asks' boards set -0.025em.
 */
export const CLOSED_HEADLINE =
	"text-[24px] leading-[30px] font-bold tracking-[-0.02em] text-kumo-strong [--prose-leading:30px] md:text-[34px] md:leading-[42px] md:tracking-[-0.02em] md:[--prose-leading:42px]";

export const CLOSED_TITLE =
	"text-[26px] leading-8 font-bold tracking-[-0.02em] text-kumo-strong md:text-[34px] md:leading-[42px] md:tracking-[-0.02em]";

/**
 * What the agent did, in the words the card's header uses: "asked", "asked for permission",
 * "finished a plan"; a review of one diagram, "proposed this", as 4IX-0 and d1 to d4 say it.
 */
export const verbOf = (ask: KnownAsk): string => {
	switch (ask.kind) {
		case "question":
			return isPermission(ask) ? "asked for permission" : "asked";
		case "review":
			return isPlan(ask)
				? "finished a plan"
				: isDiagramReview(ask)
					? "proposed this"
					: "asked for a review";
		case "action":
			return "asked you to do something";
		case "update":
			return "sent an update";
	}
};

/**
 * Which round of a review is shown, from the second on, as B6C-0 counts them: its version. A plan
 * says what it is in its own words.
 */
const roundOf = (ask: KnownAsk): number | undefined =>
	ask.kind === "review" && !isPlan(ask) && ask.version > 1 ? ask.version : undefined;

/**
 * Who asked, where, and when, as a sentence: "Claude Code in billing-api asked 2 min ago", or for a
 * review's later round, when the agent sent it, "Claude Code in billing-api sent round 2, 2 min ago".
 * An update the agent has edited since says when, as CH3-0 does: "sent an update 14 min ago, edited
 * just now". A phone says it shorter: "Claude Code in billing-api · 2 min ago", and for a plan, what
 * it is, as DDL-0 does: "Claude Code in billing-api · finished a plan". A closed ask says when it was
 * asked as a time or a day, as DXI-0 and E40-0 do: "asked at 14:02", "asked for a review yesterday",
 * "asked on 12 Nov".
 */
function AskedBy({
	ask,
	now,
	phone,
}: {
	readonly ask: KnownAsk;
	readonly now: number;
	readonly phone: boolean;
}) {
	const me = useMe();
	const closed = ask.status === "closed";
	const round = closed ? undefined : roundOf(ask);

	const when = closed
		? stampLabel(ask.createdAt, new Date(now))
		: ago(round === undefined ? ask.createdAt : (lastChange(ask)?.at ?? ask.updatedAt), now);

	const said = closed
		? ` ${verbOf(ask)} ${whenLabel(ask.createdAt, new Date(now))}`
		: round === undefined
			? ` ${verbOf(ask)} ${when}`
			: ` sent round ${round}, ${when}`;

	const edited = editedAt(ask);

	return (
		<span className="text-[15px] leading-[22px] text-kumo-subtle">
			{asker(ask, me)}
			{ask.project === undefined ? null : (
				<>
					{" in "}
					{/* The project in the default colour, set apart from the grey around it, as the inbox
					    first named it: which project an ask is from shows at a glance, the list folded or not. */}
					<span className="font-semibold text-kumo-default">
						<Characters words={ask.project} />
					</span>
				</>
			)}
			{phone ? ` · ${isPlan(ask) ? verbOf(ask) : when}` : said}
			{edited === undefined ? null : (
				<>
					{", "}
					<span>edited {ago(edited, now)}</span>
				</>
			)}
		</span>
	);
}

/** The arrows of a change: on the Changed line, and on the Live chip of an update being edited. */
function Turning({ size, weight }: { readonly size: number; readonly weight: number }) {
	return (
		<svg aria-hidden width={size} height={size} viewBox="0 0 24 24" className="shrink-0">
			<path
				d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4"
				fill="none"
				stroke="currentColor"
				strokeWidth={weight}
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/**
 * That the agent is still editing an update, as CH3-0 marks a progress update: a quiet grey chip,
 * never the waiting orange.
 */
function LiveChip() {
	return (
		<span className="inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-[13px] bg-(--loopback-chip,#ffffff14) px-[9px] text-[14px] leading-5 font-medium text-(--loopback-body,#d4d4d8)">
			<Turning size={13} weight={2.2} />
			Live
		</span>
	);
}

/**
 * What the person did that closed an ask, as its header says it: "answered", "marked this done"; on
 * a permission prompt, "allowed this" or "denied this".
 */
const endedWith = (ask: KnownAsk, reply: Reply): string => {
	switch (reply.outcome) {
		case "answered":
			if (isPermission(ask)) {
				return allowsCall(reply) ? "allowed this" : "denied this";
			}

			return "answered";
		case "approved":
			return "approved";
		case "changes_requested":
			return "asked for changes";
		case "done":
			return "marked this done";
		case "cant_do":
			return "couldn't do this";
		case "read":
			return "read this";
		case "follow_up":
			return "asked back";
		case "dismissed":
			return "dismissed this";
		case "unknown":
			return "replied";
	}
};

/**
 * How a closed ask ended, and when, as DXI-0 and E40-0 say it beside who asked: a tick and "You
 * answered at 14:10", a barred circle and "You denied this at 14:10" on a permission prompt, or a
 * closed circle and "Closed by Claude Code at 09:12"; then, where the person
 * archived it, "Archived" in a quiet chip, as EJ6-0 marks it. Quiet greys, never a colour of its own.
 */
function Ended({ ask }: { readonly ask: KnownAsk }) {
	const now = useNow();
	const me = useMe();
	const ending = endingOf(ask);

	if (ending === null) {
		return null;
	}

	const when = whenLabel(ending.at, new Date(now));

	// A permission prompt denied is no success: it is marked with Deny's barred circle, as its
	// answer is under the call.
	const denied =
		ending.by === "person" &&
		ending.reply.outcome === "answered" &&
		isPermission(ask) &&
		!allowsCall(ending.reply);

	const ticked = ending.by === "person" && ending.reply.outcome !== "dismissed" && !denied;

	return (
		<span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
			<span className="inline-flex items-center gap-1.5 text-[15px] leading-[22px] font-semibold text-(--loopback-ended,#c4c4c8)">
				<svg
					aria-hidden
					width="16"
					height="16"
					viewBox="0 0 24 24"
					className="shrink-0 text-kumo-subtle"
				>
					{ticked ? (
						<path
							d="M5 12.5l4.5 4.5L19 7.5"
							fill="none"
							stroke="currentColor"
							strokeWidth="2.4"
							strokeLinecap="round"
							strokeLinejoin="round"
						/>
					) : denied ? (
						<>
							<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="2" />
							<path d="M6 18 18 6" fill="none" stroke="currentColor" strokeWidth="2" />
						</>
					) : (
						<>
							<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="2" />
							<path d="M8.5 12h7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
						</>
					)}
				</svg>
				{ending.by === "agent"
					? ending.server === true
						? `Closed ${when}`
						: `Closed by ${asker(ask, me)} ${when}`
					: `${whoIs(ending.who, me)} ${endedWith(ask, ending.reply)} ${when}`}
			</span>
			{ask.archivedAt === undefined ? null : (
				<span className="inline-flex h-[26px] shrink-0 items-center rounded-[13px] border border-(--loopback-header-edge,#ffffff26) px-2.5 text-[14px] leading-5 font-medium text-(--loopback-ended,#c4c4c8)">
					Archived
				</span>
			)}
		</span>
	);
}

/**
 * Whose move it is, in words. Orange only while an agent is blocked on the person, saying what blocks
 * it when the agent said; quiet once the move is the agent's; once the ask is closed, how it ended.
 */
function Status({ ask }: { readonly ask: KnownAsk }) {
	// Someone who can't decide it is told whose move it is, named, where the owner is told it is theirs;
	// what blocks the agent is said to both.
	const sharee = useSharee(ask);
	const waiting = useWaiting(ask);

	if (ask.status === "awaiting_human") {
		return waiting === null ? null : (
			<span className="inline-flex items-center gap-1.5 text-[15px] leading-[22px] font-semibold text-kumo-brand max-md:gap-2">
				<WaitingDot />
				{waiting.blocking === undefined ? (
					sharee === null ? (
						"Waiting for your answer"
					) : (
						`Waiting for ${sharee.owner}`
					)
				) : (
					<>
						Blocking: <Characters words={waiting.blocking} />
					</>
				)}
			</span>
		);
	}

	if (ask.status === "closed") {
		return <Ended ask={ask} />;
	}

	return (
		<span className="inline-flex items-center gap-1.5 text-[15px] leading-[22px] font-medium text-kumo-subtle">
			<WaitingDot tone="quiet" />
			Waiting on the agent
		</span>
	);
}

/**
 * The top of an ask's card: who asked, where and when, then whose move it is, with the card's own
 * actions at the far right: on a wide screen an open ask's Snooze first, as E8Q-0 draws it, and its
 * owner's Share after it, as EXI-0 does, or on a closed ask whom it was shared with (a phone has
 * these in the bar above, `Frame`), then `actions`.
 */
export function CardHeader({
	ask,
	actions,
}: {
	readonly ask: KnownAsk;
	/** Archive or Unarchive, a review's layout: at the far right, after Snooze. */
	readonly actions?: ReactNode;
}) {
	const now = useNow();
	const wide = useWide();
	const live = editedAt(ask) === undefined ? null : <LiveChip />;
	const open = ask.status !== "closed";
	const here = useHere();

	// Who is here, then Snooze and Share, 12 apart, as EXI-0 sets them.
	const moves = wide ? (
		<div className="flex shrink-0 items-center gap-3">
			{open ? (
				<>
					{here === null ? null : <Avatars seen={here} bare />}
					<MovesPlace />
				</>
			) : (
				<SharedWith ask={ask} />
			)}
		</div>
	) : null;

	const end =
		moves === null && actions === undefined ? null : (
			<div className="ml-auto flex max-w-full shrink-0 items-center gap-2">
				{moves}
				{actions}
			</div>
		);

	if (!wide) {
		// A phone has no room for both on one line: whose move it is goes under who asked.
		return (
			<div {...{ [OURS]: "" }} className="flex flex-col gap-1 pb-4">
				<div className="flex items-center gap-3">
					<AskedBy ask={ask} now={now} phone />
					{end}
				</div>
				{live === null ? (
					<Status ask={ask} />
				) : (
					<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
						<Status ask={ask} />
						{live}
					</div>
				)}
			</div>
		);
	}

	return (
		// What it says wraps in the room the actions leave, so they stay at the right of its first line,
		// while that room is enough to read in: in a narrower card the actions go under it.
		<div {...{ [OURS]: "" }} className="flex flex-wrap items-start gap-x-3 gap-y-1 pb-[18px]">
			<div className="flex min-h-9 min-w-[min(100%,320px)] flex-1 flex-wrap content-center items-center gap-x-3 gap-y-1 [overflow-wrap:anywhere]">
				<AskedBy ask={ask} now={now} phone={false} />
				<Status ask={ask} />
				{live}
			</div>
			{end}
		</div>
	);
}

/**
 * That the agent changed what the ask shows, and when: "Changed 3 min ago." What it said as it did,
 * and what the person said that it answered, stay in the thread in the order they were said, the
 * newest last (`Thread`), never pulled up here above what came before them. Nothing while the ask is
 * as the agent first sent it.
 */
export function ChangedLine({ ask }: { readonly ask: KnownAsk }) {
	const now = useNow();
	const change = lastChange(ask);

	if (change === undefined) {
		return null;
	}

	return (
		<div
			{...{ [OURS]: "" }}
			className="flex items-start gap-3 rounded-[10px] border border-(--loopback-field-edge,var(--color-kumo-hairline)) bg-(--loopback-note,var(--color-kumo-elevated)) px-4 py-3.5"
		>
			<span className="mt-[3px] flex shrink-0 text-(--loopback-ghost,var(--text-color-kumo-subtle))">
				<Turning size={20} weight={2} />
			</span>
			<p className="min-w-0 text-[16px] leading-[26px] font-semibold text-kumo-default">
				Changed {ago(change.at, now)}.
			</p>
		</div>
	);
}
