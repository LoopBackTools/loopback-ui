import { askKey } from "@loopbacktools/client";
import type { Audience, Group, Person } from "@loopbacktools/client";
import { Effect, Option } from "effect";
import { use } from "react";
import { isPermission, isPlan, refOf } from "./asks.ts";
import type { KnownAsk } from "./asks.ts";
import { TellAsk, useClient, useSignInAgainPort } from "./context.tsx";
import { useMoves } from "./people.tsx";
import {
	People,
	reachOf,
	ShareMenu,
	sharedLine as lineOf,
	sharedWith,
	shareLabel as labelOf,
	useGroups,
	usePeople,
} from "./share-menu.tsx";
import type { Can, Chosen, Reach } from "./share-menu.tsx";

/** Whom an audience reaches: no one by name where it leaves `people` out. */
const reachedBy = ({ workspace, groups, people = [] }: Audience): Reach => ({
	everyone: workspace,
	groups,
	people,
});

/**
 * The audience the menu's choices send (`reachOf`): with no `people` at all where there are none; and on a
 * hook's ask, a permission prompt or a plan, never `canDecide`, as only the owner answers what their agent
 * asks for by a hook.
 */
export const audienceOf = (
	{ canDecide, ...chosen }: Omit<Chosen, "can"> & Pick<Audience, "canDecide">,
	known: ReadonlyArray<Group>,
	listed: ReadonlyArray<Person> | undefined,
	hook: boolean,
): Audience => audienceTo(reachOf(chosen, known, listed), canDecide && !hook);

/** An audience that reaches `reach`. */
const audienceTo = ({ everyone, groups, people }: Reach, canDecide: boolean): Audience => {
	const audience = { workspace: everyone, groups, canDecide };

	return people.length === 0 ? audience : { ...audience, people };
};

/**
 * An audience as the wire takes it, its lists copied mutable, `people` kept out where the audience
 * leaves it out.
 */
export const writableAudience = (audience: Audience) => {
	const copy = {
		workspace: audience.workspace,
		groups: [...audience.groups],
		canDecide: audience.canDecide,
	};

	if (audience.people === undefined) {
		return copy;
	}

	return { ...copy, people: [...audience.people] };
};

/** What the Share button says of an audience. */
export const shareLabel = (
	audience: Audience,
	groups: ReadonlyArray<Group>,
	people: ReadonlyArray<Person>,
): string => labelOf(reachedBy(audience), groups, people);

/** What those an ask is shared with can do, in the words docs tools share with. */
const ANSWER: Can = { value: "answer", label: "Can answer", does: "answer" };

/** See it and ask back. */
const COMMENT: Can = { value: "ask", label: "Can comment", does: "comment" };

/** All they can do on a hook's ask. */
const SEE: Can = { value: "see", label: "Can view", does: "view" };

const CAN = [ANSWER, COMMENT];

const SEE_ONLY = [SEE];

/** The line under "Can view" on a hook's ask. */
const HOOK_LINE = "Only you can answer this.";

const canOf = (audience: Audience, hook: boolean): Can =>
	hook ? SEE : audience.canDecide ? ANSWER : COMMENT;

/** The shared-with line of an audience, or `null` for no one. On a hook's ask they can only view it. */
export const sharedLine = (
	audience: Audience,
	groups: ReadonlyArray<Group>,
	people: ReadonlyArray<Person>,
	hook: boolean,
): string | null => lineOf(reachedBy(audience), groups, people, canOf(audience, hook).does);

const chosenOf = (audience: Audience, hook: boolean): Chosen => {
	const { people, ...reach } = reachedBy(audience);

	return { ...reach, people: new Set(people), can: canOf(audience, hook).value };
};

/**
 * Share for the ask's owner, keyed to the ask, so nothing chosen on one carries to the next: in the card's
 * header, beside Snooze, and on a phone in the bar at the top. Each change goes through the host's
 * sign-in-again: changing who may answer an ask needs a recent sign-in.
 */
function Share({ ask }: { readonly ask: KnownAsk }) {
	const client = useClient();
	const signInAgain = useSignInAgainPort();
	const tell = use(TellAsk);
	const hook = isPermission(ask) || isPlan(ask);

	return (
		<ShareMenu
			inBar
			shared={chosenOf(ask.audience, hook)}
			owner={ask.owner}
			can={hook ? SEE_ONLY : CAN}
			note={hook ? HOOK_LINE : undefined}
			send={(next, reach) => {
				const audience = audienceTo(reach, next.can === ANSWER.value);
				const sent = client.setAudience(refOf(ask), writableAudience(audience));

				return Effect.map(signInAgain(sent), (answer) => {
					// None: the sign-in was stale, and the host is asking the person to sign in again.
					if (Option.isNone(answer)) {
						return null;
					}

					const answered = answer.value;
					tell(answered);

					return chosenOf("audience" in answered ? answered.audience : audience, hook);
				});
			}}
		/>
	);
}

/**
 * Share, for the ask's owner while it is open: whom it is shared with, the whole workspace or some
 * of its groups and people, and whether they may answer it or only see it and ask back; on a hook's
 * ask, only see it. A menu under the button on a wide screen, a sheet on a phone; the button says
 * whom it is shared with. Nothing for anyone it is shared with, nor on a closed ask (`SharedWith`).
 */
export function ShareButton({ ask }: { readonly ask: KnownAsk }) {
	const { share } = useMoves(ask);

	return share && ask.status !== "closed" ? <Share key={askKey(ask)} ask={ask} /> : null;
}

/** Whom a closed ask is shared with, from the workspace's groups and people. */
function Shared({ ask }: { readonly ask: KnownAsk }) {
	const reach = reachedBy(ask.audience);
	const { groups } = useGroups(reach.groups.length > 0);
	const { people } = usePeople(reach.people.length > 0);
	const named = sharedWith(reach, groups ?? [], people ?? []);

	return named === null ? null : (
		<span className="flex h-9 shrink-0 items-center gap-2 text-[15px] leading-[22px] font-medium whitespace-nowrap text-kumo-subtle max-md:px-3">
			<People size={16} stroke={2} />
			<span className="sr-only">Shared with </span>
			<span>{named}</span>
		</span>
	);
}

/**
 * Whom a closed ask was shared with, for its owner, where Share sat while it was open: the people and
 * the button's words, as plain text, as nothing can change it now. Nothing while it is shared with
 * no one.
 */
export function SharedWith({ ask }: { readonly ask: KnownAsk }) {
	const { share } = useMoves(ask);

	return share ? <Shared ask={ask} /> : null;
}
