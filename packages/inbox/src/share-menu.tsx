import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { DropdownMenu, Loader } from "@cloudflare/kumo";
import { Popover } from "@cloudflare/kumo/primitives/popover";
import { LIMITS } from "@loopbacktools/client";
import type { ApiError, Group, GroupList, PeopleList, Person } from "@loopbacktools/client";
import { Cause, Data, Effect, Exit, Option } from "effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { use, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { busyButton } from "./busy.ts";
import { useClient, useGroupsAgain } from "./context.tsx";
import { useWide } from "./hooks.ts";
import { initials, PictureEdge } from "./people.tsx";
import { reasonOf } from "./refusal.ts";
import { BottomSheet } from "./sheet.tsx";
import { BUTTON, Failed, MENU, MENU_TITLE, OPENED, RULE, SHEET_RULE, FITTED } from "./snooze.tsx";
import { groupsAtom, peopleAtom } from "./state.ts";

/** Whom something is shared with, by id. */
export interface Reach {
	/** Everyone in the workspace. */
	readonly everyone: boolean;
	readonly groups: ReadonlyArray<string>;
	readonly people: ReadonlyArray<string>;
}

/** Whom something is shared with, and what they can do with it, as the Share menu holds it. */
export interface Chosen {
	/** Everyone in the workspace. */
	readonly everyone: boolean;
	/** Groups, by id. */
	readonly groups: ReadonlyArray<string>;
	/** People, by id. */
	readonly people: ReadonlySet<string>;
	/** What they can do, by the value of its choice, or `null` where they can't all do the same. */
	readonly can: string | null;
}

/** One of the things those it is shared with can do. */
export interface Can {
	readonly value: string;
	/** As "They can" offers it: "Can comment". */
	readonly label: string;
	/** As a line about them ends: "they can comment". */
	readonly does: string;
}

/** A change that wasn't made, and why, in the words the menu says it with. */
export class NotShared extends Data.TaggedError("NotShared")<{ readonly said: string }> {}

/** What is shared, and how: what the Share menu is given. */
export interface Shareable {
	/** Whom it is shared with now, as the server last said. */
	readonly shared: Chosen;
	/** Whose it is, who is never offered; none where it is no one's. */
	readonly owner?: string | undefined;
	/** Who is choosing, by id, where they may be offered: their row says "You". */
	readonly me?: string | undefined;
	/** What "They can" offers. One alone is said, and nothing offered (`onlyOf`). */
	readonly can: ReadonlyArray<Can>;
	/** The line under what they can do. */
	readonly note?: string | undefined;
	/**
	 * Whether somebody it is shared with who has left the workspace, or a group since deleted, is still
	 * listed, as "Former member" or "Deleted group", until they are unticked, so what is still shared never
	 * looks as if it weren't. Otherwise they are left out, and go with the next change.
	 */
	readonly keepsFormer?: boolean;
	/** Makes a change: whom it is shared with from then on, or `null` where the person has to sign in again. */
	readonly send: (
		next: Chosen,
		/** `next`'s groups and people, but those the workspace no longer lists, unless they are kept. */
		reach: Reach,
	) => Effect.Effect<Chosen | null, ApiError | NotShared>;
}

/** A person the menu lists, who may have left the workspace. */
interface Someone extends Person {
	readonly former?: true;
}

/** Someone it is shared with whom the workspace no longer lists. */
const formerMember = (id: string): Someone => ({
	id,
	name: "Former member",
	email: "No longer in this workspace",
	former: true,
});

/** A group the menu lists, which may have been deleted. */
interface SomeGroup extends Group {
	readonly former?: true;
}

/** A group it is shared with that the workspace no longer lists. */
const deletedGroup = (id: string): SomeGroup => ({
	id,
	name: "Deleted group",
	members: [],
	former: true,
});

