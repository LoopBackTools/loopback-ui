import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { DropdownMenu } from "@cloudflare/kumo";
import { askKey, LIMITS } from "@loopbacktools/client";
import type {
	ApiError,
	Audience,
	Group,
	GroupList,
	PeopleList,
	Person,
} from "@loopbacktools/client";
import { Cause, Effect, Exit, Option } from "effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { use, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { isPermission, isPlan, refOf } from "./asks.ts";
import type { KnownAsk } from "./asks.ts";
import { busyButton } from "./busy.ts";
import { TellAsk, useClient, useGroupsAgain, useSignInAgainPort } from "./context.tsx";
import { useWide } from "./hooks.ts";
import { initials, PictureEdge, useMoves } from "./people.tsx";
import { reasonOf } from "./refusal.ts";
import { BottomSheet } from "./sheet.tsx";
import { BUTTON, Failed, MENU, MENU_TITLE, OPENED, RULE, SHEET_RULE, FITTED } from "./snooze.tsx";
import { groupsAtom, peopleAtom } from "./state.ts";

/** Whom the owner shares an ask with, and whether they may answer it, as the Share menu holds it. */
export interface Chosen {
	/** Everyone in the workspace. */
	readonly everyone: boolean;
	/** Groups, by id. */
	readonly groups: ReadonlyArray<string>;
	/** People, by id. */
	readonly people: ReadonlySet<string>;
	/** Whether they may give it a final answer, or only see it and ask back. */
	readonly canDecide: boolean;
}

/**
 * The people an audience names, none where it leaves `people` out, as the contract's `peopleOf`
 * reads them: the client the inbox takes doesn't carry it.
 */
const peopleOf = (audience: Audience): ReadonlyArray<string> => audience.people ?? [];

const chosenOf = (audience: Audience): Chosen => ({
	everyone: audience.workspace,
	groups: audience.groups,
	people: new Set(peopleOf(audience)),
	canDecide: audience.canDecide,
});

/**
 * The audience the menu's choices send: the groups `/groups` still lists (`known`), each once, as a
 * group since removed would have Loopback refuse the whole of it; the people `/people` still lists
 * (`listed`), sorted, for the same reason, or all those chosen where it couldn't say, for Loopback
 * to check, and no `people` at all where there are none; and on a hook's ask, a permission prompt
 * or a plan, never `canDecide`, as only the owner answers what their Claude Code asks.
 */
