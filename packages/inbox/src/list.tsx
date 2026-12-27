import { Tooltip } from "@cloudflare/kumo";
import { isSnoozed } from "@loopbacktools/client";
import type { Ask, InboxState } from "@loopbacktools/client";
import {
	ChatCircle,
	ChatCircleDots,
	CheckSquare,
	Eye,
	Megaphone,
	Question,
	Shield,
	WarningCircle,
} from "@phosphor-icons/react";
import type { IconWeight } from "@phosphor-icons/react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Effect, Exit } from "effect";
import { Fragment, useState } from "react";
import type { ReactNode } from "react";
import {
	askKey,
	editedAt,
	headline,
	isDiagramReview,
	isPermission,
	outcomeOf,
	ownerOf,
	sectionsOf,
	waitsOnOthers,
} from "./asks.ts";
import { busyButton } from "./busy.ts";
import { AskLink, useClient, useSearch } from "./context.tsx";
import { Marked } from "./hits.tsx";
import { AgentWords } from "./people.tsx";
import { unloadedAtom } from "./state.ts";
import { Characters, markedText } from "./unseen.tsx";
import { useWaiting, WaitingDot } from "./waiting.tsx";
import { age, ago, useNow, useRecentOpen, useSnoozedOpen } from "./hooks.ts";
import type { useTheirsOpen } from "./hooks.ts";
import { untilLabel } from "./time.ts";
import { countTone } from "./tone.ts";

export function KindIcon({
	ask,
	size = 20,
	weight = "duotone",
}: {
	readonly ask: Ask;
	readonly size?: number;
	/** Duotone while the ask is open; a closed one's is drawn in outline. */
	readonly weight?: IconWeight;
}) {
	switch (ask.kind) {
		case "question":
			return isPermission(ask) ? (
				<Shield size={size} weight={weight} aria-label="Permission" />
			) : ask.status === "closed" ? (
				// A closed question is Paper's plain ChatCircle (DXI-0's Recent, EJ6-0's results); an open
				// one keeps its dots (EDG-0).
				<ChatCircle size={size} weight={weight} aria-label="Question" />
			) : (
				<ChatCircleDots size={size} weight={weight} aria-label="Question" />
			);
		case "review":
			return isDiagramReview(ask) ? (
				<FlowIcon size={size} weight={weight} />
			) : (
				<Eye size={size} weight={weight} aria-label="Review" />
			);
		case "action":
			return <CheckSquare size={size} weight={weight} aria-label="Action" />;
		case "update":
			return <Megaphone size={size} weight={weight} aria-label="Update" />;
		case "unknown":
			return <Question size={size} weight={weight} aria-label="Can't be shown" />;
	}
}

/**
 * A review of one Mermaid diagram (`isDiagramReview`), as board 1's list draws it where other reviews
 * have the eye (4ME-0): two boxes joined by an elbow. Filled faintly while the review is open, as a
 * duotone Phosphor glyph is, and in outline once it is closed.
 */
function FlowIcon({ size, weight }: { readonly size: number; readonly weight: IconWeight }) {
	const fill = weight === "duotone" ? { fill: "currentColor", fillOpacity: 0.2 } : { fill: "none" };

	return (
		<svg
			role="img"
			aria-label="Diagram"
			width={size}
			height={size}
			viewBox="0 0 24 24"
			stroke="currentColor"
			strokeWidth="1.8"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<rect x="3.5" y="3.5" width="7" height="7" rx="1.75" {...fill} />
			<rect x="13.5" y="13.5" width="7" height="7" rx="1.75" {...fill} />
			<path d="M7 10.5v4.75a1.75 1.75 0 0 0 1.75 1.75h4.75" fill="none" />
		</svg>
	);
}

/** The clock a snoozed ask is listed with, in place of its kind. */
function SnoozedIcon() {
	return (
		<svg
			role="img"
			aria-label="Snoozed"
			width="20"
			height="20"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.8"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M12 7.5V12l3 2" />
		</svg>
	);
}

