import type { ReactNode } from "react";
import { isPlan, type KnownAsk, waitingOf } from "./asks.ts";
import { age, useNow, useWide } from "./hooks.ts";
import { WaitingDot } from "./list.tsx";
import { asker, useMe } from "./people.ts";
import { PhoneBar, useSheetWidth } from "./sheet.tsx";

/**
 * Where an ask is read. On a wide screen, a card on the canvas, 960 wide beside the list and beside
 * its rail alike, with the reply docked over the bottom of the screen at the card's width and aligned
 * with it: it rides 28px off the bottom while the ask scrolls under it, and rests below the card once
 * the ask ends. On a phone, the full width, with the phone's bar at the top and the reply's dock at
 * the bottom, over a fade.
 */
export function Frame({
	dock,
	children,
}: {
	/** The reply, docked at the bottom of the screen. A closed ask has none. */
	readonly dock?: ReactNode;
	readonly children: ReactNode;
}) {
	const wide = useWide();
	const width = useSheetWidth();
	if (wide) {
		return (
			<div
				className={`flex flex-1 flex-col items-center px-4 pt-3 ${
					dock === undefined ? "pb-3" : "pb-7"
				}`}
			>
				<article className={`surface-card flex w-full ${width} flex-col px-10 pt-9 pb-10`}>
					{children}
				</article>
				{dock === undefined ? null : (
					<>
						<div aria-hidden className="min-h-6 flex-1" />
						<div className={`sticky bottom-7 z-10 w-full ${width}`}>{dock}</div>
					</>
				)}
			</div>
		);
	}
	return (
		<article className="mx-auto flex w-full flex-1 flex-col px-5">
			<PhoneBar />
			<div className="flex flex-col pb-6">{children}</div>
			{dock === undefined ? null : (
				<div className="sticky bottom-0 z-10 -mx-3 mt-auto bg-linear-to-b from-transparent via-kumo-canvas/90 via-40% to-kumo-canvas pt-8 pb-[max(env(safe-area-inset-bottom),12px)]">
					{dock}
				</div>
			)}
		</article>
	);
}

/** What the agent did, in the words the card's header uses: "asked", "finished a plan". */
export const verbOf = (ask: KnownAsk): string => {
	switch (ask.kind) {
		case "question":
			return "asked";
		case "review":
			return isPlan(ask) ? "finished a plan" : "asked for a review";
		case "action":
			return "asked you to do something";
		case "update":
			return "sent an update";
	}
};

/** Who asked, where, and when, as a sentence: "Claude Code in billing-api asked 2 min ago". */
function AskedBy({ ask, now }: { readonly ask: KnownAsk; readonly now: number }) {
	const me = useMe();
	const when = age(ask.createdAt, now);
	return (
		<span className="text-[15px] leading-[22px] text-kumo-subtle">
			{asker(ask, me)}
			{ask.project === undefined ? null : (
				<>
					{" in "}
					<span className="font-semibold">{ask.project}</span>
				</>
			)}{" "}
			{verbOf(ask)} {when === "now" ? "just now" : `${when} ago`}
		</span>
	);
}

/**
 * Whose move it is, in words. Orange only while an agent is blocked on the person, saying what blocks
 * it when the agent said; quiet once the move is the agent's, or the ask is closed.
 */
function Status({ ask }: { readonly ask: KnownAsk }) {
	if (ask.status === "awaiting_human") {
		const waiting = waitingOf(ask);
		return waiting === null ? null : (
			<span className="inline-flex items-center gap-1.5 text-[15px] leading-[22px] font-semibold text-kumo-brand">
				<WaitingDot />
				{waiting.blocking === undefined
					? "Waiting for your answer"
					: `Blocking: ${waiting.blocking}`}
			</span>
		);
	}
	return (
		<span className="inline-flex items-center gap-1.5 text-[15px] leading-[22px] font-medium text-kumo-subtle">
			<WaitingDot tone="quiet" />
			{ask.status === "awaiting_agent" ? "Waiting on the agent" : "Closed"}
		</span>
	);
}

/**
 * The top of an ask's card: who asked, where and when, then whose move it is, with the card's own
 * actions at the far right.
 */
export function CardHeader({
	ask,
	actions,
}: {
	readonly ask: KnownAsk;
	/** Snooze, Archive or Unarchive, a review's layout: at the far right. */
	readonly actions?: ReactNode;
}) {
	const now = useNow();
	return (
		<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pb-3 md:justify-start md:pb-[18px]">
			<AskedBy ask={ask} now={now} />
			<Status ask={ask} />
			{actions === undefined ? null : (
				<div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>
			)}
		</div>
	);
}
