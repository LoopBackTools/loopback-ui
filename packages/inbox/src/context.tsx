import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { initialInbox } from "@loopbacktools/client";
import type { ApiError, Ask, AskRef, GroupList, InboxState, Update } from "@loopbacktools/client";
import { Effect, Option } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { createContext, use, useLayoutEffect } from "react";
import type { ComponentProps, ReactNode, RefObject } from "react";
import { refOf } from "./asks.ts";
import type { KnownAsk } from "./asks.ts";
import { PageMemoryContext, useHeldMemory } from "./memory.ts";
import { groupsAtom, inboxAtom, updateAtom } from "./state.ts";
import type { InboxClient } from "./state.ts";

export type { InboxClient };

const ClientContext = createContext<InboxClient | null>(null);

/**
 * A change run so that the server wanting a fresh sign-in asks the person to sign in again: some of
 * what the change gave back, or none where the server refused it so, and nothing changed. Any other
 * failure fails as the change did.
 */
export type SignInAgain = <A, E, R>(
	change: Effect.Effect<A, E, R>,
) => Effect.Effect<Option.Option<A>, E, R>;

/** Without a host's own, a change gives back what it gave, and fails as it failed. */
const plainSignInAgain: SignInAgain = (change) => Effect.map(change, Option.some);

const SignInAgainContext = createContext<SignInAgain>(plainSignInAgain);

/**
 * A person's picture, as an address an <img> can load: undefined where they have none, or aren't
 * known yet.
 */
export type PictureOf = (person: string) => string | undefined;

/** Without a host's own, no one has a picture, and everyone is drawn by their initials. */
const noPicture: PictureOf = () => undefined;

const PictureOfContext = createContext<PictureOf>(noPicture);

/**
 * Gives everything inside it the client the inbox reads and answers through. Hand over another
 * client, for another space or another person, and the inbox follows that one instead. A host that
 * asks the person to sign in again where the server wants it hands over its `signInAgain`, for the
 * changes the inbox makes that the server may refuse so. It holds what the person drafted and where
 * they were in each ask for as long as it is mounted (`PageMemory`), so going to another ask and back
 * finds them as they left it. A host that knows people's pictures hands over its `pictureOf`, and
 * the inbox draws each person it can by their picture rather than their initials.
 */
export function InboxProvider({
	client,
	signInAgain = plainSignInAgain,
	pictureOf = noPicture,
	children,
}: {
	readonly client: InboxClient;
	readonly signInAgain?: SignInAgain;
	readonly pictureOf?: PictureOf;
	readonly children: ReactNode;
}) {
	return (
		<PageMemoryContext value={useHeldMemory()}>
			<ClientContext value={client}>
				<SignInAgainContext value={signInAgain}>
					<PictureOfContext value={pictureOf}>{children}</PictureOfContext>
				</SignInAgainContext>
			</ClientContext>
		</PageMemoryContext>
	);
}

/** How the inbox runs a change the server may refuse for a stale sign-in: the host's, or a plain run. */
export const useSignInAgainPort = (): SignInAgain => use(SignInAgainContext);

/** Where a person's picture is, by their id: the host's, or none for anyone. */
export const usePictureOf = (): PictureOf => use(PictureOfContext);

/** The client the nearest `InboxProvider` holds. */
export const useClient = (): InboxClient => {
	const client = use(ClientContext);

	if (client === null) {
		throw new Error("Loopback's inbox renders inside an <InboxProvider>.");
	}

	return client;
};

/**
 * Reads the workspace's groups again, into `groupsAtom` for everything that shows them, and gives
 * back the list it read: what follows every change to the groups, so no page shows the list from
 * before it, and what a change that names groups sends from, so a group removed since the last read
 * is known to be gone.
 */
export const useGroupsAgain = (): Effect.Effect<GroupList, ApiError> => {
	const registry = use(RegistryContext);
	const groups = groupsAtom(useClient());

	return Effect.suspend(() => {
		registry.refresh(groups);

		return AtomRegistry.getResult(registry, groups, { suspendOnWaiting: true });
	});
};