export const audienceOf = (
	chosen: Chosen,
	known: ReadonlyArray<Group>,
	listed: ReadonlyArray<Person> | undefined,
	hook: boolean,
): Audience => {
	const groups = new Set(known.map((group) => group.id));
	const people = listed === undefined ? undefined : new Set(listed.map((person) => person.id));

	const audience = {
		workspace: chosen.everyone,
		groups: [...new Set(chosen.groups)].filter((id) => groups.has(id)),
		canDecide: chosen.canDecide && !hook,
	};

	const named = [...chosen.people]
		.filter((id) => people === undefined || people.has(id))
		.toSorted();

	if (named.length === 0) {
		return audience;
	}

	return { ...audience, people: named };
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

/**
 * A person as the Share control names them: by their name, or by their id where they have none or
 * it is blank.
 */
const nameOf = (person: Person): string => person.name?.trim() || person.id;

/**
 * Whom an audience reaches beyond the workspace, by name: its groups, then its people, as `/groups`
 * and `/people` list them. A group or a person they don't list, one since removed, names no one.
 */
const namesOf = (
	audience: Audience,
	groups: ReadonlyArray<Group>,
	people: ReadonlyArray<Person>,
): ReadonlyArray<string> => [
	...audience.groups.flatMap((id) => {
		const group = groups.find((each) => each.id === id);

		return group === undefined ? [] : [group.name];
	}),
	...peopleOf(audience).flatMap((id) => {
		const person = people.find((each) => each.id === id);

		return person === undefined ? [] : [nameOf(person)];
	}),
];

/** Whom an audience reaches, in a word or two, or `null` for no one: as `shareLabel` names it. */
const sharedWith = (
	audience: Audience,
	groups: ReadonlyArray<Group>,
	people: ReadonlyArray<Person>,
): string | null => {
	if (audience.workspace) {
		return "Everyone";
	}

	const [first, ...rest] = namesOf(audience, groups, people);

	if (first === undefined) {
		return null;
	}

	return rest.length === 0 ? first : `${first} +${rest.length}`;
};

/**
 * What the Share button says: "Share" while the ask is shared with no one; otherwise "Everyone",
 * the one group's or person's name, or the first's and how many more ("Design +2"), groups before
 * people.
 */
export const shareLabel = (
	audience: Audience,
	groups: ReadonlyArray<Group>,
	people: ReadonlyArray<Person>,
): string => sharedWith(audience, groups, people) ?? "Share";

/** Names in a line: "Design", "Design and Priya Shah", "Design, Backend and Priya Shah". */
const inLine = (names: ReadonlyArray<string>): string => {
	const rest = names.slice(0, -1);
	const last = names.at(-1) ?? "";

	return rest.length === 0 ? last : `${rest.join(", ")} and ${last}`;
};

/**
 * Everyone an audience reaches, by name, and what they can do with the thread ("Design and Priya
 * Shah · they can answer"), or `null` for no one. On a hook's ask they can only view it. What the
 * Share button describes, after its name has said "Shared with" and the first.
 */
const whoCan = (
	audience: Audience,
	groups: ReadonlyArray<Group>,
	people: ReadonlyArray<Person>,
	hook: boolean,
): string | null => {
	const names = audience.workspace
		? ["everyone in this workspace"]
		: namesOf(audience, groups, people);

	if (names.length === 0) {
		return null;
	}

	const can = hook ? "view" : audience.canDecide ? "answer" : "comment";

	return `${inLine(names)} · they can ${can}`;
};

/**
 * The shared-with line: everyone an audience reaches and what they can do (`whoCan`), as a line
 * ("Shared with Design and Priya Shah · they can answer"), or `null` for no one. The wide Share
 * button's tooltip, where the button names only the first.
 */
export const sharedLine = (
	audience: Audience,
	groups: ReadonlyArray<Group>,
	people: ReadonlyArray<Person>,
	hook: boolean,
): string | null => {
	const who = whoCan(audience, groups, people, hook);

	return who === null ? null : `Shared with ${who}`;
};

/** Whether two lists of ids hold the same ids. */
const sameIds = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
	a.length === b.length && a.every((id) => b.includes(id));

/** Whether two audiences reach the same people the same way. */
const sameAudience = (a: Audience, b: Audience): boolean =>
	a.workspace === b.workspace &&
	a.canDecide === b.canDecide &&
	sameIds(a.groups, b.groups) &&
	sameIds(peopleOf(a), peopleOf(b));

/** Whether an audience reaches no one. */
const nobody = (audience: Audience): boolean =>
	!audience.workspace && audience.groups.length === 0 && peopleOf(audience).length === 0;

/** The groups of a workspace not asked for: nothing on screen needs their names. */
const UNREAD = Atom.make(AsyncResult.initial<GroupList, ApiError>());

/** The people of a workspace not asked for: nothing on screen needs their names. */
const UNLISTED = Atom.make(AsyncResult.initial<PeopleList, ApiError>());

/** The workspace's groups as the Share control reads them. */
interface Groups {
	/** Once `/groups` has listed them. */
	readonly groups: ReadonlyArray<Group> | undefined;
	/** Why they didn't load, where they didn't. */
	readonly failed: string | null;
	/** Asks for them afresh. */
	readonly refresh: () => void;
}

/**
 * The workspace's groups, once `/groups` has listed them (the last list while it is asked again), or
 * why it couldn't. Asked for only while `wanted`: an ask shared with no group needs no names, so
 * most asks open without the request.
 */
const useGroups = (wanted: boolean): Groups => {
	const client = useClient();
	const registry = use(RegistryContext);
	const result = useAtomValue(wanted ? groupsAtom(client) : UNREAD);
	// Through the registry, not `useAtomRefresh`, which would ask for them whether wanted or not.
	const refresh = () => registry.refresh(groupsAtom(client));
	const groups = Option.getOrUndefined(AsyncResult.value(result))?.groups;

	const failed =
		groups === undefined && AsyncResult.isFailure(result)
			? `The groups didn't load. ${reasonOf(Cause.squash(result.cause))}`
			: null;

	return { groups, failed, refresh };
};

/** The workspace's people as the Share control reads them. */
interface Listed {
	/**
	 * Once `/people` has listed them (the last list while it is asked again): none on a deployment
	 * whose gate names no one up front, which has no one to put in a group or share with.
	 */
	readonly people: ReadonlyArray<Person> | undefined;
	/** Whether `/people` has answered, or failed. */
	readonly settled: boolean;
	/** Asks for them afresh. */
	readonly refresh: () => void;
}

/**
 * The workspace's people, once `/people` has listed them, and whether it has answered. Asked for
 * only while `wanted`, as the groups are. Where it can't say, groups are offered as on any
 * deployment, and no one else: only a list of no one rules the groups out.
 */
const usePeople = (wanted: boolean): Listed => {
	const client = useClient();
	const registry = use(RegistryContext);
	const result = useAtomValue(wanted ? peopleAtom(client) : UNLISTED);
	const refresh = () => registry.refresh(peopleAtom(client));
	const people = Option.getOrUndefined(AsyncResult.value(result))?.people;

	return { people, settled: people !== undefined || AsyncResult.isFailure(result), refresh };
};

/**
 * Reads the workspace's people again, into `peopleAtom` for everything that shows them, and gives
 * back the list it read: what a share is sent from, so someone gone since the last read is known to
 * be gone. Nothing where it couldn't read them, so the people chosen go as they are, for Loopback
 * to check, never dropped for a list that didn't come.
 */
const usePeopleAgain = (): Effect.Effect<ReadonlyArray<Person> | undefined> => {
	const registry = use(RegistryContext);
	const people = peopleAtom(useClient());

	return Effect.suspend(() => {
		registry.refresh(people);

		return AtomRegistry.getResult(registry, people, { suspendOnWaiting: true });
	}).pipe(
		Effect.map((list): ReadonlyArray<Person> | undefined => list.people),
		Effect.orElseSucceed(() => undefined),
	);
};

/** An ask's sharing, as the Share menu and its phone sheet are drawn from it. */
interface Sharing {
	/** What the button says (`shareLabel`). */
	readonly label: string;
	/** Everyone it is shared with and what they can do: the wide button's tooltip (`sharedLine`). */
	readonly line: string | null;
	/** The same, as the button describes it to a screen reader after its name (`whoCan`). */
	readonly detail: string | null;
	/** Whether the ask is shared with anyone. */
	readonly shared: boolean;
	/** The choices as the person last made them, or as Loopback last said. */
	readonly chosen: Chosen;
	/** Whether a hook opened the ask: those it is shared with can only see it. */
	readonly hook: boolean;
	/** Whose the ask is: the one person never offered. */
	readonly owner: string;
	/** The workspace's groups, once listed. */
	readonly groups: ReadonlyArray<Group> | undefined;
	/** Why the groups didn't load, where they didn't. */
	readonly groupsFailed: string | null;
	/** The workspace's people, once listed. */
	readonly people: ReadonlyArray<Person> | undefined;
	/**
	 * Whether as many people are ticked as a thread may be shared with (`LIMITS.audiencePeople`): no
	 * one else can be ticked until someone is unticked.
	 */
	readonly full: boolean;
	/** Whether `/people` has answered, or failed. */
	readonly peopleSettled: boolean;
	/** While a change is on its way. */
	readonly busy: boolean;
	/** Why the last change didn't go, where it didn't. */
	readonly failed: string | null;
	/** Makes a change, sent at once. */
	readonly change: (next: Chosen) => void;
	/** Whether the menu, or the phone's sheet, is open. */
	readonly open: boolean;
	/** Opens it, asking for the groups afresh, or closes it. */
	readonly setOpen: (open: boolean) => void;
}

/**
 * Shares `ask` as the person chooses, each change sent as they make it, through the host's
 * sign-in-again: changing who may answer it needs a recent sign-in. Each send reads `/groups` and
 * `/people` again first, for the menu too, and drops the groups and people they no longer list, one
 * removed while the menu was open among them. A stale sign-in has the host ask the person to sign
 * in again, and changes nothing here, saying nothing: the menu closes for the host's prompt, to be
 * opened again once they have signed in. Any other refusal says why, in one line. Whether they may
 * answer means nothing while the ask is shared with no one, so a choice of it then is held until
 * someone is chosen.
 */
const useSharing = (ask: KnownAsk): Sharing => {
	const client = useClient();
	const signInAgain = useSignInAgainPort();
	const groupsAgain = useGroupsAgain();
	const peopleAgain = usePeopleAgain();
	const tell = use(TellAsk);
	const hook = isPermission(ask) || isPlan(ask);
	const [open, setOpenState] = useState(false);
	// Whether the menu has been opened: its groups are read from then on, as it closes too.
	const [opened, setOpened] = useState(false);
	// The audience as Loopback last said, by the inbox's feeds or a change's answer.
	const [current, setCurrent] = useState<Audience>(ask.audience);
	const [heard, setHeard] = useState<Audience>(ask.audience);
	const [pending, setPending] = useState<Chosen | null>(null);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);

	if (!sameAudience(heard, ask.audience)) {
		setHeard(ask.audience);
		setCurrent(ask.audience);
		setPending(null);
	}

	// Names for the button where the ask is shared with groups or people, and the choices once the
	// menu opens.
	const wanted = opened || current.groups.length > 0;
	const { groups, failed: groupsFailed, refresh } = useGroups(wanted);
	const peopleWanted = opened || peopleOf(current).length > 0;

	const { people, settled: peopleSettled, refresh: refreshPeople } = usePeople(peopleWanted);

	// People the audience names that the list read so far doesn't hold, such as someone who joined
	// after it was read: `/people` is read once more for each distinct set of them, never again for
	// the same set, so someone truly gone stays unlisted after that one read.
	const missing =
		people === undefined
			? []
			: peopleOf(current).filter((id) => !people.some((person) => person.id === id));

	const missingKey = [...missing].sort().join("\n");

	const [reread, setReread] = useState("");

	useEffect(() => {
		if (missingKey === "") {
			return;
		}

		const key = missingKey;
		let live = true;

		void Effect.runPromise(peopleAgain).then(() => {
			if (live) {
				setReread(key);
			}
		});

		return () => {
			live = false;
		};
		// `peopleAgain` is a new effect each render; the set of missing ids is what triggers a read.
		// oxlint-disable-next-line react-hooks/exhaustive-deps
	}, [missingKey]);

	const known = groups ?? [];
	const named = sharedWith(current, known, people ?? []);

	// While that read is out, an audience naming people is never "Share": it counts them instead.
	const label =
		named === null && missingKey !== "" && reread !== missingKey
			? `${missing.length} ${missing.length === 1 ? "person" : "people"}`
			: named;

	const chosen = pending ?? chosenOf(current);

	const change = (next: Chosen) => {
		if (groups === undefined || busy) {
			return;
		}

		const shown = audienceOf(next, groups, people, hook);

		if (nobody(shown) && nobody(audienceOf(chosenOf(current), groups, people, hook))) {
			setPending(next);

			return;
		}

		setPending(next);
		setBusy(true);
		setFailed(null);

		// What is sent names only the groups and people `/groups` and `/people` list now, read as it
		// is sent.
		const fresh = Effect.all([groupsAgain, peopleAgain], { concurrency: "unbounded" });

		const sending = Effect.flatMap(fresh, ([groupList, peopleNow]) => {
			const audience = audienceOf(next, groupList.groups, peopleNow, hook);

			return Effect.map(
				signInAgain(client.setAudience(refOf(ask), writableAudience(audience))),
				(answer) => ({ audience, answer }),
			);
		});

		void Effect.runPromiseExit(sending).then((exit) => {
			setBusy(false);
			setPending(null);

			if (Exit.isFailure(exit)) {
				setFailed(
					`It was not ${nobody(shown) ? "unshared" : "shared"}. ${reasonOf(Cause.squash(exit.cause))}`,
				);

				return;
			}

			const { audience, answer } = exit.value;

			// None: the sign-in was stale, and the host is asking the person to sign in again.
			if (Option.isNone(answer)) {
				setOpenState(false);

				return;
			}

			const answered = answer.value;
			setCurrent("audience" in answered ? answered.audience : audience);
			tell(answered);
		});
	};

	const setOpen = (next: boolean) => {
		// Asked for afresh as the menu opens, so groups removed since aren't offered: by a request of
		// its own where they weren't wanted until now.
		if (next && wanted) {
			refresh();
		}

		// So too the people, so someone gone since isn't offered.
		if (next && peopleWanted) {
			refreshPeople();
		}

		if (next) {
			setOpened(true);
		}

		setOpenState(next);
	};

	return {
		label: label ?? "Share",
		line: sharedLine(current, known, people ?? [], hook),
		detail: whoCan(current, known, people ?? [], hook),
		shared: label !== null,
		chosen,
		hook,
		owner: ask.owner,
		groups,
		groupsFailed,
		people,
		full: peopleOf(audienceOf(chosen, known, people, hook)).length >= LIMITS.audiencePeople,
		peopleSettled,
		busy,
		failed,
		change,
		open,
		setOpen,
	};
};

