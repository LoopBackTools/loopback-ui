import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Banner } from "@cloudflare/kumo";
import type { Actor, ApiError, Ask, Permissions, Whoami } from "@loopbacktools/client";
import { WarningCircle } from "@phosphor-icons/react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { agentSaid, ownerOf } from "./asks.ts";
import { useClient, useInbox, usePictureOf } from "./context.tsx";
import { Marked } from "./hits.tsx";
import { NoticeMark } from "./mark.tsx";
import { whoamiAtom } from "./state.ts";
import { Characters } from "./unseen.tsx";

/**
 * Whether Loopback has said who the inbox is signed in as: being found out, said, or a failure, which
 * a page shows as one, once a whoami that met a blip has been asked again.
 */
export const useWhoamiResult = (): AsyncResult.AsyncResult<Whoami, ApiError> =>
	useAtomValue(whoamiAtom(useClient()));

/**
 * Who the inbox is signed in as, with their role and the kind of credential they signed in with,
 * once Loopback says: `undefined` until then, or when it couldn't.
 */
export const useWhoami = (): Whoami | undefined =>
	AsyncResult.getOrElse(useWhoamiResult(), () => undefined);

/** Who the inbox is signed in as, as the deployment names them, once it knows. */
export const useMyself = (): Actor | undefined => useWhoami()?.actor;

/** Who the inbox is signed in as, by their id, once it knows. */
export const useMe = (): string | undefined => useMyself()?.id;

/** Asks Loopback again who the inbox is signed in as: what Try again does once a whoami failed. */
export const useAskWhoamiAgain = (): (() => void) => useAtomRefresh(whoamiAtom(useClient()));

/** No move at all: what an ask offers until Loopback says who is reading it. */
const NO_MOVE: Permissions = {
	see: false,
	askBack: false,
	decide: false,
	dismiss: false,
	share: false,
};

/**
 * What the person reading may do with an ask, as the server stamps it on the ask for them
 * (`Ask.permissions`): what its dock offers. Nothing until Loopback says who is reading, or where it
 * couldn't, and nothing on an ask that says nothing, as one of a kind this page can't read may not.
 */
export const useMoves = (ask: Ask): Permissions =>
	useWhoami() === undefined || ask.permissions === undefined ? NO_MOVE : ask.permissions;

/** Someone an ask is shared with who can't decide it, and who raised it. */
export interface Sharee {
	/** Who raised the ask, as the dock names them: their name, or "the owner" where it has none. */
	readonly owner: string;
	/** Whether they may ask the owner's agent back; otherwise the ask is theirs only to see. */
	readonly canAsk: boolean;
}

/**
 * Whether the person reading is one an ask is shared with who may neither decide nor dismiss it
 * (`useMoves`), and so gets a dock of their own, never the owner's with its controls greyed out. Null
 * for the owner, for anyone who may decide, and until Loopback says who is reading.
 */
export const useSharee = (ask: Ask): Sharee | null => {
	const { see, askBack, decide, dismiss } = useMoves(ask);

	return !see || decide || dismiss ? null : { owner: ownerOf(ask), canAsk: askBack };
};

const WHOAMI_FAILED = "Loopback couldn't say who you are";

/**
 * What the inbox says when Loopback couldn't say who it is signed in as, which no move can be made
 * without: why, under its title, and a way to ask again. `null` while it hasn't failed, or is asking
 * again, and once the inbox has stopped, whose own notice says why and asks for both (`StoppedBanner`).
 */
const useWhoamiFailure = (): {
	readonly description: string;
	readonly askAgain: () => void;
} | null => {
	const result = useWhoamiResult();
	const askAgain = useAskWhoamiAgain();
	const stopped = useInbox().status === "stopped";

	if (!AsyncResult.isFailure(result) || result.waiting || stopped) {
		return null;
	}

	const why = Option.match(AsyncResult.error(result), {
		onNone: () => "It gave no reason.",
		onSome: (error) => error.message,
	});

	return { description: `Nothing can be answered until it does. ${why}`, askAgain };
};

/**
 * Says so when Loopback couldn't say who the inbox is signed in as, with why and a way to ask again.
 */
export function WhoamiFailed() {
	const failure = useWhoamiFailure();

	if (failure === null) {
		return null;
	}

	return (
		<Banner
			size="sm"
			variant="error"
			icon={<WarningCircle />}
			title={WHOAMI_FAILED}
			description={failure.description}
			action={<Banner.Action onClick={failure.askAgain}>Try again</Banner.Action>}
		/>
	);
}

/**
 * That Loopback couldn't say who the inbox is signed in as, where the list can't show it, as a tile
 * (`NoticeMark`): on the list's rail, or in a phone's bar over what is open. Pressing it asks again.
 */
