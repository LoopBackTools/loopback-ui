import { askKey } from "@loopbacktools/client";
import type { Audience, Group, Person } from "@loopbacktools/client";
import { Effect, Option } from "effect";
import { use } from "react";
import { refOf } from "./asks.ts";
import type { KnownAsk } from "./asks.ts";
import { TellAsk, useClient, useSignInAgainPort } from "./context.tsx";
import { useMoves } from "./people.tsx";
import {
	People,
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
 * The audience that reaches `reach`, with no `people` at all where there are none. Whoever it reaches may
 * only see the ask, so it never says they decide.
 */
const audienceTo = ({ everyone, groups, people }: Reach): Audience => {
	const audience = { workspace: everyone, groups, canDecide: false };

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

/** All that those an ask is shared with can do: only its owner answers it. */
const SEE: Can = { value: "see", label: "Can view", does: "view" };

const CAN = [SEE];

/** The line under "Can view". */
const OWNER_ANSWERS = "Only you can answer this.";

/** The shared-with line of an audience, or `null` for no one. */
export const sharedLine = (
	audience: Audience,
	groups: ReadonlyArray<Group>,
	people: ReadonlyArray<Person>,
): string | null => lineOf(reachedBy(audience), groups, people, SEE.does);

const chosenOf = (audience: Audience): Chosen => {
	const { people, ...reach } = reachedBy(audience);

	return { ...reach, people: new Set(people), can: SEE.value };
};

/**
 * Share for the ask's owner, keyed to the ask, so nothing chosen on one carries to the next: in the card's
 * header, beside Snooze, and on a phone in the bar at the top. Each change goes through the host's
 * sign-in-again, as a Loopback on older code asks for a recent sign-in where others could answer the ask.
 */
function Share({ ask }: { readonly ask: KnownAsk }) {
	const client = useClient();
	const signInAgain = useSignInAgainPort();
	const tell = use(TellAsk);

	return (
		<ShareMenu
			inBar
			shared={chosenOf(ask.audience)}
			owner={ask.owner}
			can={CAN}
			note={OWNER_ANSWERS}
			send={(_, reach) => {
				const audience = audienceTo(reach);
				const sent = client.setAudience(refOf(ask), writableAudience(audience));

				return Effect.map(signInAgain(sent), (answer) => {
					// None: the sign-in was stale, and the host is asking the person to sign in again.
					if (Option.isNone(answer)) {
						return null;
					}

					const answered = answer.value;
					tell(answered);

					return chosenOf("audience" in answered ? answered.audience : audience);
				});
			}}
		/>
	);
}

/**
 * Share, for the ask's owner while it is open: whom it is shared with, the whole workspace or some
 * of its groups and people, who may only see it. A menu under the button on a wide screen, a sheet on a phone; the button says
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