/** The people the boards draw on Share, on its button, in the phone's bar and beside a closed ask. */
function People({ size, stroke }: { readonly size: number; readonly stroke: number }) {
	return (
		<svg aria-hidden width={size} height={size} viewBox="0 0 24 24" className="shrink-0">
			<circle cx="9" cy="8.5" r="3.5" fill="none" stroke="currentColor" strokeWidth={stroke} />
			<path
				d="M2.5 19.5c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5"
				fill="none"
				stroke="currentColor"
				strokeWidth={stroke}
				strokeLinecap="round"
			/>
			<path
				d="M15.5 4.6a3.5 3.5 0 0 1 0 7.8M18.2 14.8c1.7.8 2.9 2.4 3.3 4.7"
				fill="none"
				stroke="currentColor"
				strokeWidth={stroke}
				strokeLinecap="round"
			/>
		</svg>
	);
}

/** A choice's box, ticked or empty, as EXI-0 draws it at 18 and FDW-0 on a phone at 22. */
function Box({ on, phone }: { readonly on: boolean; readonly phone: boolean }) {
	const box = phone ? "size-[22px] rounded-md" : "size-[18px] rounded-[5px]";

	return on ? (
		<span
			aria-hidden
			className={`flex shrink-0 items-center justify-center bg-(--loopback-box-on,#f5f5f5) ${box}`}
		>
			<svg width={phone ? 14 : 12} height={phone ? 14 : 12} viewBox="0 0 24 24">
				<path
					d="M5 12.5l4.5 4.5L19 7.5"
					fill="none"
					stroke="var(--loopback-box-tick,#121215)"
					strokeWidth="3.2"
					strokeLinecap="round"
					strokeLinejoin="round"
				/>
			</svg>
		</span>
	) : (
		<span
			aria-hidden
			className={`shrink-0 border-[1.5px] border-(--loopback-box-edge,#ffffff4d) ${box}`}
		/>
	);
}