/**
 * What a row or the rail says of an agent blocked on an ask: "Blocking" when it said what blocks it;
 * otherwise "Agent waiting" where it waits on the person reading, or "Waiting for {owner}" where it
 * waits on someone else (`waitsOnOthers`), as the card's header says it. `null` when no agent
 * waits, a paused ask's among them (`useWaiting`): only waiting is news.
 */
const useWaitingWords = (ask: Ask): string | null => {
	const waiting = useWaiting(ask);

	return waiting === null
		? null
		: waiting.blocking !== undefined
			? "Blocking"
			: waitsOnOthers(ask)
				? `Waiting for ${ownerOf(ask)}`
				: "Agent waiting";
};

/** That an agent is blocked on the ask right now, in the waiting orange (`useWaitingWords`). */
export function Waiting({ ask }: { readonly ask: Ask }) {
	const words = useWaitingWords(ask);

	if (words === null) {
		return null;
	}

	return (
		<span className="inline-flex max-w-full shrink-0 items-center gap-1.5 text-[15px] leading-[22px] font-semibold wrap-anywhere text-kumo-brand">
			<WaitingDot />
			{words}
		</span>
	);
}

/** The right of a row: how a closed ask ended, or that an agent is waiting. */
function Trailing({ ask }: { readonly ask: Ask }) {
	const outcome = outcomeOf(ask);

	if (outcome !== null) {
		return (
			<span className="max-w-full shrink-0 text-[15px] leading-[22px] wrap-anywhere text-kumo-subtle">
				{outcome}
			</span>
		);
	}

	return <Waiting ask={ask} />;
}

/**
 * How long ago an ask last moved: "14 min"; for a snoozed ask, when it wakes: "until Thu 09:00"; for
 * an update the agent is still editing, when it last did: "edited just now".
 */
const whenOf = (ask: Ask, now: number): string => {
	const edited = editedAt(ask);

	return isSnoozed(ask, now) && ask.snoozedUntil !== undefined
		? `until ${untilLabel(ask.snoozedUntil, new Date(now))}`
		: edited === undefined
			? age(ask.closedAt ?? ask.updatedAt, now)
			: `edited ${ago(edited, now)}`;
};

/**
 * Whose agent asked an ask that waits on someone else, as the boards name it: "Zane's agent".
 * `undefined` for any other ask: the person's own agents need no name.
 */
const bylineOf = (ask: Ask): string | undefined => {
	if (!waitsOnOthers(ask)) {
		return undefined;
	}

	const owner = ownerOf(ask);

	return `${owner.charAt(0).toUpperCase()}${owner.slice(1)}'s agent`;
};

/** Whose agent asked, where it is someone else's, where from and when, in words: "billing-api · 14 min". */
const metaOf = (ask: Ask, now: number): string =>
	[bylineOf(ask), ask.project, whenOf(ask, now)]
		.filter((part): part is string => part !== undefined)
		.join(" · ");

/** The dot between two of a row's pieces of meta, its spaces kept where a piece ends a box. */
function Dot() {
	return <span className="shrink-0 whitespace-pre"> · </span>;
}

/**
 * Where an ask is from and when, under its headline: "billing-api · 14 min", the project in the
 * body's colour and a weight above the grey of when, so which project it is from reads at a glance.
 * An ask that waits on someone else names whose agent asked first: "Zane's agent · billing-api · 2
 * min". One line, never broken: where the row can't hold it all, the project gives way, cut short
 * with an ellipsis and named whole in its title, so whose agent asked and when stay whole.
 */
function Meta({ ask, now }: { readonly ask: Ask; readonly now: number }) {
	const byline = bylineOf(ask);

	return (
		<span className="flex min-w-0 text-[15px] leading-[22px] whitespace-nowrap text-kumo-subtle tabular-nums">
			{byline === undefined ? null : (
				<>
					<span className="max-w-full min-w-0 shrink-0 truncate">{byline}</span>
					<Dot />
				</>
			)}
			{ask.project === undefined ? null : (
				<>
					<span
						title={markedText(ask.project)}
						className="min-w-0 truncate font-medium text-(--loopback-body)"
					>
						<Characters words={ask.project} />
					</span>
					<Dot />
				</>
			)}
			<span className="shrink-0">
				<Characters words={whenOf(ask, now)} />
			</span>
		</span>
	);
}