/** The inbox as it stands, kept live while anything renders it. */
export const useInbox = (): InboxState =>
	AsyncResult.getOrElse(useAtomValue(inboxAtom(useClient())), () => initialInbox);

/** Whether Loopback has been updated under the page. */
export const useUpdate = (): Update =>
	AsyncResult.getOrElse(useAtomValue(updateAtom(useClient())), () => "none" as const);

/**
 * Where the inbox moves between asks: in the host's own routes, or anywhere else it likes. An ask
 * is named by its id and its owner, the person whose store holds it, as ids are unique only within
 * a store: a host keeps both, as the app keeps `/w/<space>/asks/<id>?owner=<owner>`.
 */
export interface InboxNavigation {
	/** The ask the person opened, or `null` for none. */
	readonly selected: AskRef | null;
	/** Opens an ask, or with `null` goes back to the list. */
	readonly onSelect: (ask: AskRef | null) => void;
	/** The address of an ask, for links opened in a new tab. */
	readonly hrefFor: (ask: AskRef) => string;
}

export const NavigationContext = createContext<InboxNavigation | null>(null);

/**
 * The ask a card on screen shows (`AskDetail` says which), for what is drawn of it outside the card,
 * as on a phone its snooze in the bar at the top, as EPD-0 puts it, and for what is read from its
 * owner's store: the uploads it shows.
 */
export const ShownAsk = createContext<KnownAsk | null>(null);

/**
 * Hands the card beside the list an ask as a move on it left it, as Loopback answered the move, for
 * while the inbox holds no copy of it (`useAskFor`): an archive takes an ask out of everything the
 * inbox's feeds hold, so only its answer says how the ask now is. Outside an `Inbox`, nothing takes it.
 */
export const TellAsk = createContext<(ask: Ask) => void>(() => {});

/**
 * Takes the person back to the inbox's home once they have put the ask on screen away, snoozed or
 * archived, and Loopback has it, as `Inbox` keeps it: through the host's navigation, as the phone's
 * way back goes, the ask put away kept from opening there by itself. Outside an `Inbox`, nothing takes
 * it.
 */
export const PutAway = createContext<() => void>(() => {});

/**
 * What an ask says in place of its moves while it is paused (`InboxState.paused`), as at a plan's limit:
 * Loopback takes no move on one, the person's or an agent's, so the inbox offers none, a snooze or an
 * archive among them, nor says that an agent waits. It otherwise reads and is searched as ever. What the
 * person wrote, picked or commented is kept for when it carries on, and a question's choices can't be
 * picked meanwhile. Which asks are paused is the feeds' to say; a host gives its own words for the
 * person's.
 */
export interface Walled {
	/** The words, such as a host's on the limit, its plan and when it resets, drawn as given. */
	readonly line: string;
	/**
	 * The host's way to subscribe, behind a Subscribe button: the host opens its own dialog from it.
	 * Without it, as for someone who isn't an owner, the line stands alone.
	 */
	readonly onSubscribe?: () => void;
}

/**
 * The wall over the open ask, while it is paused (`useWallOver`): its dock's box and moves give way to
 * its line, ⌘↵ presses nothing, and nothing is sent. `null` where there is none, as outside an ask.
 */
export const WalledContext = createContext<Walled | null>(null);

/** The wall over an ask, as `Inbox` draws one over each that is paused: none outside an `Inbox`. */
export const WallsContext = createContext<(ask: Pick<Ask, "owner">) => Walled | null>(() => null);

/**
 * The wall over an ask while it is paused: it offers no snooze or archive, and nothing says an agent
 * waits on it (`useWaiting`), where it is open or in the list. `null` while it carries on.
 */
export const useWallOver = (ask: Pick<Ask, "owner">): Walled | null => use(WallsContext)(ask);

