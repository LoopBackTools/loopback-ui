import { Tooltip } from "@cloudflare/kumo";
import type { Ask, InboxState } from "@loopbacktools/client";
import {
	CaretDown,
	CaretRight,
	ChatCircleDots,
	CheckSquare,
	Eye,
	Megaphone,
	Question,
} from "@phosphor-icons/react";
import { askKey, headline } from "./asks.ts";
import { AskLink } from "./context.tsx";
import { age, useNow, useRecentOpen } from "./hooks.ts";

export function KindIcon({ ask, size = 20 }: { readonly ask: Ask; readonly size?: number }) {
	switch (ask.kind) {
		case "question":
			return <ChatCircleDots size={size} weight="duotone" aria-label="Question" />;
		case "review":
			return <Eye size={size} weight="duotone" aria-label="Review" />;
		case "action":
			return <CheckSquare size={size} weight="duotone" aria-label="Action" />;
		case "update":
			return <Megaphone size={size} weight="duotone" aria-label="Update" />;
		case "unknown":
			return <Question size={size} weight="duotone" aria-label="Can't be shown" />;
	}
}

/** The dot that means an agent is blocked on the person: the one place orange is used. */
export function WaitingDot({ tone = "waiting" }: { readonly tone?: "waiting" | "quiet" }) {
	return (
		<span
			aria-hidden
			className={`size-2 shrink-0 rounded-full ${
				tone === "waiting"
					? "bg-(--loopback-waiting) shadow-[0_0_0_3px_color-mix(in_oklch,var(--loopback-waiting)_22%,transparent)]"
					: "bg-(--text-color-kumo-inactive)"
			}`}
		/>
	);
}

/** That an agent is blocked on the ask right now. Nothing when it isn't: only waiting is news. */
export function Waiting({ ask }: { readonly ask: Ask }) {
	if (ask.status === "closed" || !ask.waiting) return null;
	return (
		<span className="inline-flex shrink-0 items-center gap-1.5 text-[15px] leading-[22px] font-semibold text-kumo-brand">
			<WaitingDot />
			Agent waiting
		</span>
	);
}

/** Whether an agent is blocked on the ask right now. */
const blocked = (ask: Ask) => ask.status !== "closed" && ask.waiting;

/** Where an ask is from and how long ago: "billing-api · 14 min". */
const metaOf = (ask: Ask, now: number): string =>
	[ask.project, age(ask.closedAt ?? ask.updatedAt, now)]
		.filter((part): part is string => part !== undefined)
		.join(" · ");

function Row({
	ask,
	selected,
	now,
}: {
	readonly ask: Ask;
	readonly selected: boolean;
	readonly now: number;
}) {
	return (
		<AskLink
			askId={askKey(ask)}
			aria-current={selected ? "page" : undefined}
			className={`flex gap-3 rounded-xl px-5 py-3.5 transition-colors ${
				selected ? "bg-(--loopback-row-on)" : "hover:bg-(--loopback-row-hover)"
			}`}
		>
			<span className="flex h-[25px] w-5 shrink-0 items-center text-(--loopback-body)">
				<KindIcon ask={ask} />
			</span>
			<span className="flex min-w-0 flex-1 flex-col gap-1.5">
				<span
					className={`text-[17px] leading-[25px] text-kumo-default ${
						ask.status === "awaiting_human" ? "font-semibold" : ""
					}`}
				>
					{headline(ask)}
				</span>
				<span className="flex items-center justify-between gap-3">
					<span className="flex min-w-0 flex-wrap items-center gap-x-2 text-[15px] leading-[22px] text-kumo-subtle">
						<span className="tabular-nums">{metaOf(ask, now)}</span>
					</span>
					<Waiting ask={ask} />
				</span>
			</span>
		</AskLink>
	);
}

const HEADING = "flex items-baseline gap-2 px-5 pb-1.5 text-left";
const TITLE = "text-[20px] leading-7 font-bold tracking-[-0.01em] text-kumo-default";
const COUNT = "text-[20px] leading-7 text-kumo-subtle tabular-nums";