function Row({
	ask,
	selected,
	now,
}: {
	readonly ask: Ask;
	readonly selected: boolean;
	readonly now: number;
}) {
	const closed = ask.status === "closed";

	return (
		<AskLink
			ask={ask}
			aria-current={selected ? "page" : undefined}
			className={`flex gap-3 rounded-xl px-5 py-3.5 transition-colors ${
				selected ? "bg-(--loopback-row-on)" : "hover:bg-(--loopback-row-hover)"
			}`}
		>
			<span
				className={`flex h-[25px] w-5 shrink-0 items-center ${
					closed ? "text-kumo-subtle" : "text-(--loopback-body)"
				}`}
			>
				{isSnoozed(ask, now) ? (
					<SnoozedIcon />
				) : (
					<KindIcon ask={ask} weight={closed ? "regular" : "duotone"} />
				)}
			</span>
			<span className="flex min-w-0 flex-1 flex-col gap-1.5">
				<span
					className={`line-clamp-3 text-[17px] leading-[25px] [overflow-wrap:anywhere] ${
						closed && !selected ? "text-(--loopback-body)" : "text-kumo-default"
					} ${ask.status === "awaiting_human" ? "font-semibold" : ""}`}
				>
					<Marked text={headline(ask)} />
				</span>
				<AgentWords
					ask={ask}
					className="text-[15px] leading-[22px] text-kumo-subtle [overflow-wrap:anywhere]"
				/>
				{/* The meta and what it says of the agent share a line where they fit; where they
				    don't, the chip takes the line under the meta: two lines at most. */}
				<span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
					<Meta ask={ask} now={now} />
					<Trailing ask={ask} />
				</span>
			</span>
		</AskLink>
	);
}

const TITLE = "text-[20px] leading-7 font-bold tracking-[-0.01em] text-kumo-default";
const COUNT = `shrink-0 text-[20px] leading-7 ${countTone}`;

/** The fold of a section that opens and closes: down while open, right while closed. */
function Chevron({ open }: { readonly open: boolean }) {
	return (
		<svg
			aria-hidden
			width="20"
			height="20"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.25"
			strokeLinecap="round"
			strokeLinejoin="round"
			className="shrink-0 text-kumo-default"
		>
			<path d={open ? "m6 9 6 6 6-6" : "m9 6 6 6-6 6"} />
		</svg>
	);
}

function Section({
	title,
	asks,
	selected,
	now,
	collapse,
	footer,
	shown,
}: {
	readonly title: string;
	readonly asks: ReadonlyArray<Ask>;
	readonly selected: string | null;
	readonly now: number;
	/** Makes the section foldable: its heading opens and closes it. */
	readonly collapse?: { readonly open: boolean; readonly toggle: () => void };
	/** The section's last line while it is open: Recent's Show all. */
	readonly footer?: ReactNode;
	/** How many of its asks it lists while open, where not every one: Recent's first four. */
	readonly shown?: number;
}) {
	if (asks.length === 0) {
		return null;
	}

	const open = collapse?.open ?? true;

	return (
		<section className="flex flex-col gap-0.5">
			{collapse === undefined ? (
				<h2 className="flex items-baseline gap-2 px-5 pb-1.5 text-left">
					<span className={TITLE}>{title}</span>
					<span className={COUNT}>{asks.length}</span>
				</h2>
			) : (
				<h2>
					<button
						type="button"
						aria-expanded={open}
						onClick={collapse.toggle}
						className={`flex w-full items-center gap-2 rounded-xl px-5 text-left transition-colors hover:bg-(--loopback-row-hover) max-[16rem]:gap-1 max-[16rem]:pr-1 ${
							open ? "pb-1.5" : "min-h-11 max-[16rem]:py-2"
						}`}
					>
						<span className={`min-w-0 wrap-break-word ${TITLE}`}>{title}</span>
						<span className={COUNT}>{asks.length}</span>
						<Chevron open={open} />
					</button>
				</h2>
			)}
			{open
				? asks
						.slice(0, shown)
						.map((ask) => (
							<Row key={askKey(ask)} ask={ask} selected={askKey(ask) === selected} now={now} />
						))
				: null}
			{open ? footer : null}
		</section>
	);
}