/** The magnifier in "Find a group". */
function Magnifier({ size }: { readonly size: number }) {
	return (
		<svg
			aria-hidden
			width={size}
			height={size}
			viewBox="0 0 24 24"
			className="shrink-0 text-(--loopback-find-hint,#8b8b93)"
		>
			<circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
			<path
				d="m16 16 4 4"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
			/>
		</svg>
	);
}

/** How many choices a list shows, and how many more "Show N more" adds. */
const PAGE = 20;

/** Which list shows under Everyone: the workspace's groups, or its people. */
type Tab = "groups" | "people";

/** The tabs over the lists, in order, as J68-0 and JI3-0 draw them. */
const TABS = [
	{ value: "groups", label: "Groups" },
	{ value: "people", label: "People" },
] as const;

/** What each list's search says, as J68-0 and JI3-0 draw them. */
const FIND: Record<Tab, string> = { groups: "Find a group", people: "Find someone" };

/** One list of choices, filtered by its own search, a page at a time. */
interface Found<T> {
	readonly query: string;
	readonly setQuery: (query: string) => void;
	/** The choices shown, of those the search matches. */
	readonly shown: ReadonlyArray<T>;
	/** How many "Show N more" adds, or 0 where every match is shown. */
	readonly more: number;
	readonly showMore: () => void;
}

/**
 * The choices of `all` with a word (`words`, its name first) that holds what the person typed
 * into the list's search, in any case, 20 at a time: those ticked as the menu opened (`first`)
 * first, then by name. The order is the one the menu opened with, so nothing moves under the
 * pointer as it is ticked.
 */
const useFound = <T extends { readonly id: string }>(
	all: ReadonlyArray<T>,
	words: (each: T) => ReadonlyArray<string>,
	first: ReadonlySet<string>,
): Found<T> => {
	const [query, setQueryState] = useState("");
	const [pages, setPages] = useState(1);
	const typed = query.trim().toLowerCase();

	const matched = all
		.filter((each) => words(each).some((word) => word.toLowerCase().includes(typed)))
		.toSorted(
			(a, b) =>
				Number(first.has(b.id)) - Number(first.has(a.id)) ||
				(words(a)[0] ?? "").localeCompare(words(b)[0] ?? ""),
		);

	const shown = matched.slice(0, pages * PAGE);

	return {
		query,
		setQuery: (next) => {
			setQueryState(next);
			setPages(1);
		},
		shown,
		more: Math.min(PAGE, matched.length - shown.length),
		showMore: () => setPages((was) => was + 1),
	};
};

/** What a list of choices shows: the groups and people to offer, each filtered, a page at a time. */
interface Offered {
	/** Whether the menu's choices can be made: the groups are listed, and whether anyone is. */
	readonly ready: boolean;
	/** How many people the workspace lists, beside Everyone; none where it lists no one. */
	readonly everyone: number | undefined;
	/** The list shown under Everyone, or `null` where there is nothing but Everyone to offer. */
	readonly tab: Tab | null;
	/** Whether there are both groups and other people to offer, a tab each. */
	readonly tabs: boolean;
	readonly setTab: (tab: Tab) => void;
	/** How many each tab holds: every group, and everyone but the owner. */
	readonly counts: Readonly<Record<Tab, number>>;
	readonly groups: Found<Group>;
	readonly people: Found<Person>;
}

/**
 * The choices a menu or sheet offers beside Everyone: the workspace's groups, and its people but
 * the owner, under a tab each where it has both, or the one list on its own. It opens on People
 * where people are ticked and no group is, and on Groups otherwise; each list has its own search.
 * Nothing until both `/groups` and `/people` have answered, so the menu never draws one list alone
 * and then turns to tabs as the other comes. No groups and no one at all where the workspace lists
 * no one.
 */
const useOffered = (sharing: Sharing): Offered => {
	const groups = sharing.groups ?? [];
	// Ticked as the menu opens: first in each list, for as long as it is open.
	const [first] = useState(() => new Set([...sharing.chosen.groups, ...sharing.chosen.people]));
	const [picked, setPicked] = useState<Tab | null>(null);
	const others = (sharing.people ?? []).filter((person) => person.id !== sharing.owner);
	const nobodyListed = sharing.people !== undefined && sharing.people.length === 0;
	const answered = sharing.groups !== undefined && sharing.peopleSettled;
	const offerGroups = answered && !nobodyListed && groups.length > 0;
	const offerPeople = answered && others.length > 0;

	const groupsFound = useFound(groups, (group) => [group.name], first);

	const peopleFound = useFound(
		others,
		(person) => (person.email === undefined ? [nameOf(person)] : [nameOf(person), person.email]),
		first,
	);

	const opening: Tab =
		others.some((person) => first.has(person.id)) && !groups.some((group) => first.has(group.id))
			? "people"
			: "groups";

	const tab: Tab | null =
		offerGroups && offerPeople
			? (picked ?? opening)
			: offerGroups
				? "groups"
				: offerPeople
					? "people"
					: null;

	return {
		ready: sharing.groups !== undefined && sharing.peopleSettled && !sharing.busy,
		everyone: sharing.people === undefined || nobodyListed ? undefined : sharing.people.length,
		tab,
		tabs: offerGroups && offerPeople,
		setTab: setPicked,
		counts: { groups: groups.length, people: others.length },
		groups: groupsFound,
		people: peopleFound,
	};
};

/** Ticks a group, or unticks it. */
const toggled = (chosen: Chosen, id: string, on: boolean): Chosen => ({
	...chosen,
	groups: on ? [...chosen.groups, id] : chosen.groups.filter((each) => each !== id),
});

/** Ticks a person, or unticks them. */
const withPerson = (chosen: Chosen, id: string, on: boolean): Chosen => {
	const people = new Set(chosen.people);

	if (on) {
		people.add(id);
	} else {
		people.delete(id);
	}

	return { ...chosen, people };
};