/**
 * Whom the menu's choices reach: the groups `/groups` still lists (`known`), each once, as a group since
 * removed would have Loopback refuse the whole of it; and the people `/people` still lists (`listed`),
 * sorted, for the same reason, or all those chosen where it couldn't say, for Loopback to check. All of
 * both where those that are gone are kept.
 */
export const reachOf = (
	chosen: Omit<Chosen, "can">,
	known: ReadonlyArray<Group> | undefined,
	listed: ReadonlyArray<Person> | undefined,
): Reach => {
	const groups = known === undefined ? undefined : new Set(known.map((group) => group.id));
	const people = listed === undefined ? undefined : new Set(listed.map((person) => person.id));

	return {
		everyone: chosen.everyone,
		groups: [...new Set(chosen.groups)].filter((id) => groups === undefined || groups.has(id)),
		people: [...chosen.people].filter((id) => people === undefined || people.has(id)).toSorted(),
	};
};

/**
 * A person as the Share control names them: by their name, or by their id where they have none or
 * it is blank.
 */
const nameOf = (person: Person): string => person.name?.trim() || person.id;

/**
 * Whom a share reaches beyond the workspace, by name: its groups, then its people, as `/groups`
 * and `/people` list them. A group or a person they don't list, one since removed, names no one.
 */
const namesOf = (
	reach: Reach,
	groups: ReadonlyArray<Group>,
	people: ReadonlyArray<Person>,
): ReadonlyArray<string> => [
	...reach.groups.flatMap((id) => {
		const group = groups.find((each) => each.id === id);

		return group === undefined ? [] : [group.name];
	}),
	...reach.people.flatMap((id) => {
		const person = people.find((each) => each.id === id);

		return person === undefined ? [] : [nameOf(person)];
	}),
];

/** Whom a share reaches, in a word or two, or `null` for no one: as `shareLabel` names it. */
export const sharedWith = (
	reach: Reach,
	groups: ReadonlyArray<Group>,
	people: ReadonlyArray<Person>,
): string | null => {
	if (reach.everyone) {
		return "Everyone";
	}

	const [first, ...rest] = namesOf(reach, groups, people);

	if (first === undefined) {
		return null;
	}

	return rest.length === 0 ? first : `${first} +${rest.length}`;
};

/**
 * What the Share button says: "Share" while it is shared with no one; otherwise "Everyone",
 * the one group's or person's name, or the first's and how many more ("Design +2"), groups before
 * people.
 */
export const shareLabel = (
	reach: Reach,
	groups: ReadonlyArray<Group>,
	people: ReadonlyArray<Person>,
): string => sharedWith(reach, groups, people) ?? "Share";

/** How many a share reaches, where none of them can be named: "2 people", "1 group", "1 group, 2 people". */
const countLabel = ({ groups, people }: Reach): string =>
	[
		...(groups.length === 0
			? []
			: [`${groups.length} ${groups.length === 1 ? "group" : "groups"}`]),
		...(people.length === 0
			? []
			: [`${people.length} ${people.length === 1 ? "person" : "people"}`]),
	].join(", ");

/** Names in a line: "Design", "Design and Priya Shah", "Design, Backend and Priya Shah". */
const inLine = (names: ReadonlyArray<string>): string => {
	const rest = names.slice(0, -1);
	const last = names.at(-1) ?? "";

	return rest.length === 0 ? last : `${rest.join(", ")} and ${last}`;
};

/**
 * Everyone a share reaches, by name, and what they can do ("Design and Priya Shah · they can answer"),
 * or `null` for no one. `can` is left out where they can't all do the same. What the Share button
 * describes, after its name has said "Shared with" and the first.
 */
const whoCan = (
	reach: Reach,
	groups: ReadonlyArray<Group>,
	people: ReadonlyArray<Person>,
	can: string | undefined,
): string | null => {
	const names = reach.everyone ? ["everyone in this workspace"] : namesOf(reach, groups, people);

	if (names.length === 0) {
		return null;
	}

	return can === undefined ? inLine(names) : `${inLine(names)} · they can ${can}`;
};

