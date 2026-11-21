import { useAtomValue } from "@effect/atom-react";
import type { Actor, Ask, Whoami } from "@loopbacktools/client";
import { AsyncResult } from "effect/reactivity";
import { movesOf } from "./asks.ts";
import type { Moves, Shared } from "./asks.ts";
import { useClient } from "./context.tsx";
import { whoamiAtom } from "./state.ts";

/**
 * Who the inbox is signed in as, with their role and the kind of credential they signed in with,
 * once Loopback says: `undefined` until then, or when it couldn't.
 */
export const useWhoami = (): Whoami | undefined =>
	AsyncResult.getOrElse(useAtomValue(whoamiAtom(useClient())), () => undefined);

/** Who the inbox is signed in as, as the deployment names them, once it knows. */
export const useMyself = (): Actor | undefined => useWhoami()?.actor;

/** Who the inbox is signed in as, by their id, once it knows. */
export const useMe = (): string | undefined => useMyself()?.id;

/** What the person reading may reply to an ask with (`movesOf`): what its dock offers them. */
export const useMoves = (ask: Shared): Moves => movesOf(ask, useMe());

/**
 * Someone the deployment named, as the person reading sees them: "You" for themselves, and for anyone
 * the deployment could not name, as on a single-person inbox; otherwise their name.
 */
export const whoIs = (actor: Actor | undefined, me: string | undefined): string =>
	actor === undefined || actor.id === me || actor.name === undefined ? "You" : actor.name;

/** A client's name as the person knows it: `claude-code 2.0.31` is Claude Code. */
export const clientName = (client: string): string =>
	client
		.replace(/\s+v?\d[\w.+-]*$/, "")
		.split(/[-_\s]+/)
		.filter((word) => word !== "")
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join(" ");

/**
 * Which agent asked, as the person reads it: someone else's agent by their name ("Priya's agent"),
 * one of theirs by its client ("Claude Code"), or "Your agent" when it gave none.
 */
export const asker = (ask: Ask, me: string | undefined): string =>
	ask.raisedBy?.name !== undefined && ask.raisedBy.id !== me
		? `${ask.raisedBy.name}'s agent`
		: ask.client === undefined
			? "Your agent"
			: clientName(ask.client);

/** Initials for an avatar: "Zane Brooks" is ZB, "Sam" is S. */
export const initials = (name: string): string =>
	name
		.split(/\s+/)
		.filter((word) => word !== "")
		.slice(0, 2)
		.map((word) => word.charAt(0).toUpperCase())
		.join("");

/**
 * Whether someone is the person reading: anyone the deployment didn't name is, as on a single-person
 * inbox, where every reply is theirs.
 */
export const isMe = (actor: Actor | undefined, me: string | undefined): boolean =>
	actor === undefined || actor.id === me;

/**
 * The colours a person is drawn in, as the boards draw them: the person reading in white, anyone else
 * in blue. Their avatar, and the pin of a comment of theirs on an image, share them.
 */
export const personTone = (mine: boolean): string =>
	mine
		? "bg-(--loopback-avatar-me,#f5f5f5) text-(--loopback-avatar-me-text,#0a0a0a)"
		: "bg-(--loopback-avatar,#3b82f6) text-(--loopback-avatar-text,#ffffff)";

/**
 * A person, as a circle of their initials, beside what they wrote: the person reading in white,
 * anyone else in blue, as BGS-0 draws them. A figure stands in where the deployment has no name for
 * them. Who else is looking at the ask is not shown.
 */
export function Avatar({
	actor,
	me,
	large = false,
}: {
	readonly actor: Actor | undefined;
	/** Who the inbox is signed in as, by their id (`useMe`). */
	readonly me: string | undefined;
	/** 32 across, as DXI-0 draws the person beside what they wrote on a closed ask, not 28. */
	readonly large?: boolean;
}) {
	const name = actor?.name;

	return (
		<span
			aria-hidden
			className={`flex shrink-0 items-center justify-center rounded-full text-[14px] leading-5 ${
				large ? "size-8 font-semibold" : "size-7 font-bold"
			} ${personTone(isMe(actor, me))}`}
		>
			{name === undefined || initials(name) === "" ? (
				<svg width="16" height="16" viewBox="0 0 24 24">
					<circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" strokeWidth="2" />
					<path
						d="M4.5 20a7.5 7.5 0 0 1 15 0"
						fill="none"
						stroke="currentColor"
						strokeWidth="2"
						strokeLinecap="round"
					/>
				</svg>
			) : (
				initials(name)
			)}
		</span>
	);
}

/** The agent, beside what it wrote on a comment: a terminal's prompt on a quiet circle, as B6C-0 draws it. */
export function AgentAvatar() {
	return (
		<span
			aria-hidden
			className="flex size-7 shrink-0 items-center justify-center rounded-full bg-(--loopback-avatar-agent,var(--color-kumo-tint))"
		>
			<svg width="14" height="14" viewBox="0 0 24 24" className="text-kumo-strong">
				<path
					d="m5 8 4 4-4 4M12 17h7"
					fill="none"
					stroke="currentColor"
					strokeWidth="2.5"
					strokeLinecap="round"
					strokeLinejoin="round"
				/>
			</svg>
		</span>
	);
}