/** The backgrounds a person's avatar is drawn on, as J68-0 draws them: one each, by their id. */
const AVATAR_TONES = [
	"bg-(--loopback-share-avatar-1,#3a2a33)",
	"bg-(--loopback-share-avatar-2,#23303a)",
	"bg-(--loopback-share-avatar-3,#2e3324)",
	"bg-(--loopback-share-avatar-4,#33291f)",
	"bg-(--loopback-share-avatar-5,#2a2840)",
] as const;

/** A number from an id, the same each time it is drawn: which tone a person's avatar takes. */
const hashOf = (id: string): number =>
	id.split("").reduce((hash, unit) => (hash * 31 + unit.charCodeAt(0)) % 1_000_003, 7);

/** A person's initials: the first letters of their name's first two words, or of their id. */
const lettersOf = (person: Person): string => {
	const named = person.name === undefined ? "" : initials(person.name);

	return named === "" ? person.id.slice(0, 2).toUpperCase() : named;
};

/** Someone to share with, as a square tile of their initials, at 28. */
function Avatar({ person }: { readonly person: Person }) {
	const tone = AVATAR_TONES[hashOf(person.id) % AVATAR_TONES.length] ?? AVATAR_TONES[0];

	return (
		<span
			aria-hidden
			className={`relative flex size-7 shrink-0 items-center justify-center rounded-lg text-[14px] leading-[18px] font-semibold text-(--loopback-share-avatar-text,#f3f2ef) ${tone}`}
		>
			{lettersOf(person)}
			<PictureEdge />
		</span>
	);
}

/**
 * A group's tile, where a person's avatar sits, so every name starts on one line and a group never
 * reads as a person, as JI3-0 draws it.
 */
function GroupTile() {
	return (
		<span
			aria-hidden
			className="flex size-7 shrink-0 items-center justify-center rounded-[7px] bg-(--loopback-share-tile,#ffffff14) text-(--loopback-share-tile-icon,#c4c3ca)"
		>
			<People size={14} stroke={2} />
		</span>
	);
}

/** A person's name, and under it their email where the deployment gives one, as J68-0 sets them. */
function Named({ person, phone }: { readonly person: Person; readonly phone: boolean }) {
	return (
		<span className="flex min-w-0 flex-1 flex-col">
			<span
				className={`truncate ${phone ? "text-[17px] leading-6" : "text-[16px] leading-[22px]"}`}
			>
				{nameOf(person)}
			</span>
			{person.email === undefined ? null : (
				<>
					{" "}
					<span className="truncate text-[14px] leading-5 text-kumo-subtle">{person.email}</span>
				</>
			)}
		</span>
	);
}

/**
 * What "They can" offers, in the words docs tools share with: Can answer, or Can comment (see it and
 * ask back); on a hook's ask, Can view alone.
 */
const CAN = [
	{ value: "answer", label: "Can answer" },
	{ value: "ask", label: "Can comment" },
] as const;

const SEE_ONLY = [{ value: "see", label: "Can view" }] as const;

/** The line under "Can view" on a hook's ask. */
const HOOK_LINE = "Only you answer what your Claude Code asks.";

/** What "They can" is set to, by the value of its choice. */
const canOf = (sharing: Sharing): string =>
	sharing.hook ? "see" : sharing.chosen.canDecide ? "answer" : "ask";

/**
 * Keys typed into a list's search are its own, not the menu's, which would take a letter as a jump
 * to the item it begins; Escape still closes the menu, and the arrows move into its items.
 */
const ownKeys = (event: KeyboardEvent<HTMLInputElement>) => {
	if (!["Escape", "ArrowDown", "ArrowUp", "Tab"].includes(event.key)) {
		event.stopPropagation();
	}
};

/**
 * A row of the Share menu, Kumo's item set as EXI-0 sets it, filled while ticked. Kumo's checkbox item
 * draws a tick of its own while ticked, its one child that says it is (`*:data-checked`), which the
 * row hides for the board's box; nor does a row dim while a change is on its way, or a person's while
 * a hundred are ticked (`LIMITS.audiencePeople`) and no one else can be. A group's is 44 high, a
 * person's 56, as JI3-0 and J68-0 draw them.
 */
const ROW_SET =
	"flex shrink-0 cursor-pointer items-center gap-3 rounded-lg px-3 py-0 text-[16px] leading-6 text-kumo-default focus-visible:outline-solid data-checked:bg-(--loopback-snooze-on,#ffffff14) data-disabled:cursor-default data-disabled:opacity-100 data-highlighted:bg-(--loopback-snooze-on,#ffffff14) *:data-checked:hidden";

const ROW = `h-11 ${ROW_SET}`;

const PERSON_ROW = `h-14 ${ROW_SET}`;

/** How many people a choice reaches, beside it. */
const COUNT = "shrink-0 text-[15px] leading-[22px] text-kumo-subtle tabular-nums";

/** "They can"'s choices, side by side on a quieter field, as EXI-0 draws them. */
const SEGMENTS =
	"flex gap-[3px] rounded-[9px] border border-(--loopback-snooze-edge,#ffffff1f) bg-(--loopback-button,#ffffff0a) p-[3px]";

/**
 * One of "They can"'s choices, Kumo's radio item set as EXI-0 sets it: filled while chosen, which a
 * highlight keeps, and ringed while highlighted. The fill goes by whether it is chosen, not by Kumo's
 * highlight, so the two never contend for the background.
 */
const SEGMENT =
	"flex h-9 flex-1 basis-0 cursor-pointer items-center justify-center rounded-md px-0 py-0 text-[15px] leading-[22px] font-medium whitespace-nowrap focus-visible:outline-solid data-disabled:cursor-default data-disabled:opacity-100 data-highlighted:ring-1 data-highlighted:ring-(--loopback-header-open-edge,#ffffff4d)";

const SEGMENT_ON =
	"bg-(--loopback-header-open,#ffffff1f) text-kumo-default data-highlighted:bg-(--loopback-header-open,#ffffff1f)";

const SEGMENT_OFF = "text-kumo-subtle data-highlighted:bg-transparent";

const NOTE_LINE = "text-[15px] leading-[22px] text-(--loopback-snooze-note,#c4c4c8)";

/** The pill the tabs sit in, as J68-0 draws it: as wide as its tabs. */
const TRACK = "flex self-start rounded-full bg-(--loopback-share-tabs,#ffffff0a) p-[3px]";