/**
 * The shared-with line: everyone a share reaches and what they can do (`whoCan`), as a line
 * ("Shared with Design and Priya Shah · they can answer"), or `null` for no one. The wide Share
 * button's tooltip, where the button names only the first.
 */
export const sharedLine = (
	reach: Reach,
	groups: ReadonlyArray<Group>,
	people: ReadonlyArray<Person>,
	can: string | undefined,
): string | null => {
	const who = whoCan(reach, groups, people, can);

	return who === null ? null : `Shared with ${who}`;
};

/** Whether two lists of ids hold the same ids. */
const sameIds = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
	a.length === b.length && a.every((id) => b.includes(id));

/** Whether two shares reach the same people the same way. */
const sameChosen = (a: Chosen, b: Chosen): boolean =>
	a.everyone === b.everyone &&
	a.can === b.can &&
	sameIds(a.groups, b.groups) &&
	sameIds([...a.people], [...b.people]);

/** Whether a share reaches no one. */
export const nobody = (reach: Reach): boolean =>
	!reach.everyone && reach.groups.length === 0 && reach.people.length === 0;

/** The groups of a workspace not asked for: nothing on screen needs their names. */
const UNREAD = Atom.make(AsyncResult.initial<GroupList, ApiError>());

/** The people of a workspace not asked for: nothing on screen needs their names. */
const UNLISTED = Atom.make(AsyncResult.initial<PeopleList, ApiError>());

/** The workspace's groups as the Share control reads them. */
export interface Groups {
	/** Once `/groups` has listed them. */
	readonly groups: ReadonlyArray<Group> | undefined;
	/** Why they didn't load, where they didn't. */
	readonly failed: string | null;
	/** Asks for them afresh. */
	readonly refresh: () => void;
}

/**
 * The workspace's groups, once `/groups` has listed them (the last list while it is asked again), or
 * why it couldn't. Asked for only while `wanted`: what is shared with no group needs no names, so
 * most of it opens without the request.
 */