export function WhoamiMark({ place }: { readonly place: "rail" | "bar" }) {
	const failure = useWhoamiFailure();

	if (failure === null) {
		return null;
	}

	return (
		<NoticeMark
			place={place}
			tone="danger"
			icon={<WarningCircle size={22} />}
			title={WHOAMI_FAILED}
			description={failure.description}
			action="Try again"
			onPress={failure.askAgain}
		/>
	);
}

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

/**
 * What the agent says a permission prompt's call is for, under its question, marked as the agent's
 * (`agentSaid`): `Claude Code: “Deploy billing-api to production”`, the agent named as the ask names
 * it (`asker`). The question above it is the server's, worded from the call, so what the agent says
 * never stands in for what runs. Nothing for a call that says nothing.
 */
export function AgentWords({ ask, className }: { readonly ask: Ask; readonly className: string }) {
	const me = useMe();
	const words = useMemo(() => agentSaid(ask), [ask]);

	if (words === undefined) {
		return null;
	}

	return (
		<span data-agent-words="" className={className}>
			<Characters words={asker(ask, me)} />
			{": \u201c"}
			<Marked text={words} />
			{"\u201d"}
		</span>
	);
}

/**
 * Initials for an avatar, from the first letter or digit of each of the first two words that have
 * one: "Zane Brooks" is ZB, "Sam" is S, "e2 (test)" is ET, "Émile Zola" is ÉZ. A name with no letter
 * or digit has none, and its avatar draws its figure instead.
 */
export const initials = (name: string): string =>
	name
		.split(/\s+/)
		.flatMap((word) => {
			const first = /[\p{L}\p{N}]/u.exec(word)?.[0];

			return first === undefined ? [] : [first.toUpperCase()];
		})
		.slice(0, 2)
		.join("");

/**
 * The line inside the edge of a person's picture or a workspace's tile, drawn over it, so a dark one
 * has an edge on a dark page. Over, and never behind or around: a fill behind a picture shows through
 * the soft pixels of its rounded corners as a faint ring. It goes last in a positioned tile, whose
 * corners it takes.
 */
export function PictureEdge() {
	return (
		<span
			aria-hidden
			className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)]"
		/>
	);
}

/**
 * A person's picture, where the host knows one (`usePictureOf`), with the corners of what holds it; until
 * then, and once it fails to load, what stands in for it (`children`), such as their initials. Their
 * name is said by what holds it, so the picture itself says nothing to a screen reader.
 */
export function Picture({
	person,
	className = "size-full rounded-[inherit]",
	children,
}: {
	/** Whose picture, by their id; none for someone the deployment didn't name. */
	readonly person: string | undefined;
	readonly className?: string;
	readonly children: ReactNode;
}) {
	const pictureOf = usePictureOf();
	const address = person === undefined ? undefined : pictureOf(person);
	// The address that failed, so a new one for the same person is tried afresh.
	const [failed, setFailed] = useState<string | undefined>(undefined);

	if (address === undefined || address === failed) {
		return children;
	}

	return (
		<img
			src={address}
			alt=""
			draggable={false}
			className={`${className} shrink-0 object-cover`}
			onError={() => setFailed(address)}
		/>
	);
}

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
 * A person, beside what they wrote: by their picture where the host knows one, else as a square of
 * their initials, the person reading in white, anyone else in blue. A figure stands in where the
 * deployment has no name for them. The fill is the initials' own, never drawn behind a picture. Who
 * else is looking at the ask is not shown.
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
			className={`relative flex shrink-0 rounded-lg text-[14px] leading-5 ${
				large ? "size-8 font-semibold" : "size-7 font-bold"
			}`}
		>
			<Picture person={actor?.id}>
				<span
					className={`flex size-full items-center justify-center rounded-[inherit] ${personTone(isMe(actor, me))}`}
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
			</Picture>
			<PictureEdge />
		</span>
	);
}

/**
 * The agent, beside what it wrote on a comment: a terminal's prompt on a quiet circle, as B6C-0 draws
 * it. Among who is in a diagram's room (`inRoom`), on its own purple with the prompt dark, as d3 and
 * d5 draw it beside the people's tones: the agent has no tone of its own.
 */
export function AgentAvatar({ inRoom = false }: { readonly inRoom?: boolean }) {
	return (
		<span
			aria-hidden
			className={`flex size-7 shrink-0 items-center justify-center rounded-full ${
				inRoom
					? "bg-(--loopback-avatar-agent-room,#b195f8) text-(--loopback-avatar-agent-room-text,#0a0a0a)"
					: "bg-(--loopback-avatar-agent,var(--color-kumo-tint)) text-kumo-strong"
			}`}
		>
			<svg width="14" height="14" viewBox="0 0 24 24">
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