/**
 * One of the menu's tabs, Kumo's radio item set as J68-0 sets it: filled while open, which a
 * highlight keeps, and ringed while highlighted, as "They can"'s choices are.
 */
const TAB =
	"flex h-[38px] cursor-pointer items-center gap-1.5 rounded-full px-[18px] py-0 text-[15px] leading-5 font-medium whitespace-nowrap focus-visible:outline-solid data-highlighted:ring-1 data-highlighted:ring-(--loopback-header-open-edge,#ffffff4d)";

const TAB_ON =
	"bg-(--loopback-header-open,#ffffff1f) text-kumo-default data-highlighted:bg-(--loopback-header-open,#ffffff1f)";

const TAB_OFF = "text-kumo-subtle data-highlighted:bg-transparent";

/** A tab's count: quieter than its name, and quieter still while the tab is closed. */
const tabCount = (open: boolean): string =>
	`font-normal tabular-nums ${open ? "text-kumo-subtle" : "text-(--loopback-share-tab-count,#6e6e76)"}`;

/**
 * What the Share button describes after its name (`whoCan`), never drawn: its name has said "Shared
 * with" and the first already, so the description goes on from there.
 */
function Detail({ id, detail }: { readonly id: string; readonly detail: string | null }) {
	return detail === null ? null : (
		<span id={id} hidden>
			{detail}
		</span>
	);
}

/** The Share menu's choices, as EXI-0 draws them, with J68-0's and JI3-0's tabs over the lists. */
function MenuChoices({ sharing }: { readonly sharing: Sharing }) {
	const offered = useOffered(sharing);
	const { chosen, change } = sharing;
	const off = !offered.ready;
	const { tab } = offered;
	const more = tab === "people" ? offered.people.more : offered.groups.more;

	return (
		<>
			<DropdownMenu.Group className="flex flex-col">
				<DropdownMenu.Label className={MENU_TITLE}>Share with</DropdownMenu.Label>
				<DropdownMenu.CheckboxItem
					checked={chosen.everyone}
					disabled={off}
					onCheckedChange={(on) => change({ ...chosen, everyone: on })}
					className={ROW}
				>
					<Box on={chosen.everyone} phone={false} />
					<span className="min-w-0 flex-1">Everyone in this workspace</span>
					{offered.everyone === undefined ? null : (
						<>
							{" "}
							<span className={COUNT}>{offered.everyone}</span>
						</>
					)}
				</DropdownMenu.CheckboxItem>
			</DropdownMenu.Group>
			{tab === null ? null : (
				<>
					<DropdownMenu.Separator className={RULE} />
					{offered.tabs ? (
						<DropdownMenu.RadioGroup
							value={tab}
							onValueChange={(value) => offered.setTab(value === "people" ? "people" : "groups")}
							className={`${TRACK} mx-1 mt-1 mb-2.5`}
						>
							{TABS.map((each) => (
								<DropdownMenu.RadioItem
									key={each.value}
									value={each.value}
									className={`${TAB} ${tab === each.value ? TAB_ON : TAB_OFF}`}
								>
									<span>{each.label}</span>{" "}
									<span className={tabCount(tab === each.value)}>{offered.counts[each.value]}</span>
								</DropdownMenu.RadioItem>
							))}
						</DropdownMenu.RadioGroup>
					) : null}
					<label className="mx-1 mb-2 flex h-10 shrink-0 items-center gap-2.5 rounded-lg border border-(--loopback-find-edge,#ffffff1a) bg-(--loopback-find,#ffffff0a) px-3">
						<Magnifier size={15} />
						<input
							type="text"
							aria-label={FIND[tab]}
							placeholder={FIND[tab]}
							value={offered[tab].query}
							onChange={(event) => offered[tab].setQuery(event.target.value)}
							onKeyDown={ownKeys}
							className="min-w-0 flex-1 bg-transparent text-[15px] leading-[22px] text-kumo-default outline-none placeholder:text-(--loopback-find-hint,#8b8b93)"
						/>
					</label>
					{/* Seven groups at most, or five people and a part, scrolling, so "They can" stays in
					    view beside a long list; at the top of each list as its tab opens. */}
					<DropdownMenu.Group
						key={tab}
						className="flex max-h-[320px] shrink-0 flex-col gap-0.5 overflow-y-auto"
					>
						{tab === "people"
							? offered.people.shown.map((person) => {
									const on = chosen.people.has(person.id);

									return (
										<DropdownMenu.CheckboxItem
											key={person.id}
											checked={on}
											disabled={off || (sharing.full && !on)}
											onCheckedChange={(next) => change(withPerson(chosen, person.id, next))}
											className={PERSON_ROW}
										>
											<Box on={on} phone={false} />
											<Avatar person={person} />
											<Named person={person} phone={false} />
										</DropdownMenu.CheckboxItem>
									);
								})
							: offered.groups.shown.map((group) => {
									const on = chosen.groups.includes(group.id);

									return (
										<DropdownMenu.CheckboxItem
											key={group.id}
											checked={on}
											disabled={off}
											onCheckedChange={(next) => change(toggled(chosen, group.id, next))}
											className={ROW}
										>
											<Box on={on} phone={false} />
											<GroupTile />
											<span className="min-w-0 flex-1 truncate">{group.name}</span>{" "}
											<span className={COUNT}>{group.members.length}</span>
										</DropdownMenu.CheckboxItem>
									);
								})}
						{more === 0 ? null : (
							<DropdownMenu.Item
								closeOnClick={false}
								onClick={offered[tab].showMore}
								className={`${ROW} text-[15px] leading-[22px] font-medium text-kumo-subtle`}
							>
								Show {more} more
							</DropdownMenu.Item>
						)}
					</DropdownMenu.Group>
				</>
			)}
			{sharing.groupsFailed === null ? null : (
				<div className="px-3 py-1.5">
					<Failed failed={sharing.groupsFailed} />
				</div>
			)}
			<DropdownMenu.Separator className={RULE} />
			<DropdownMenu.Group className="flex flex-col gap-2.5 px-3 pt-2 pb-1.5">
				<DropdownMenu.Label className="text-[15px] leading-[22px] font-semibold text-kumo-subtle">
					They can
				</DropdownMenu.Label>
				<DropdownMenu.RadioGroup
					value={canOf(sharing)}
					disabled={off}
					onValueChange={(value) => {
						if (!sharing.hook) {
							change({ ...chosen, canDecide: value === "answer" });
						}
					}}
					className={SEGMENTS}
				>
					{(sharing.hook ? SEE_ONLY : CAN).map((can) => (
						<DropdownMenu.RadioItem
							key={can.value}
							value={can.value}
							className={`${SEGMENT} ${canOf(sharing) === can.value ? SEGMENT_ON : SEGMENT_OFF}`}
						>
							{can.label}
						</DropdownMenu.RadioItem>
					))}
				</DropdownMenu.RadioGroup>
				{sharing.hook ? <p className={NOTE_LINE}>{HOOK_LINE}</p> : null}
			</DropdownMenu.Group>
		</>
	);
}