function Section({
	title,
	asks,
	selected,
	now,
	collapse,
}: {
	readonly title: string;
	readonly asks: readonly Ask[];
	readonly selected: string | null;
	readonly now: number;
	/** Makes the section foldable: its heading opens and closes it. */
	readonly collapse?: { readonly open: boolean; readonly toggle: () => void };
}) {
	if (asks.length === 0) return null;
	const open = collapse?.open ?? true;
	return (
		<section className="flex flex-col gap-0.5">
			{collapse === undefined ? (
				<h2 className={HEADING}>
					<span className={TITLE}>{title}</span>
					<span className={COUNT}>{asks.length}</span>
				</h2>
			) : (
				<h2>
					<button
						type="button"
						aria-expanded={open}
						onClick={collapse.toggle}
						className={`${HEADING} h-11 w-full items-center rounded-xl pb-0 transition-colors hover:bg-(--loopback-row-hover)`}
					>
						<span className={TITLE}>{title}</span>
						<span className={COUNT}>{asks.length}</span>
						<span className="text-kumo-default">
							{open ? (
								<CaretDown size={18} weight="bold" />
							) : (
								<CaretRight size={18} weight="bold" />
							)}
						</span>
					</button>
				</h2>
			)}
			{open
				? asks.map((ask) => (
						<Row key={askKey(ask)} ask={ask} selected={askKey(ask) === selected} now={now} />
					))
				: null}
		</section>
	);
}

/** Every ask in the inbox, grouped by whose move it is. */
export function AskList({
	inbox,
	selected,
}: {
	readonly inbox: InboxState;
	readonly selected: string | null;
}) {
	const now = useNow();
	const [recentOpen, toggleRecent] = useRecentOpen();
	const yours = inbox.open.filter((ask) => ask.status === "awaiting_human");
	const theirs = inbox.open.filter((ask) => ask.status === "awaiting_agent");
	return (
		<nav aria-label="Asks" className="flex flex-col gap-6 pb-6">
			{inbox.open.length === 0 ? (
				<p className="px-5 text-[17px] leading-[26px] text-kumo-subtle">
					Nothing needs you right now.
				</p>
			) : null}
			<Section title="Your turn" asks={yours} selected={selected} now={now} />
			<Section title="Waiting on the agent" asks={theirs} selected={selected} now={now} />
			<Section
				title="Recent"
				asks={inbox.recent}
				selected={selected}
				now={now}
				collapse={{ open: recentOpen, toggle: toggleRecent }}
			/>
		</nav>
	);
}

/** A line between the rail's groups. */
export function RailDivider() {
	return <hr aria-hidden className="my-1 h-px w-8 shrink-0 border-0 bg-kumo-hairline" />;
}

function RailItem({
	ask,
	selected,
	now,
}: {
	readonly ask: Ask;
	readonly selected: boolean;
	readonly now: number;
}) {
	const waiting = blocked(ask);
	return (
		<Tooltip
			side="right"
			delay={150}
			content={
				<span className="flex max-w-72 flex-col gap-0.5 py-0.5">
					<span className="text-[14px] leading-5 font-semibold">{headline(ask)}</span>
					<span className="text-[14px] leading-5 [color:color-mix(in_srgb,currentColor_75%,transparent)]">
						{metaOf(ask, now)}
						{waiting ? (
							<>
								{" · "}
								<span className="font-semibold text-(--loopback-waiting-inverse)">
									Agent waiting
								</span>
							</>
						) : null}
					</span>
				</span>
			}
			render={
				<AskLink
					askId={askKey(ask)}
					aria-current={selected ? "page" : undefined}
					aria-label={headline(ask)}
					className={`relative flex size-12 shrink-0 items-center justify-center rounded-xl text-(--loopback-body) transition-colors ${
						selected ? "bg-(--loopback-row-on)" : "hover:bg-(--loopback-row-hover)"
					} ${ask.status === "awaiting_agent" ? "opacity-55" : ""}`}
				/>
			}
		>
			<KindIcon ask={ask} size={22} />
			{waiting ? (
				<span
					aria-hidden
					className="absolute top-[9px] right-[9px] size-2 rounded-full bg-(--loopback-waiting) shadow-[0_0_0_2px_var(--loopback-card-solid,var(--color-kumo-base))]"
				/>
			) : null}
		</Tooltip>
	);
}

/**
 * The list folded to a rail: an icon for every open ask, your turn first, then those waiting on the
 * agent, quieter. A dot marks an agent blocked on the person; hovering names the ask.
 */
export function AskRail({
	inbox,
	selected,
}: {
	readonly inbox: InboxState;
	readonly selected: string | null;
}) {
	const now = useNow();
	const yours = inbox.open.filter((ask) => ask.status === "awaiting_human");
	const theirs = inbox.open.filter((ask) => ask.status === "awaiting_agent");
	return (
		<nav aria-label="Asks" className="flex flex-col items-center gap-1 pt-2">
			{yours.map((ask) => (
				<RailItem key={askKey(ask)} ask={ask} selected={askKey(ask) === selected} now={now} />
			))}
			{yours.length > 0 && theirs.length > 0 ? <RailDivider /> : null}
			{theirs.map((ask) => (
				<RailItem key={askKey(ask)} ask={ask} selected={askKey(ask) === selected} now={now} />
			))}
		</nav>
	);
}