/**
 * Whether the agent's last turn took the person's focus with the view it drew afresh, and put it
 * nowhere they chose, as `AskDetail` keeps it: until they click or focus something, a key typed then
 * is no answer of theirs (a digit picks no choice). `current` is read as a key comes.
 */
export const FocusTaken = createContext<{ readonly current: boolean }>({ current: false });

export const useNavigation = (): InboxNavigation => {
	const navigation = use(NavigationContext);

	if (navigation === null) {
		throw new Error("Loopback's inbox needs its navigation.");
	}

	return navigation;
};

/**
 * A link to an ask. A plain click opens it in place, through the host's navigation; a modified or
 * middle click is left to the browser, so the ask opens in a new tab at its own address.
 */
export function AskLink({
	ask,
	onClick,
	children,
	...props
}: ComponentProps<"a"> & { readonly ask: AskRef }) {
	const { hrefFor, onSelect } = useNavigation();

	return (
		<a
			{...props}
			href={hrefFor(refOf(ask))}
			onClick={(event) => {
				onClick?.(event);
				const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

				if (event.defaultPrevented || event.button !== 0 || modified) {
					return;
				}

				event.preventDefault();
				onSelect(refOf(ask));
			}}
		>
			{children}
		</a>
	);
}

/** How the inbox's list is laid out: in full, or folded to a rail of icons on a wide screen. */
export interface Sidebar {
	/** Whether the list is a rail: a host's header and footer then draw themselves compact. */
	readonly collapsed: boolean;
	/** Whether the list can fold to a rail: on a wide screen, never on a phone. */
	readonly foldable: boolean;
	/** Folds the list to a rail, or opens it out again. */
	readonly toggle: () => void;
}

export const SidebarContext = createContext<Sidebar>({
	collapsed: false,
	foldable: false,
	toggle: () => {},
});

/**
 * The list's layout, for a host's header and footer inside it: in full, a wordmark and a person's
 * name; on a rail, the mark and an avatar.
 */
export const useSidebar = (): Sidebar => use(SidebarContext);

/**
 * How something open beside the list asks the list to fold to its rail: the call folds it, and what
 * it gives back unfolds it again. `null` outside an `Inbox`, where there is no list to fold.
 */
export const RailContext = createContext<(() => () => void) | null>(null);

/**
 * Folds the list to its rail while a caller asks it to (`active`), and gives it back after, as it
 * was: a review's comments in a column of their own need the room. The person's own fold is kept as
 * they left it, and they can still open the list out while it is asked for.
 */
export const useRailWhile = (active: boolean): void => {
	const fold = use(RailContext);
	// Before the screen is drawn, so the list never shows in full beside a review that folds it.
	useLayoutEffect(() => {
		if (!active || fold === null) {
			return undefined;
		}

		return fold();
	}, [active, fold]);
};

/** Something the inbox draws above what is open beside the list, under a key of its own. */
export interface Notice {
	readonly key: string;
	readonly node: ReactNode;
}

/**
 * What the inbox draws above what is open beside the list on a wide screen, each as wide as the card:
 * the host's notice, and the update and a failed whoami where the list can't show them. What is open
 * can take them (`useNoticesTaken`).
 */
export interface Above {
	readonly notices: ReadonlyArray<Notice>;
	/** Takes them from the inbox; what it gives back hands them back. */
	readonly take: () => () => void;
	/** Whether something has taken them, which then draws them in the inbox's place. */
	readonly taken: boolean;
}

export const AboveContext = createContext<Above | null>(null);

/**
 * The notices the caller draws, which it takes from the inbox while it asks to (`active`): an ask with
 * a column of its own beside its card, which draws them over the card alone, where the inbox's would
 * span both. None until the inbox has handed them over, so they are never drawn in both places.
 */
