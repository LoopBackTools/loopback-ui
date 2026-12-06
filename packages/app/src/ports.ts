import type { LoopbackApi } from "@loopbacktools/client";
import type { PictureOf, Walled } from "@loopbacktools/inbox";
import type { Icon } from "@phosphor-icons/react";
import type { ComponentType, ReactNode } from "react";

// What the app needs from the deployment it runs in, and nothing more: who is signed in, which
// workspaces they can open, and anything of the deployment's own. Each deployment fills these in,
// in a short entry file of its own.

/** Someone signed in, as the app shows them. */
export interface SignedIn {
	/** How to show them, such as their name or email address, when the deployment knows. */
	readonly name?: string;
	/** The address of their picture, where they have one. */
	readonly picture?: string;
	/**
	 * Signs them out, where there is something to sign out of. A `signOut` that rejects means they
	 * are still signed in: the host shows them why, and the app keeps their drafts and stays put.
	 */
	readonly signOut?: () => void | Promise<void>;
}

/** One of the accounts signed in in this browser, as the menus show it. */
export interface Account {
	/**
	 * The id the server gives the person, as `whoami` names them (in hosted, Auth's userId): what
	 * their drafts in this browser are kept under.
	 */
	readonly id: string;
	/** Their name, once they have given one. */
	readonly name?: string;
	readonly email: string;
	/** The address of their picture, where they have one. */
	readonly picture?: string;
}

/** An account signed in beside the one in use, with the workspaces it can open. */
export interface OtherAccount extends Account {
	/** Its workspaces, as `Workspaces.useList` gives the one in use's, with no waiting count. */
	readonly workspaces: ReadonlyArray<WorkspaceSummary>;
}

/**
 * The accounts signed in in this browser, where a deployment keeps more than one: the one in use,
 * which every page reads as `useSignedIn` and `Workspaces` give it, and the others, a switch away.
 */
export interface Accounts {
	/** The account in use. */
	readonly active: Account;
	/** Every other account signed in here, in the order they signed in. */
	readonly others: ReadonlyArray<OtherAccount>;
	/**
	 * Makes one of `others`, by its id, the account in use, in this tab and every other open one. The
	 * app waits from the call until `active` is that account, so `active` changes only once
	 * `useSignedIn` and `Workspaces.useList` answer for it. A switch that rejects didn't go through:
	 * the host shows why, and the app stays where it was.
	 */
	readonly switchTo: (account: string) => Promise<void>;
	/**
	 * Signs one of `others`, by its id, out of this browser, and no one else: the account in use and
	 * the rest stay signed in. Once it has gone through, the app forgets that account's drafts alone. A
	 * rejection means it is still signed in, as `SignedIn.signOut`'s does.
	 */
	readonly signOutOf: (account: string) => Promise<void>;
	/** Whether another account may be signed in here beside these: not at the deployment's limit. */
	readonly canAdd: boolean;
}