/**
 * How many closed asks Recent lists while open, as DXI-0 and E40-0 draw it: its first four, the rest a
 * search away through Show all. What only tells the person something is above them, all of it, as no
 * search of closed asks has it.
 */
const RECENT_ROWS = 4;

/**
 * Recent's last line while it is open, as DXI-0 and E40-0 draw it: every closed ask in search, Closed
 * with no words. It counts the closed asks the inbox holds, as no total is told.
 */
function ShowAll({ count }: { readonly count: number }) {
	const { start } = useSearch();

	return (
		<button
			type="button"
			onClick={() => start({ filter: "closed", query: "" })}
			className="flex h-10 shrink-0 items-center rounded-xl px-5 text-left text-[15px] leading-[22px] font-medium text-(--loopback-ghost,#c4c4c8) transition-colors hover:bg-(--loopback-row-hover,#ffffff0d)"
		>
			Show all {count}
		</button>
	);
}

/**
 * That a page of the inbox's lists didn't load after its tries, with Try again: asks would otherwise
 * be missing from the list with nothing to say so.
 */
function Unloaded() {
	const client = useClient();
	const unloaded = useAtomValue(unloadedAtom(client));
	const set = useAtomSet(unloadedAtom(client));
	const [trying, setTrying] = useState(false);
	const lists = (["open", "recent"] as const).filter((list) => unloaded[list]);

	if (lists.length === 0) {
		return null;
	}

	const again = async () => {
		setTrying(true);
		const exits = await Promise.all(lists.map((list) => Effect.runPromiseExit(client.more(list))));
		setTrying(false);

		if (exits.every(Exit.isSuccess)) {
			set({ open: false, recent: false });
		}
	};

	return (
		<p
			role="alert"
			className="flex items-center gap-2 px-5 text-[14px] leading-5 text-kumo-default"
		>
			<WarningCircle aria-hidden size={16} className="shrink-0" />
			Some threads didn&apos;t load.
			<button
				type="button"
				{...busyButton({ busy: trying, disabled: false, onClick: () => void again() })}
				className="cursor-pointer font-medium text-kumo-subtle hover:text-kumo-default aria-busy:cursor-default aria-busy:opacity-35"
			>
				Try again
			</button>
		</p>
	);
}

/**
 * Every ask in the inbox, by whose move it is: the person's, the agent's (folded away by default),
 * those snoozed until later, and those closed, Recent open to its first four and Show all. A section
 * with nothing in it is left out.
 */
export function AskList({
	inbox,
	selected,
	theirs: [theirsOpen, toggleTheirs],
}: {
	readonly inbox: InboxState;
	readonly selected: string | null;
	/** Whether Waiting on the agent is open, and what opens and closes it (`useTheirsOpen`). */
	readonly theirs: ReturnType<typeof useTheirsOpen>;
}) {
	// The inbox ticks its clock as a snoozed ask wakes (`Inbox`'s `useNow`): the list follows it.
	const now = useNow();
	const [recentOpen, toggleRecent] = useRecentOpen();
	const [snoozedOpen, toggleSnoozed] = useSnoozedOpen();
	const { yours, others, theirs, snoozed, recent } = sectionsOf(inbox, now);
	const unread = recent.length - inbox.recent.length;

	return (
		<nav aria-label="Threads" className="flex flex-col gap-6 pb-6">
			{yours.length === 0 ? (
				<p className="px-5 text-[17px] leading-[26px] text-kumo-subtle">
					Nothing needs you right now.
				</p>
			) : null}
			<Section title="Your turn" asks={yours} selected={selected} now={now} />
			<Section title="Waiting on others" asks={others} selected={selected} now={now} />
			<Section
				title="Waiting on the agent"
				asks={theirs}
				selected={selected}
				now={now}
				collapse={{ open: theirsOpen, toggle: toggleTheirs }}
			/>
			<Section
				title="Snoozed"
				asks={snoozed}
				selected={selected}
				now={now}
				collapse={{ open: snoozedOpen, toggle: toggleSnoozed }}
			/>
			<Section
				title="Recent"
				asks={recent}
				selected={selected}
				now={now}
				collapse={{ open: recentOpen, toggle: toggleRecent }}
				shown={unread + RECENT_ROWS}
				footer={inbox.recent.length === 0 ? null : <ShowAll count={inbox.recent.length} />}
			/>
			<Unloaded />
		</nav>
	);
}