export const useNoticesTaken = (active: boolean): ReadonlyArray<Notice> => {
	const above = use(AboveContext);
	const take = above?.take;
	useLayoutEffect(() => {
		if (!active || take === undefined) {
			return undefined;
		}

		return take();
	}, [active, take]);

	return active && above?.taken === true ? above.notices : [];
};

/**
 * The width beside the list, where an ask is drawn on a wide screen, as it is laid out: what a review's
 * comments column has to share with the card. `null` outside an `Inbox`, and before it is laid out.
 */
export const AskRoom = createContext<number | null>(null);

/** Which asks a search lists: all of them, the open ones, or the closed ones. */
export type SearchFilter = "all" | "open" | "closed";

/** Where a search starts: its filter and its words, All with none unless a caller says. */
export interface SearchFrom {
	readonly filter?: SearchFilter;
	readonly query?: string;
}

/** Search in the list's place, for whatever opens it: the host's header, Recent's Show all. */
export interface Search {
	/** Whether search has the list's place. */
	readonly open: boolean;
	/** Opens search afresh, filtered and with words where `from` says. */
	readonly start: (from?: SearchFrom) => void;
	/** Gives the list its place back. */
	readonly close: () => void;
}

/**
 * Search as the inbox holds it, for the panel it draws: where it last started from, the words it
 * searched for last, and the ask the person opened from its results, which marks those words.
 */
export interface SearchState extends Search {
	readonly from: SearchFrom;
	/** The words the panel searched for last, once the person stopped typing. */
	readonly query: string;
	readonly setQuery: (query: string) => void;
	/** The ask the person opened from the results, by its key. */
	readonly opened: string | null;
	/** Opens a result: the card beside the list starts from it as the search found it. */
	readonly setOpened: (ask: Ask) => void;
	/** The ask the card beside the list shows, as it shows it, for its result to show the same. */
	readonly shown: Ask | undefined;
}

export const SearchContext = createContext<SearchState>({
	open: false,
	start: () => {},
	close: () => {},
	from: {},
	query: "",
	setQuery: () => {},
	opened: null,
	setOpened: () => {},
	shown: undefined,
});

/**
 * Search, for a host's header and the list's own controls: whether it is open, and the way to open
 * it, filtered and with words, or to close it. Outside an `Inbox` it is closed and does nothing.
 */
export const useSearch = (): Search => {
	const { open, start, close } = use(SearchContext);

	return { open, start, close };
};

/** The element the inbox is drawn in, so its shortcuts leave the rest of the page alone. */
export const RootContext = createContext<RefObject<HTMLElement | null> | null>(null);

/** On the heading that the inbox itself has put the focus on, as what had it went (`focusHeading`). */
export const LANDED = "data-landed";

/**
 * Whether a key pressed on `target` is the page's own: nothing has the focus, or a heading that the inbox
 * put it on for a screen reader, which hears no key.
 */
export const isOnPage = (target: EventTarget | null): boolean =>
	target === document.body ||
	target === document.documentElement ||
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	(target instanceof Element && target.hasAttribute(LANDED));

/**
 * Listens for keys anywhere on the page except the host's own controls: an ask that opens by itself
 * has nothing focused, so its shortcuts must work from the page itself, but keys typed into a search
 * box beside the inbox belong to that box.
 */
export const useInboxKeys = (onKey: (event: KeyboardEvent) => void) => {
	const root = use(RootContext);
	// No dependency list: it runs after every render, to listen with its onKey. Before the browser does
	// anything else, or a key pressed as the next ask opens goes to the one it has just answered.
	useLayoutEffect(() => {
		const listener = (event: KeyboardEvent) => {
			const target = event.target;
			const onPage = target === document.body || target === document.documentElement;

			const outside =
				root?.current !== null &&
				root?.current !== undefined &&
				// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
				target instanceof Node &&
				!onPage &&
				!root.current.contains(target);

			if (!outside) {
				onKey(event);
			}
		};

		window.addEventListener("keydown", listener);

		return () => window.removeEventListener("keydown", listener);
	}, undefined);
};