export const useGroups = (wanted: boolean): Groups => {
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
export interface Listed {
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
export const usePeople = (wanted: boolean): Listed => {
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

/** A share, as the Share menu and its phone sheet are drawn from it. */
interface Sharing {
	/** What the button says (`shareLabel`). */
	readonly label: string;
	/** Everyone it is shared with and what they can do: the wide button's tooltip (`sharedLine`). */
	readonly line: string | null;
	/** The same, as the button describes it to a screen reader after its name (`whoCan`). */
	readonly detail: string | null;
	/** Whether it is shared with anyone. */
	readonly shared: boolean;
	/** The choices as the person last made them, or as Loopback last said. */
	readonly chosen: Chosen;
	/** What "They can" offers, and the line under it. */
	readonly can: ReadonlyArray<Can>;
	readonly note: string | undefined;
	/** The workspace's groups, once listed. */
	readonly groups: ReadonlyArray<SomeGroup> | undefined;
	/** Why the groups didn't load, where they didn't. */
	readonly groupsFailed: string | null;
	/** How many people the workspace lists, once it has. */
	readonly everyone: number | undefined;
	/** Everyone who may be chosen, once listed. */
	readonly others: ReadonlyArray<Someone>;
	/** Who is choosing, where they are among those. */
	readonly me: string | undefined;
	/**
	 * Whether as many people are ticked as may be (`LIMITS.audiencePeople`): no one else can be ticked
	 * until someone is unticked.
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
 * Shares something as the person chooses, each change sent as they make it (`send`). Each send reads
 * `/groups` and `/people` again first, for the menu too, and drops the groups and people they no longer
 * list, one removed while the menu was open among them. Where the person has to sign in again, nothing
 * changes here and nothing is said: the menu closes for the host's prompt, to be opened again once they
 * have. Any other refusal says why, in one line. What they can do means nothing while it is shared with no
 * one, so a choice of it then is held until someone is chosen.
 */
const useSharing = ({
	shared,
	owner,
	me,
	can,
	note,
	keepsFormer = false,
	send,
}: Shareable): Sharing => {
	const groupsAgain = useGroupsAgain();
	const peopleAgain = usePeopleAgain();
	const [open, setOpenState] = useState(false);
	// Whether the menu has been opened: its groups are read from then on, as it closes too.
	const [opened, setOpened] = useState(false);
	// As Loopback last said, by the host's own reads or a change's answer.
	const [current, setCurrent] = useState<Chosen>(shared);
	const [heard, setHeard] = useState<Chosen>(shared);
	const [pending, setPending] = useState<Chosen | null>(null);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);

	if (!sameChosen(heard, shared)) {
		setHeard(shared);
		setCurrent(shared);
		setPending(null);
	}

	// Names for the button where it is shared with groups or people, and the choices once the menu opens.
	const wanted = opened || current.groups.length > 0;
	const { groups, failed: groupsFailed, refresh } = useGroups(wanted);
	const peopleWanted = opened || current.people.size > 0;

	const { people, settled: peopleSettled, refresh: refreshPeople } = usePeople(peopleWanted);

	// People it is shared with that the list read so far doesn't hold, such as someone who joined after it
	// was read: `/people` is read once more for each distinct set of them, never again for the same set, so
	// someone truly gone stays unlisted after that one read. So too the groups, where a deleted one is kept.
	const missing =
		people === undefined
			? []
			: [...current.people].filter((id) => !people.some((person) => person.id === id));

	const missingGroups =
		groups === undefined || !keepsFormer
			? []
			: [...new Set(current.groups)].filter((id) => !groups.some((group) => group.id === id));

	const missingKey = [...missing, ...missingGroups].toSorted().join("\n");

	const [reread, setReread] = useState("");

	useEffect(() => {
		if (missingKey === "") {
			return;
		}

		const key = missingKey;
		let live = true;

		const again = Effect.all(
			[
				...(missing.length === 0 ? [] : [peopleAgain]),
				// Where they can't be read, the menu says so.
				...(missingGroups.length === 0 ? [] : [Effect.ignore(groupsAgain)]),
			],
			{ concurrency: "unbounded" },
		);

		void Effect.runPromise(again).then(() => {
			if (live) {
				setReread(key);
			}
		});

		return () => {
			live = false;
		};
		// Both are new effects each render; the set of missing ids is what triggers a read.
		// oxlint-disable-next-line react-hooks/exhaustive-deps
	}, [missingKey]);

	const isReread = missingKey === "" || reread === missingKey;

	const listed: ReadonlyArray<Someone> | undefined =
		people !== undefined && keepsFormer && isReread
			? [...people, ...missing.map(formerMember)]
			: people;

	const offered: ReadonlyArray<SomeGroup> | undefined =
		groups !== undefined && isReread ? [...groups, ...missingGroups.map(deletedGroup)] : groups;

	const known = offered ?? [];
	const reach = { ...current, people: [...current.people] };
	const named = sharedWith(reach, known, listed ?? []);

	// While that read is out, a share naming people is never "Share": it counts them instead. Nor is one that
	// keeps whoever is gone, while the names are read or where they can't be.
	const label =
		named !== null
			? named
			: keepsFormer && !nobody(reach)
				? countLabel(reach)
				: isReread
					? null
					: countLabel({ everyone: false, groups: [], people: missing });

	const does = can.find((each) => each.value === current.can)?.does;
	const chosen = pending ?? current;

	const change = (next: Chosen) => {
		if (groups === undefined || busy) {
			return;
		}

		const reaches = (each: Chosen) =>
			keepsFormer ? reachOf(each, undefined, undefined) : reachOf(each, groups, listed);

		const isUnshared = nobody(reaches(next));

		if (isUnshared && nobody(reaches(current))) {
			setPending(next);

			return;
		}

		setPending(next);
		setBusy(true);
		setFailed(null);

		// What is sent names only the groups and people `/groups` and `/people` list now, read as it
		// is sent, or all those chosen where those that are gone are kept.
		const fresh = Effect.all([groupsAgain, peopleAgain], { concurrency: "unbounded" });

		const sending = Effect.flatMap(fresh, ([groupList, peopleNow]) =>
			send(
				next,
				keepsFormer
					? reachOf(next, undefined, undefined)
					: reachOf(next, groupList.groups, peopleNow),
			),
		);

		void Effect.runPromiseExit(sending).then((exit) => {
			setBusy(false);
			setPending(null);

			if (Exit.isFailure(exit)) {
				const refused = Option.getOrUndefined(Exit.findErrorOption(exit));

				setFailed(
					refused !== undefined && "said" in refused
						? refused.said
						: `It was not ${isUnshared ? "unshared" : "shared"}. ${reasonOf(Cause.squash(exit.cause))}`,
				);

				return;
			}

			// The host is asking the person to sign in again.
			if (exit.value === null) {
				setOpenState(false);

				return;
			}

			setCurrent(exit.value);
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
		line: sharedLine(reach, known, listed ?? [], does),
		detail: whoCan(reach, known, listed ?? [], does),
		shared: label !== null,
		chosen,
		can,
		note,
		groups: offered,
		groupsFailed,
		everyone: people?.length,
		others: (listed ?? []).filter((person) => person.id !== owner),
		me,
		full: reachOf(chosen, known, listed).people.length >= LIMITS.audiencePeople,
		peopleSettled,
		busy,
		failed,
		change,
		open,
		setOpen,
	};
};

/** The people the boards draw on Share, on its button, in the phone's bar and beside a closed ask. */
export function People({ size, stroke }: { readonly size: number; readonly stroke: number }) {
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
 * first, then whoever is choosing (`me`), then by name. The order is the one the menu opened with, so nothing moves under the
 * pointer as it is ticked.
 */
const useFound = <T extends { readonly id: string }>(
	all: ReadonlyArray<T>,
	words: (each: T) => ReadonlyArray<string>,
	first: ReadonlySet<string>,
	me?: string,
): Found<T> => {
	const [query, setQueryState] = useState("");
	const [pages, setPages] = useState(1);
	const typed = query.trim().toLowerCase();

	const matched = all
		.filter((each) => words(each).some((word) => word.toLowerCase().includes(typed)))
		.toSorted(
			(a, b) =>
				Number(first.has(b.id)) - Number(first.has(a.id)) ||
				Number(b.id === me) - Number(a.id === me) ||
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
	readonly groups: Found<SomeGroup>;
	readonly people: Found<Someone>;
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
	const { others, me } = sharing;
	const nobodyListed = sharing.everyone === 0;
	const answered = sharing.groups !== undefined && sharing.peopleSettled;
	const offerGroups = answered && !nobodyListed && groups.length > 0;
	const offerPeople = answered && others.length > 0;

	const groupsFound = useFound(groups, (group) => [group.name], first);

	const peopleFound = useFound(
		others,
		(person) => [
			nameOf(person),
			...(person.id === me ? ["You"] : []),
			...(person.email === undefined ? [] : [person.email]),
		],
		first,
		me,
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
		everyone: nobodyListed ? undefined : sharing.everyone,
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

/** Someone to share with, as a square tile of their initials, or of a line for one who has left, at 28. */
function Avatar({ person }: { readonly person: Someone }) {
	const tone = AVATAR_TONES[hashOf(person.id) % AVATAR_TONES.length] ?? AVATAR_TONES[0];

	return (
		<span
			aria-hidden
			className={`relative flex size-7 shrink-0 items-center justify-center rounded-lg text-[14px] leading-[18px] font-semibold text-(--loopback-share-avatar-text,#f3f2ef) ${tone}`}
		>
			{person.former ? <span className="h-[1.5px] w-2 bg-current" /> : lettersOf(person)}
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

/** Someone's or something's name, and a line under it where there is one, as J68-0 sets them. */
function Named({
	name,
	under,
	phone,
}: {
	readonly name: string;
	readonly under: string | undefined;
	readonly phone: boolean;
}) {
	return (
		<span className="flex min-w-0 flex-1 flex-col">
			<span
				className={`truncate ${phone ? "text-[17px] leading-6" : "text-[16px] leading-[22px]"}`}
			>
				{name}
			</span>
			{under === undefined ? null : (
				<>
					{" "}
					<span className="truncate text-[14px] leading-5 text-kumo-subtle">{under}</span>
				</>
			)}
		</span>
	);
}

/** A person as they are called to whoever reads it, by their id. */
const calledTo = (me: string | undefined, person: Person): string =>
	person.id === me ? "You" : nameOf(person);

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

/** The one thing they can do, where there is no choice of it. */
const onlyOf = (can: ReadonlyArray<Can>): Can | undefined =>
	can.length === 1 ? can[0] : undefined;

/** What the Share button is called, where its own words don't say it. */
const labelled = (
	{ shared, label }: Sharing,
	of: string | undefined,
	isIcon: boolean,
): string | undefined => {
	if (of !== undefined) {
		return shared ? `${of}, shared with ${label}` : `Share ${of}`;
	}

	return shared ? `Shared with ${label}` : isIcon ? "Share" : undefined;
};

/** The Share menu's choices, as EXI-0 draws them, with J68-0's and JI3-0's tabs over the lists. */
function MenuChoices({ sharing }: { readonly sharing: Sharing }) {
	const only = onlyOf(sharing.can);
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
											<Named
												name={calledTo(sharing.me, person)}
												under={person.email}
												phone={false}
											/>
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
											{group.former ? null : <span className={COUNT}>{group.members.length}</span>}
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
					{only === undefined ? "They can" : only.label}
				</DropdownMenu.Label>
				{only === undefined ? (
					<DropdownMenu.RadioGroup
						value={chosen.can}
						disabled={off}
						onValueChange={(value: string) => change({ ...chosen, can: value })}
						className={SEGMENTS}
					>
						{sharing.can.map((can) => (
							<DropdownMenu.RadioItem
								key={can.value}
								value={can.value}
								className={`${SEGMENT} ${chosen.can === can.value ? SEGMENT_ON : SEGMENT_OFF}`}
							>
								{can.label}
							</DropdownMenu.RadioItem>
						))}
					</DropdownMenu.RadioGroup>
				) : null}
				{sharing.note === undefined ? null : <p className={NOTE_LINE}>{sharing.note}</p>}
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
	const only = onlyOf(sharing.can);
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
												<Named name={calledTo(sharing.me, person)} under={person.email} phone />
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
												count={group.former ? undefined : group.members.length}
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
					{only === undefined ? "They can" : only.label}
				</span>
				{only === undefined ? (
					<div
						role="radiogroup"
						aria-labelledby={canId}
						className="flex gap-[3px] rounded-[11px] border border-(--loopback-snooze-edge,#ffffff1f) bg-(--loopback-button,#ffffff0a) p-[3px]"
					>
						{sharing.can.map((can) => (
							<button
								key={can.value}
								type="button"
								role="radio"
								aria-checked={chosen.can === can.value}
								{...busyButton({
									busy,
									disabled: off,
									onClick: () => change({ ...chosen, can: can.value }),
								})}
								className={SHEET_SEGMENT}
							>
								{can.label}
							</button>
						))}
					</div>
				) : null}
				{sharing.note === undefined ? null : <p className={NOTE_LINE}>{sharing.note}</p>}
			</div>
		</div>
	);
}

/**
 * Share: the button with its menu under it, as EXI-0 draws it, and on a phone the menu as a sheet from the
 * foot of the screen, with the same choices, as FDW-0 draws it. Either stays open as each change goes.
 *
 * The button says whom it is shared with (FA3-0's "Design"), or "Share", and describes everyone it is shared
 * with and what they can do (`whoCan`), the whole line its tooltip on a wide screen (`sharedLine`). In a
 * thread's bar (`inBar`) it is the people alone on a phone while the thread is shared with no one, and what
 * didn't go is said beside it. In a list, `of` names what it shares, for whoever hears the button alone.
 *
 * It is the same button in both, and what is open stays what it was opened as, a menu or a sheet, with
 * what was typed in it: somebody who zooms in to read it, or turns their phone, still has it.
 */
export function ShareMenu({
	inBar = false,
	of,
	...shareable
}: Shareable & { readonly inBar?: boolean; readonly of?: string }) {
	const wide = useWide();
	const sharing = useSharing(shareable);
	const [openAs, setOpenAs] = useState<"menu" | "sheet">("menu");
	// Whether it was open as the button was pressed: the press then only closes it.
	const wasOpen = useRef(false);
	const described = useId();
	const inMenu = sharing.open && openAs === "menu";
	const inSheet = sharing.open && openAs === "sheet";
	const isIcon = inBar && !wide;
	// Whether what didn't go is said beside the button, or in what is open.
	const isBeside = inBar ? wide && !inSheet : !sharing.open;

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
			{isBeside ? <Failed failed={sharing.failed} /> : null}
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
						aria-label={labelled(sharing, of, isIcon)}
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
							isIcon
								? `flex h-11 min-w-11 items-center justify-center gap-2 rounded-[10px] bg-(--loopback-bar-button,#ffffff1f) text-[15px] leading-[22px] font-medium whitespace-nowrap text-kumo-default ${
										sharing.shared ? "max-w-40 px-3" : "shrink-0"
									}`
								: `${BUTTON} ${OPENED} h-9`
						}
					>
						<People size={isIcon ? 22 : 16} stroke={isIcon ? 1.9 : 2} />
						{isIcon ? (
							sharing.shared ? (
								<span className="min-w-0 truncate">{sharing.label}</span>
							) : null
						) : (
							sharing.label
						)}
					</button>
				</DropdownMenu.Trigger>
				<DropdownMenu.Portal>
					<DropdownMenu.Positioner side="bottom" align="end" sideOffset={7} className="z-50">
						<DropdownMenu.Popup className={`${MENU} ${FITTED}`}>
							{isBeside ? null : failed}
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

/** Whom something is shared with, by id, and what each can do, in words ("Can view"). */
export interface Access {
	/** What everyone in the workspace can do, where it is shared with them. */
	readonly everyone?: string | undefined;
	readonly groups: ReadonlyMap<string, string>;
	readonly people: ReadonlyMap<string, string>;
}

/** One who has access, as a row that is only read. */
function Has({
	lead,
	name,
	under,
	count,
	phone,
}: {
	readonly lead: ReactNode;
	readonly name: string;
	readonly under: string;
	readonly count?: number | undefined;
	readonly phone: boolean;
}) {
	return (
		<li className={`flex shrink-0 items-center px-3 ${phone ? "h-[60px] gap-3.5" : "h-14 gap-3"}`}>
			{lead}
			<Named name={name} under={under} phone={phone} />
			{count === undefined ? null : (
				<>
					{" "}
					<span className={phone ? SHEET_COUNT : COUNT}>{count}</span>
				</>
			)}
		</li>
	);
}

interface AccessProps {
	readonly access: Access;
	/** Whose it is, by id: none where it is no one's. */
	readonly owner?: string | undefined;
	/** Who reads it, by id: their row says "You". */
	readonly me?: string | undefined;
	/**
	 * The line under the list, such as who can change it, by the owner's name: `undefined` where it is no
	 * one's, or they aren't listed. `null` for no line.
	 */
	readonly note: (owner: string | undefined) => string | null;
}

/** Everyone who has access and what they can do, to be read alone. */
function AccessRows({ access, owner, me, note, phone }: AccessProps & { readonly phone: boolean }) {
	const { groups, failed } = useGroups(access.groups.size > 0);
	const { people, settled } = usePeople(true);

	const someone = (id: string): Someone =>
		people?.find((person) => person.id === id) ?? formerMember(id);

	const owning = owner === undefined ? undefined : someone(owner);

	const line = note(owning === undefined || owning.former ? undefined : nameOf(owning));

	if (!settled || (access.groups.size > 0 && groups === undefined && failed === null)) {
		return (
			<div className="flex justify-center py-6">
				<Loader />
			</div>
		);
	}

	return (
		<>
			<ul className="flex max-h-[320px] shrink-0 flex-col gap-0.5 overflow-y-auto">
				{owning === undefined ? null : (
					<Has
						lead={<Avatar person={owning} />}
						name={calledTo(me, owning)}
						under="Owner"
						phone={phone}
					/>
				)}
				{access.everyone === undefined ? null : (
					<Has
						lead={<GroupTile />}
						name="Everyone in this workspace"
						under={access.everyone}
						count={people?.length}
						phone={phone}
					/>
				)}
				{(groups ?? []).flatMap(({ id, name, members }) => {
					const can = access.groups.get(id);

					return can === undefined
						? []
						: [
								<Has
									key={id}
									lead={<GroupTile />}
									name={name}
									under={can}
									count={members.length}
									phone={phone}
								/>,
							];
				})}
				{[...access.people].map(([id, can]) => (
					<Has
						key={id}
						lead={<Avatar person={someone(id)} />}
						name={calledTo(me, someone(id))}
						under={can}
						phone={phone}
					/>
				))}
			</ul>
			{failed === null ? null : (
				<div className="px-3 py-1.5">
					<Failed failed={failed} />
				</div>
			)}
			{line === null ? null : (
				<>
					<hr className={phone ? SHEET_RULE : `${RULE} border-0`} />
					<p className={`${NOTE_LINE} px-3 pt-1 pb-1.5`}>{line}</p>
				</>
			)}
		</>
	);
}

/**
 * Who has access, for somebody who can't change it: the Share button as it is for whoever can, with the
 * list to read under it, or in a sheet on a phone. `of` names what it is about, for whoever hears the
 * button alone.
 */
export function WhoHasAccess({ of, ...props }: AccessProps & { readonly of: string }) {
	const { access } = props;
	const wide = useWide();
	const [openAs, setOpenAs] = useState<"menu" | "sheet" | null>(null);
	const { groups } = useGroups(access.groups.size > 0);
	const { people } = usePeople(access.people.size > 0);

	const reach = {
		everyone: access.everyone !== undefined,
		groups: [...access.groups.keys()],
		people: [...access.people.keys()],
	};

	// Nothing to name while the names are read, or where none of them is listed any more.
	const named = sharedWith(reach, groups ?? [], people ?? []);
	const close = () => setOpenAs(null);

	return (
		<>
			<Popover.Root
				open={openAs === "menu"}
				onOpenChange={(next) => setOpenAs(next ? (wide ? "menu" : "sheet") : null)}
			>
				<Popover.Trigger
					aria-label={named === null ? `${of}, who has access` : `${of}, shared with ${named}`}
					className={`${BUTTON} ${OPENED} h-9 cursor-pointer`}
				>
					<People size={16} stroke={2} />
					{named ?? "Who has access"}
				</Popover.Trigger>
				<Popover.Portal>
					<Popover.Positioner side="bottom" align="end" sideOffset={7} className="z-50">
						<Popover.Popup className={`${MENU} ${FITTED}`}>
							<Popover.Title className={MENU_TITLE}>Who has access</Popover.Title>
							<AccessRows {...props} phone={false} />
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
			<BottomSheet menu open={openAs === "sheet"} onClose={close} title="Who has access">
				<AccessRows {...props} phone />
			</BottomSheet>
		</>
	);
}