/** A row of the phone's sheet, as FDW-0 sets it, filled while ticked: 52 high, a person's 60. */
const SHEET_ROW =
	"flex w-full shrink-0 cursor-pointer items-center gap-3.5 rounded-[10px] px-3 text-left text-[17px] leading-6 text-kumo-default transition-colors hover:bg-(--loopback-snooze-on,#ffffff14) disabled:cursor-default aria-busy:cursor-default aria-checked:bg-(--loopback-snooze-on,#ffffff14)";

const SHEET_COUNT = "shrink-0 text-[16px] leading-6 text-kumo-subtle tabular-nums";

const SHEET_SEGMENT =
	"flex h-11 flex-1 basis-0 cursor-pointer items-center justify-center rounded-lg text-[16px] leading-6 font-medium whitespace-nowrap text-kumo-subtle disabled:cursor-default aria-busy:cursor-default aria-checked:bg-(--loopback-header-open,#ffffff1f) aria-checked:text-kumo-default";

/**
 * A choice of who, on the phone's sheet: a box, what it is (a group's tile or a person's avatar
 * `lead`ing its name), and how many it reaches.
 */
function SheetChoice({
	on,
	busy,
	disabled,
	onToggle,
	count,
	lead,
	tall = false,
	children,
}: {
	readonly on: boolean;
	/** Whether a change is on its way, which leaves the focus on the choice that made it. */
	readonly busy: boolean;
	readonly disabled: boolean;
	readonly onToggle: () => void;
	readonly count: number | undefined;
	readonly lead?: ReactNode;
	/** A person's, with room for their email under their name. */
	readonly tall?: boolean;
	readonly children: ReactNode;
}) {
	return (
		<button
			type="button"
			role="checkbox"
			aria-checked={on}
			{...busyButton({ busy, disabled, onClick: onToggle })}
			className={`${SHEET_ROW} ${tall ? "h-[60px]" : "h-[52px]"}`}
		>
			<Box on={on} phone />
			{lead}
			{children}
			{count === undefined ? null : (
				<>
					{" "}
					<span className={SHEET_COUNT}>{count}</span>
				</>
			)}
		</button>
	);
}

/** The Share sheet's choices: the menu's, at a thumb's size, as FDW-0 and JBQ-0 draw them. */
function SheetChoices({ sharing }: { readonly sharing: Sharing }) {
	const offered = useOffered(sharing);
	const { chosen, change, busy } = sharing;
	const off = !offered.ready;
	const canId = useId();
	const tabsId = useId();
	const { tab } = offered;
	const more = tab === "people" ? offered.people.more : offered.groups.more;

	return (
		<div className="flex flex-col">
			<SheetChoice
				on={chosen.everyone}
				busy={busy}
				disabled={off}
				onToggle={() => change({ ...chosen, everyone: !chosen.everyone })}
				count={offered.everyone}
			>
				<span className="min-w-0 flex-1 truncate">Everyone in this workspace</span>
			</SheetChoice>
			{tab === null ? null : (
				<>
					<hr className={SHEET_RULE} />
					{offered.tabs ? (
						<div role="tablist" aria-label="Share with" className={`${TRACK} mx-3 mt-1 mb-2.5`}>
							{TABS.map((each) => (
								<button
									key={each.value}
									type="button"
									role="tab"
									id={`${tabsId}-${each.value}`}
									aria-selected={tab === each.value}
									aria-controls={`${tabsId}-list`}
									onClick={() => offered.setTab(each.value)}
									className={`flex h-11 cursor-pointer items-center gap-1.5 rounded-full px-5 text-[16px] leading-[22px] font-medium whitespace-nowrap ${
										tab === each.value
											? "bg-(--loopback-header-open,#ffffff1f) text-kumo-default"
											: "text-kumo-subtle"
									}`}
								>
									<span>{each.label}</span>{" "}
									<span className={tabCount(tab === each.value)}>{offered.counts[each.value]}</span>
								</button>
							))}
						</div>
					) : null}
					<div
						id={`${tabsId}-list`}
						role={offered.tabs ? "tabpanel" : undefined}
						aria-labelledby={offered.tabs ? `${tabsId}-${tab}` : undefined}
						className="flex flex-col"
					>
						{/* The field's words stay at 16px, as a phone zooms into a field set smaller. */}
						<label className="mx-3 mb-2 flex h-[46px] shrink-0 items-center gap-2.5 rounded-lg border border-(--loopback-find-edge,#ffffff1a) bg-(--loopback-find,#ffffff0a) px-3">
							<Magnifier size={15} />
							<input
								type="text"
								aria-label={FIND[tab]}
								placeholder={FIND[tab]}
								value={offered[tab].query}
								onChange={(event) => offered[tab].setQuery(event.target.value)}
								className="min-w-0 flex-1 bg-transparent text-[16px] leading-6 text-kumo-default outline-none placeholder:text-(--loopback-find-hint,#8b8b93)"
							/>
						</label>
						{/* Six groups at most, or five people and a part, scrolling, so the sheet fits a phone
						    with "They can" in view; at the top of each list as its tab opens. */}
						<div key={tab} className="flex max-h-[322px] shrink-0 flex-col gap-0.5 overflow-y-auto">
							{tab === "people"
								? offered.people.shown.map((person) => {
										const on = chosen.people.has(person.id);

										return (
											<SheetChoice
												key={person.id}
												on={on}
												busy={busy && (on || !sharing.full)}
												disabled={off || (sharing.full && !on)}
												onToggle={() => change(withPerson(chosen, person.id, !on))}
												count={undefined}
												lead={<Avatar person={person} />}
												tall
											>
												<Named person={person} phone />
											</SheetChoice>
										);
									})
								: offered.groups.shown.map((group) => {
										const on = chosen.groups.includes(group.id);

										return (
											<SheetChoice
												key={group.id}
												on={on}
												busy={busy}
												disabled={off}
												onToggle={() => change(toggled(chosen, group.id, !on))}
												count={group.members.length}
												lead={<GroupTile />}
											>
												<span className="min-w-0 flex-1 truncate">{group.name}</span>
											</SheetChoice>
										);
									})}
							{more === 0 ? null : (
								<button
									type="button"
									onClick={offered[tab].showMore}
									className="flex h-[52px] w-full shrink-0 cursor-pointer items-center rounded-[10px] px-3 text-left text-[16px] leading-6 font-medium text-kumo-subtle"
								>
									Show {more} more
								</button>
							)}
						</div>
					</div>
				</>
			)}
			{sharing.groupsFailed === null ? null : (
				<div className="px-3 py-2">
					<Failed failed={sharing.groupsFailed} />
				</div>
			)}
			<hr className={SHEET_RULE} />
			<div className="flex flex-col gap-2.5 px-3 pt-2 pb-1">
				<span id={canId} className="text-[16px] leading-6 font-semibold text-kumo-subtle">
					They can
				</span>
				<div
					role="radiogroup"
					aria-labelledby={canId}
					className="flex gap-[3px] rounded-[11px] border border-(--loopback-snooze-edge,#ffffff1f) bg-(--loopback-button,#ffffff0a) p-[3px]"
				>
					{(sharing.hook ? SEE_ONLY : CAN).map((can) => (
						<button
							key={can.value}
							type="button"
							role="radio"
							aria-checked={canOf(sharing) === can.value}
							{...busyButton({
								busy,
								disabled: off,
								onClick: () => {
									if (!sharing.hook) {
										change({ ...chosen, canDecide: can.value === "answer" });
									}
								},
							})}
							className={SHEET_SEGMENT}
						>
							{can.label}
						</button>
					))}
				</div>
				{sharing.hook ? <p className={NOTE_LINE}>{HOOK_LINE}</p> : null}
			</div>
		</div>
	);
}