export interface Session {
	/**
	 * Who is signed in: `undefined` while that is being found out, `null` when nobody is. A React
	 * hook, so the deployment can read its own session however it keeps it.
	 */
	readonly useSignedIn: () => SignedIn | null | undefined;
	/**
	 * The page for someone not signed in, at `/sign-in`. Once they are, the app sends them on to
	 * `next`, the path they were going to.
	 *
	 * With `beside`, the page adds another account (`addAccountPath`): `beside` is the account in
	 * use, which stays signed in, and `next` is where Back goes. Signing in signs the new account in
	 * beside it and makes it the one in use; the app then goes on to `next`.
	 */
	readonly SignIn: ComponentType<{ readonly next: string; readonly beside?: Account }>;
	/**
	 * The accounts signed in in this browser, where the deployment keeps more than one: `undefined`
	 * while that is being found out. A React hook. Without it, as on self-host, the person signed in is
	 * all there is, and the menus are as they were.
	 */
	readonly useAccounts?: () => Accounts | undefined;
	/**
	 * Takes someone signed in through a fresh sign-in, and back to `next`, the path they were on. The
	 * app calls it when the server refused a change because their sign-in isn't recent enough (403
	 * `auth.reauthenticate`), as removing a group is, and they chose to sign in again; they then make
	 * the change again. Not the page at `/sign-in`, which sends someone still signed in straight on.
	 *
	 * `next` is a path in the app, as `safeNext` keeps it. It comes back through an address anyone can
	 * write, so on the way back the deployment sends the person on only to `safeNext(next)`, never to
	 * the value as it came. A way in that fails says so itself, on its own page or in its own words:
	 * the app shows the person nothing of the failure, and its prompt stays, to try again or cancel.
	 */
	readonly reauthenticate: (next: string) => void | Promise<void>;
	/**
	 * Where someone at the sign-in page goes once signed in, when it is a page of the server's
	 * rather than the app's, as an authorization an agent started is. The app loads it in full, in
	 * place of routing to `next`. Given the sign-in page's query; `undefined` for no such page.
	 */
	readonly continueAt?: (search: URLSearchParams) => string | undefined;
	/**
	 * What the app says to someone signed in with one of their agents' credentials, which answers
	 * nothing, in the deployment's own words for how a person signs in: a title and a line under it,
	 * above Sign out. Neutral words, which name no way of signing in, where it gives none.
	 */
	readonly agentCredential?: { readonly title: string; readonly description: string };
}

/** A workspace someone can open: one Loopback space. */
export interface WorkspaceSummary {
	readonly id: string;
	readonly name: string;
	/** The address of its picture, where it has one. */
	readonly picture?: string;
	/** How many people are in it, where the deployment knows: shown in the workspace menu. */
	readonly people?: number;
	/**
	 * How many of its asks wait on the person, where the deployment knows: shown in the workspace
	 * menu, so an agent blocked in another workspace isn't missed.
	 */
	readonly waiting?: number;
}

/**
 * A choice a deployment asks for when a workspace is made, beside its name: whether it shares what
 * is asked in it, say. Drawn as a set of options, one picked.
 */
export interface WorkspaceChoice {
	/** Which choice it is, as `NewWorkspace.choices` names it. */
	readonly key: string;
	readonly label: string;
	/** What can be picked, each with a line on it, which may link to more: "How it's used". */
	readonly options: ReadonlyArray<{
		readonly value: string;
		readonly label: string;
		readonly description?: ReactNode;
	}>;
	/** The value picked until the person picks another. */
	readonly initial: string;
}

/** What the person asked for in making a workspace. */
export interface NewWorkspace {
	readonly name: string;
	/** The value picked for each of the deployment's choices, by its key. */
	readonly choices: Readonly<Record<string, string>>;
}

/** Making a workspace in the app's own dialog, which asks for a name and any choices. */
export interface MakeWorkspace {
	/** Makes the workspace: its id, or `undefined` when none was made. */
	readonly make: (request: NewWorkspace) => Promise<string | undefined>;
	readonly choices?: ReadonlyArray<WorkspaceChoice>;
}

/** Making a workspace on a page of the deployment's own, which New workspace goes to. */
export interface WorkspacePage {
	/** The page's address in the app. */
	readonly to: string;
}

/**
 * Making workspaces, where the deployment lets people: in the app's dialog (`make`), or on a page of
 * the deployment's own (`to`).
 */
export type CreateWorkspace = MakeWorkspace | WorkspacePage;

