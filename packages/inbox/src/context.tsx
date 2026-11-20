import { useAtomValue } from "@effect/atom-react";
import {
	initialInbox,
	type InboxState,
	type LoopbackApi,
	type Update,
} from "@loopbacktools/client";
import { AsyncResult } from "effect/reactivity";
import {
	type ComponentProps,
	createContext,
	type ReactNode,
	type RefObject,
	use,
	useEffect,
	useLayoutEffect,
} from "react";
import { inboxAtom, updateAtom } from "./state.ts";

const ClientContext = createContext<LoopbackApi | null>(null);

/**
 * Gives everything inside it the client the inbox reads and answers through. Hand over another
 * client, for another space or another person, and the inbox follows that one instead.
 */
export function InboxProvider({
	client,
	children,
}: {
	readonly client: LoopbackApi;
	readonly children: ReactNode;
}) {
	return <ClientContext value={client}>{children}</ClientContext>;
}

/** The client the nearest `InboxProvider` holds. */
export const useClient = (): LoopbackApi => {
	const client = use(ClientContext);
	if (client === null) throw new Error("Loopback's inbox renders inside an <InboxProvider>.");
	return client;
};

/** The inbox as it stands, kept live while anything renders it. */
export const useInbox = (): InboxState =>
	AsyncResult.getOrElse(useAtomValue(inboxAtom(useClient())), () => initialInbox);

/** Whether Loopback has been updated under the page. */
export const useUpdate = (): Update =>
	AsyncResult.getOrElse(useAtomValue(updateAtom(useClient())), () => "none" as const);

/** Where the inbox moves between asks: in the host's own routes, or anywhere else it likes. */
export interface InboxNavigation {
	/** The ask the person opened, or `null` for none. */
	readonly selectedId: string | null;
	/** Opens an ask, or with `null` goes back to the list. */
	readonly onSelect: (askId: string | null) => void;
	/** The address of an ask, for links opened in a new tab. */
	readonly hrefFor: (askId: string) => string;
}

export const NavigationContext = createContext<InboxNavigation | null>(null);

export const useNavigation = (): InboxNavigation => {
	const navigation = use(NavigationContext);
	if (navigation === null) throw new Error("Loopback's inbox needs its navigation.");
	return navigation;
};

/**
 * A link to an ask. A plain click opens it in place, through the host's navigation; a modified or
 * middle click is left to the browser, so the ask opens in a new tab at its own address.
 */
export function AskLink({
	askId,
	onClick,
	children,
	...props
}: ComponentProps<"a"> & { readonly askId: string }) {
	const { hrefFor, onSelect } = useNavigation();
	return (
		<a
			{...props}
			href={hrefFor(askId)}
			onClick={(event) => {
				onClick?.(event);
				const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
				if (event.defaultPrevented || event.button !== 0 || modified) return;
				event.preventDefault();
				onSelect(askId);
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
	/** Folds the list to a rail, or opens it out again. */
	readonly toggle: () => void;
}

export const SidebarContext = createContext<Sidebar>({ collapsed: false, toggle: () => {} });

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
		if (!active || fold === null) return undefined;
		return fold();
	}, [active, fold]);
};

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
	readonly setOpened: (key: string) => void;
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

/**
 * Listens for keys anywhere on the page except the host's own controls: an ask that opens by itself
 * has nothing focused, so its shortcuts must work from the page itself, but keys typed into a search
 * box beside the inbox belong to that box.
 */
export const useInboxKeys = (onKey: (event: KeyboardEvent) => void) => {
	const root = use(RootContext);
	useEffect(() => {
		const listener = (event: KeyboardEvent) => {
			const target = event.target;
			const onPage = target === document.body || target === document.documentElement;
			const outside =
				root?.current != null &&
				target instanceof Node &&
				!onPage &&
				!root.current.contains(target);
			if (!outside) onKey(event);
		};
		window.addEventListener("keydown", listener);
		return () => window.removeEventListener("keydown", listener);
	});
};