/**
 * Share for the ask's owner, keyed to the ask, so nothing chosen on one carries to the next: the button
 * in the card's header, beside Snooze, with its menu under it, as EXI-0 draws it, and on a phone the
 * people in the bar at the top with the menu as a sheet from the foot of the screen, with the same
 * choices, as FDW-0 draws it. Either stays open as each change goes.
 *
 * The button says whom the ask is shared with (FA3-0's "Design"), or on a wide screen "Share", and
 * describes everyone it is shared with and what they can do (`whoCan`), the whole line its tooltip there
 * (`sharedLine`).
 *
 * It is the same button in both, and what is open stays what it was opened as, a menu or a sheet, with
 * what was typed in it: somebody who zooms in to read it, or turns their phone, still has it.
 */
function Share({ ask }: { readonly ask: KnownAsk }) {
	const wide = useWide();
	const sharing = useSharing(ask);
	const [openAs, setOpenAs] = useState<"menu" | "sheet">("menu");
	// Whether it was open as the button was pressed: the press then only closes it.
	const wasOpen = useRef(false);
	const described = useId();
	const inMenu = sharing.open && openAs === "menu";
	const inSheet = sharing.open && openAs === "sheet";

	const show = (as: "menu" | "sheet") => {
		setOpenAs(as);
		sharing.setOpen(true);
	};

	const failed =
		sharing.failed === null ? null : (
			<div className="px-3 pb-2">
				<Failed failed={sharing.failed} />
			</div>
		);

	return (
		<>
			{wide && !inSheet ? <Failed failed={sharing.failed} /> : null}
			<Detail id={described} detail={sharing.detail} />
			<DropdownMenu
				open={inMenu}
				onOpenChange={(next) => {
					if (!next) {
						sharing.setOpen(false);
					} else if (wide) {
						show("menu");
					}
				}}
			>
				<DropdownMenu.Trigger>
					<button
						type="button"
						aria-label={
							sharing.shared ? `Shared with ${sharing.label}` : wide ? undefined : "Share"
						}
						aria-describedby={sharing.detail === null ? undefined : described}
						{...(wide ? {} : { "aria-haspopup": "dialog", "aria-expanded": sharing.open })}
						title={wide ? (sharing.line ?? undefined) : undefined}
						onPointerDown={() => {
							wasOpen.current = sharing.open;
						}}
						onKeyDown={() => {
							// A pointer that was dragged off the button before it was let go made no click.
							wasOpen.current = false;
						}}
						onClick={() => {
							if (!wide && !wasOpen.current) {
								show("sheet");
							}

							wasOpen.current = false;
						}}
						className={
							wide
								? `${BUTTON} ${OPENED} h-9`
								: `flex h-11 min-w-11 items-center justify-center gap-2 rounded-[10px] bg-(--loopback-bar-button,#ffffff1f) text-[15px] leading-[22px] font-medium whitespace-nowrap text-kumo-default ${
										sharing.shared ? "max-w-40 px-3" : "shrink-0"
									}`
						}
					>
						<People size={wide ? 16 : 22} stroke={wide ? 2 : 1.9} />
						{wide ? (
							sharing.label
						) : sharing.shared ? (
							<span className="min-w-0 truncate">{sharing.label}</span>
						) : null}
					</button>
				</DropdownMenu.Trigger>
				<DropdownMenu.Portal>
					<DropdownMenu.Positioner side="bottom" align="end" sideOffset={7} className="z-50">
						<DropdownMenu.Popup className={`${MENU} ${FITTED}`}>
							{wide ? null : failed}
							<MenuChoices sharing={sharing} />
						</DropdownMenu.Popup>
					</DropdownMenu.Positioner>
				</DropdownMenu.Portal>
			</DropdownMenu>
			<BottomSheet menu open={inSheet} onClose={() => sharing.setOpen(false)} title="Share with">
				{failed}
				<SheetChoices sharing={sharing} />
			</BottomSheet>
		</>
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
	const { groups } = useGroups(ask.audience.groups.length > 0);
	const { people } = usePeople(peopleOf(ask.audience).length > 0);
	const named = sharedWith(ask.audience, groups ?? [], people ?? []);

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