/** A line between the rail's groups. */
export function RailDivider() {
	return <hr aria-hidden className="my-1 h-px w-8 shrink-0 border-0 bg-kumo-hairline" />;
}

/**
 * An item of a rail: the list's, an ask's icon, and diagram mode's tools (`diagram/rail.tsx`), which
 * mirror it on the right. `on` is the ask open, or the tool in use.
 */
export const railItem = (on: boolean): string =>
	`relative flex shrink-0 items-center justify-center rounded-xl text-(--loopback-body) transition-colors ${
		on ? "bg-(--loopback-row-on)" : "hover:bg-(--loopback-row-hover)"
	}`;

function RailItem({
	ask,
	selected,
	now,
}: {
	readonly ask: Ask;
	readonly selected: boolean;
	readonly now: number;
}) {
	const words = useWaitingWords(ask);

	return (
		<Tooltip
			side="right"
			delay={150}
			content={
				<span className="flex max-w-72 flex-col gap-0.5 py-0.5">
					<span className="text-[14px] leading-5 font-semibold">
						<Marked text={headline(ask)} />
					</span>
					<span className="text-[14px] leading-5 [color:color-mix(in_srgb,currentColor_75%,transparent)]">
						<Characters words={metaOf(ask, now)} />
						{words === null ? null : (
							<>
								{" · "}
								<span className="font-semibold text-(--loopback-waiting-inverse)">{words}</span>
							</>
						)}
					</span>
				</span>
			}
			render={
				<AskLink
					ask={ask}
					aria-current={selected ? "page" : undefined}
					aria-label={headline(ask)}
					className={`${railItem(selected)} size-12 ${ask.status === "awaiting_agent" ? "opacity-55" : ""}`}
				/>
			}
		>
			<KindIcon ask={ask} size={22} />
			{words === null ? null : (
				<span
					aria-hidden
					className="absolute top-[9px] right-[9px] size-2 rounded-full bg-(--loopback-waiting) shadow-[0_0_0_2px_var(--loopback-card-solid,var(--color-kumo-base))]"
				/>
			)}
		</Tooltip>
	);
}

/**
 * The list folded to a rail: an icon for every ask that is the person's move, then for what waits on
 * others. A dot marks an agent blocked on the person; hovering names the ask. Asks waiting on the
 * agent, snoozed and closed asks wait for the list in full.
 */
export function AskRail({
	inbox,
	selected,
}: {
	readonly inbox: InboxState;
	readonly selected: string | null;
}) {
	// The inbox ticks its clock as a snoozed ask wakes (`Inbox`'s `useNow`): the list follows it.
	const now = useNow();
	const { yours, others } = sectionsOf(inbox, now);

	const groups = (
		[
			["yours", yours],
			["others", others],
		] as const
	).filter(([, group]) => group.length > 0);

	return (
		<nav aria-label="Threads" className="flex flex-col items-center gap-1 pt-2">
			{groups.map(([name, group], index) => (
				<Fragment key={name}>
					{index === 0 ? null : <RailDivider />}
					{group.map((ask) => (
						<RailItem key={askKey(ask)} ask={ask} selected={askKey(ask) === selected} now={now} />
					))}
				</Fragment>
			))}
		</nav>
	);
}