export interface Workspaces {
	/** The workspaces the person signed in can open: `undefined` while loading. A React hook. */
	readonly useList: () => ReadonlyArray<WorkspaceSummary> | undefined;
	/** Which of them the app opens first: the one they used last, say. A React hook. */
	readonly usePreferred?: () => string | undefined;
	/**
	 * Told which workspace the app is showing, each time that changes, so the deployment can
	 * remember it as the one used last (and give it back through `usePreferred`). A React hook,
	 * called by the shell for the workspace it shows.
	 */
	readonly useShown?: (workspace: string) => void;
	/**
	 * The client for one workspace, carrying a credential for it. A React hook, giving back the same
	 * client for as long as the workspace stays open.
	 */
	readonly useClient: (workspace: string) => LoopbackApi;
	/**
	 * The pictures of a workspace's people, by person id (the id the server gives them: in hosted,
	 * Auth's userId). A React hook, called once per open workspace with its id. Without it, or
	 * where it answers undefined, people are drawn by their initials. Its answer may change as the
	 * members load; return a stable function while nothing changed.
	 */
	readonly usePictures?: (workspace: string) => PictureOf;
	/** Making a new workspace, where the deployment lets people. */
	readonly create?: CreateWorkspace;
}

/** An entry in one of the app's menus: somewhere to go, or something to do. */
export interface MenuItem {
	readonly label: string;
	readonly icon?: Icon;
	readonly to?: string;
	readonly onSelect?: () => void | Promise<void>;
}

/**
 * A page of the deployment's own, drawn with `Page` and `Section`. It stands alone, or with `inApp`
 * sits inside the app, a card beside the list as an ask is.
 */
export interface ExtensionPage {
	/**
	 * Where it is, as a route path: `/account`, or one under a workspace's, `/w/:space/settings`, as
	 * the contract's `INBOX_ROUTES.space` names a workspace's inbox.
	 */
	readonly path: string;
	readonly Page: ComponentType;
	/** Whether it is for someone signed in; anyone else is sent to sign in, and back. */
	readonly signedIn: boolean;
	/**
	 * Whether it is drawn inside the app, beside the list of the workspace its path names
	 * (`:space`) or else of the one the person prefers. Only for a page for someone signed in.
	 */
	readonly inApp?: boolean;
}

export interface Extensions {
	readonly pages?: ReadonlyArray<ExtensionPage>;
	/** Items for a workspace's menu, below the workspaces. */
	readonly workspaceMenu?: (workspace: string) => ReadonlyArray<MenuItem>;
	/** Items for the menu of the person signed in, above signing out. */
	readonly accountMenu?: ReadonlyArray<MenuItem>;
	/** Shown above whatever is open beside a workspace's list: a card as wide as what is under it. */
	readonly Banner?: ComponentType<{ readonly workspace: string }>;
	/**
	 * Something of the deployment's drawn beside a workspace's list in place of the ask open there,
	 * the person's pick or one that opened by itself: hosted's wall, say. It comes up over the view the
	 * person is on and gives way to an ask they open from then on; the inbox with no ask open shows it. A
	 * page comes before it. The ask under it is kept as the person left it, for when it goes. On a phone
	 * it takes the screen, as an open ask does. A hook, called inside the workspace's inbox on every
	 * render of it, so it may read whether the person's asks are paused (`usePaused`); `undefined` draws
	 * nothing, and the inbox is as it would be without it.
	 */
	readonly useCover?: (workspace: string) => ReactNode | undefined;
	/**
	 * The deployment's words on the person's asks while they are paused, as at a plan's limit: the
	 * inbox's `walled`, its line, and its Subscribe for someone who may (`Walled`). Loopback says which
	 * are, and the line gives way to their moves once they carry on. A hook, called as `useCover` is;
	 * with `undefined` a paused ask says until when.
	 */
	readonly useWalled?: (workspace: string) => Walled | undefined;
	/**
	 * The deployment's start for a workspace while it has nothing to show, as one no agent has
	 * connected to yet: the inbox's `empty`, `list` in the list in place of Nothing yet and `main`
	 * beside it in place of All done (on a phone, in the list). A hook, called as `useCover` is;
	 * `undefined` leaves the inbox's own.
	 */
	readonly useEmpty?: (
		workspace: string,
	) => { readonly list: ReactNode; readonly main: ReactNode } | undefined;
}

export interface LoopbackAppOptions {
	readonly session: Session;
	readonly workspaces: Workspaces;
	readonly extensions?: Extensions;
}
