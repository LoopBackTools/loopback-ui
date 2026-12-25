import { RegistryProvider } from "@effect/atom-react";
import { Action, createLoopbackApp, groupsMenuItem, groupsPages, Notice } from "@loopbacktools/app";
import type { Accounts, Session, WorkspaceSummary } from "@loopbacktools/app";
import { INBOX_ROUTES, inboxPath } from "@loopbacktools/client";
import type { InboxClient, Walled } from "@loopbacktools/inbox";
import { Gear, Key, Person } from "@phosphor-icons/react";
import { Stream } from "effect";
import { StrictMode, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { boardFixtures, SIDEBARS, searchFixtures } from "./boards.ts";
import { playgroundClient, signInAgain } from "./client.ts";
import {
	emptyFixtures,
	fixtures,
	ME,
	noPeopleFixtures,
	soloFixtures,
	uploads,
} from "./fixtures.ts";
import { Account, Settings } from "./pages.tsx";
import "./styles.css";

/** A workspace in the playground: what the switcher shows, and its client. */
interface Space {
	readonly summary: WorkspaceSummary;
	readonly playground: ReturnType<typeof playgroundClient>;
}

const spaces: Array<Space> = [
	{
		summary: { id: "playground", name: "Bison Labs", people: 4 },
		playground: playgroundClient(fixtures, uploads),
	},
	{
		summary: { id: "solo", name: "Sam's workspace", people: 1 },
		playground: playgroundClient(soloFixtures),
	},
	// One ask for each approved board, for the board harness to screenshot (`boards-index.ts`).
	{
		summary: { id: "boards", name: "Boards", people: 3 },
		playground: playgroundClient(boardFixtures, uploads),
	},
	// The team workspace again, for the sharing and groups boards: the same asks, people and groups,
	// without hosted's passkey banner.
	{
		summary: { id: "sharing", name: "Bison Labs", people: 12 },
		playground: playgroundClient(fixtures),
	},
	// A deployment that lists no people, so a group has no one to hold: the Groups board that says so.
	{
		summary: { id: "no-people", name: "Bison Labs", people: 12 },
		playground: playgroundClient(noPeopleFixtures),
	},
	// The asks the search boards find, and nothing else that their words find.
	{
		summary: { id: "search", name: "Search", people: 1 },
		playground: playgroundClient(searchFixtures),
	},
];

/** The workspaces the board harness screenshots, against boards that draw no banner. */
const BOARD_WORKSPACES: ReadonlySet<string> = new Set(["boards", "search", "sharing", "no-people"]);

/** The workspaces as the switcher shows them, each with what waits in it now. */
const read = (): ReadonlyArray<WorkspaceSummary> =>
	spaces.map(({ summary, playground }) => ({ ...summary, waiting: playground.waiting() }));

let snapshot = read();
const listeners = new Set<() => void>();

const changed = () => {
	snapshot = read();

	for (const listener of listeners) {
		listener();
	}
};

for (const space of spaces) {
	space.playground.onChange(changed);
}

const useList = () =>
	useSyncExternalStore(
		(listener) => {
			listeners.add(listener);

			return () => listeners.delete(listener);
		},
		() => snapshot,
	);

/** Whether a board has a sidebar of its own in `SIDEBARS`. */
const hasSidebar = (board: string): board is keyof typeof SIDEBARS => board in SIDEBARS;

/** The board the playground is opened with `?sidebar=` for. */
const sidebarBoard = new URLSearchParams(location.search).get("sidebar") ?? "";

/**
 * The Boards workspace's client where the playground is opened with `?sidebar=<board id>`: its inbox
 * holds only the asks that board's sidebar lists (`SIDEBARS`), so a board whose subject is the
 * sidebar, Snoozed or Recent's Show all, is drawn as Paper draws it. Made once, as a client is.
 */
const sidebar = hasSidebar(sidebarBoard) ? SIDEBARS[sidebarBoard] : undefined;
const boardsSpace = spaces.find((each) => each.summary.id === "boards");

const sidebarClient: InboxClient | undefined =
	sidebar === undefined || boardsSpace === undefined
		? undefined
		: (() => {
				const listed = new Set(sidebar);
				const { client } = boardsSpace.playground;

				return {
					...client,
					inbox: client.inbox.pipe(
						Stream.map((state) => ({
							...state,
							open: state.open.filter((ask) => listed.has(ask.id)),
							recent: state.recent.filter((ask) => listed.has(ask.id)),
						})),
					),
				};
			})();

/**
 * With `?accounts`, a second account signed in beside Sam Rivera's, as hosted keeps one: Sam's own,
 * with a workspace of its own. The account menu lists both, the workspace menu lists Rivera Studio
 * under Sam, and either switches; `/w/rivera` from Sam Rivera's says whose it is.
 */
const multiLogin = new URLSearchParams(location.search).has("accounts");

/** Sam's workspace, in the other account. */
const homeSpaces: ReadonlyArray<Space> = [
	{
		summary: { id: "rivera", name: "Rivera Studio", people: 1 },
		playground: playgroundClient(soloFixtures),
	},
];

/** The two accounts, the one in use first. */
let signedIn = [
	{ id: ME.id, name: ME.name, email: "sam@bisonlabs.com" },
	{ id: "person-2", name: "Sam", email: "sam.rivera@gmail.com" },
];

const accountListeners = new Set<() => void>();

const setSignedIn = (next: typeof signedIn) => {
	signedIn = next;

	for (const listener of accountListeners) {
		listener();
	}
};

const useSignedInAccounts = () =>
	useSyncExternalStore(
		(listener) => {
			accountListeners.add(listener);

			return () => accountListeners.delete(listener);
		},
		() => signedIn,
	);

/** The workspaces of the account `id` names. */
const workspacesOf = (id: string, work: ReadonlyArray<WorkspaceSummary>) =>
	id === ME.id ? work : homeSpaces.map((space) => space.summary);

/** The workspaces of the account in use. */
const useInUseList = () => {
	const work = useList();
	const [inUse] = useSignedInAccounts();

	return inUse === undefined ? [] : workspacesOf(inUse.id, work);
};

/** The accounts signed in, with a switch that answers after a beat, as Auth's does. */
const useAccounts = (): Accounts | undefined => {
	const work = useList();
	const [active, ...others] = useSignedInAccounts();

	if (active === undefined) {
		return undefined;
	}

	return {
		active,
		others: others.map((other) => ({ ...other, workspaces: workspacesOf(other.id, work) })),
		switchTo: async (account) => {
			await new Promise<void>((resolve) => {
				setTimeout(resolve, 300);
			});
			const to = signedIn.find((each) => each.id === account);

			if (to !== undefined) {
				setSignedIn([to, ...signedIn.filter((each) => each !== to)]);
			}
		},
		signOutOf: async (account) => {
			setSignedIn(signedIn.filter((each) => each.id !== account));
		},
		canAdd: true,
	};
};

const clientOf = (workspace: string): InboxClient => {
	if (workspace === "boards" && sidebarClient !== undefined) {
		return sidebarClient;
	}

	const space =
		[...spaces, ...homeSpaces].find((each) => each.summary.id === workspace) ?? spaces[0];

	if (space === undefined) {
		throw new Error("The playground has no workspaces.");
	}

	return space.playground.client;
};

/** Who sees the wall: an owner, who can subscribe, or a member, who reads the line alone. */
type Wall = "owner" | "member";

/** The wall as the address asks for it: an owner's for `?walled`, a member's for `?walled=member`. */
const wallFrom = (asked: string): Wall => (asked === "member" ? "member" : "owner");

const askedWall = new URLSearchParams(location.search).get("walled");
let wall = askedWall === null ? null : wallFrom(askedWall);
const wallListeners = new Set<() => void>();

/** When a walled workspace's asks carry on by themselves: five days from now. */
const RESETS_IN = 5 * 24 * 60 * 60_000;

/** Has every workspace's feeds say the person's asks are paused, or carry on, as Loopback does. */
const pauseAll = (next: Wall | null) => {
	for (const { playground } of spaces) {
		playground.pause(next === null ? null : new Date(Date.now() + RESETS_IN).toISOString());
	}
};

pauseAll(wall);

const setWall = (next: Wall | null) => {
	wall = next;
	pauseAll(next);

	for (const listener of wallListeners) {
		listener();
	}
};

/**
 * Hosted's wall over a workspace's replies past its plan's limit, as hosted's words would put it.
 * Subscribe lifts it, as paying does, and the dock comes back with what was written in it.
 */
const WALLS: Record<Wall, Walled> = {
	owner: {
		line: "Your agents can't reach you until Monday, when this week's limit resets.",
		onSubscribe: () => setWall(null),
	},
	member: {
		line: "Your agents can't reach you until Monday, when this week's limit resets. An owner can subscribe to lift it.",
	},
};

/** A deployment's words on the person's paused asks, once a wall is asked for. */
const useWalled = (): Walled | undefined => {
	const now = useSyncExternalStore(
		(listener) => {
			wallListeners.add(listener);

			return () => wallListeners.delete(listener);
		},
		() => wall,
	);

	return now === null ? undefined : WALLS[now];
};

/**
 * From the browser's console: `loopbackPlayground.raise(10)` has an agent ask something in ten
 * seconds, time to switch to another tab or app and see the notification and the tab's count.
 * `loopbackPlayground.wall("owner")` or `wall("member")` walls the workspaces' replies, as `?walled`
 * does, and `loopbackPlayground.lift()` lifts the wall, as the week resetting does.
 * `loopbackPlayground.edit("b-cbs", "New words.")` has the agent edit an update in place, in whichever
 * workspace holds it, and `loopbackPlayground.change("x-table", (ask) => …)` changes any ask from elsewhere.
 */
Object.assign(window, {
	loopbackPlayground: {
		raise: spaces[0]?.playground.raise,
		change: spaces[0]?.playground.change,
		wall: (who: Wall = "owner") => setWall(who),
		lift: () => setWall(null),
		edit: (id: string, body: string) => {
			for (const space of spaces) {
				space.playground.edit(id, body);
			}
		},
	},
});

/**
 * The passkey prompt hosted shows, as a banner above the ask until it is answered. Not in the Boards
 * and Search workspaces, whose asks are screenshotted against boards that have no banner.
 */
function Passkey({ workspace }: { readonly workspace: string }) {
	const [shown, setShown] = useState(true);

	if (!shown || BOARD_WORKSPACES.has(workspace)) {
		return null;
	}

	return (
		<Notice
			icon={<Key size={18} />}
			title="Sign in with a passkey next time"
			description="Save one to your password manager or this device, and skip the email link."
		>
			<Action tone="primary" size="sm" onClick={() => setShown(false)}>
				Add a passkey
			</Action>
			<Action tone="ghost" size="sm" onClick={() => setShown(false)}>
				Not now
			</Action>
		</Notice>
	);
}

/**
 * The app as a deployment composes it, on in-memory clients: four workspaces and a way to make more,
 * hosted's settings and account pages in outline, and its passkey prompt. It's dark, as Loopback
 * is; `?mode=light` shows the light theme.
 */
const session: Session = {
	useSignedIn: () => ({ name: ME.name, signOut: () => {} }),
	SignIn: () => null,
	// Signing in again makes Sam's sign-in recent, for the changes the in-memory client refuses
	// without one, as a deployment's way in would.
	reauthenticate: () => signInAgain(),
};

const App = createLoopbackApp({
	session: multiLogin
		? {
				...session,
				useSignedIn: () => {
					const [inUse] = useSignedInAccounts();

					return { name: inUse?.name ?? ME.name, signOut: () => {} };
				},
				useAccounts,
			}
		: session,
	workspaces: {
		useList: multiLogin ? useInUseList : useList,
		useClient: clientOf,
		create: {
			make: async ({ name }) => {
				const made: Space = {
					summary: { id: `ws-${spaces.length}`, name, people: 1 },
					playground: playgroundClient(emptyFixtures),
				};

				spaces.push(made);
				made.playground.onChange(changed);
				changed();

				return made.summary.id;
			},
			choices: [
				{
					key: "sharing",
					label: "Share its questions and answers?",
					initial: "off",
					options: [
						{
							value: "off",
							label: "Don't share",
							description: "Nothing that's asked or answered here leaves the workspace.",
						},
						{
							value: "on",
							label: "Share to help improve Loopback",
							description: (
								<>
									Scrubbed of secrets and encrypted. Owners can turn it off in settings at any time.{" "}
									<a href="https://loopback.tools/privacy">How it&apos;s used</a>
								</>
							),
						},
					],
				},
			],
		},
	},
	extensions: {
		pages: [
			{ path: `${INBOX_ROUTES.space}/settings`, Page: Settings, signedIn: true, inApp: true },
			{ path: "/account", Page: Account, signedIn: true, inApp: true },
			...groupsPages(`${INBOX_ROUTES.space}/groups`),
		],
		workspaceMenu: (workspace) => [
			{ label: "Members and settings", icon: Gear, to: `${inboxPath(workspace)}/settings` },
		],
		accountMenu: [
			{ label: "Your account", icon: Person, to: "/account" },
			// As a self-hosted deployment lists it: in the account menu, here for the sharing workspace.
			groupsMenuItem("sharing"),
		],
		Banner: Passkey,
		useWalled,
	},
});

if (new URLSearchParams(location.search).get("mode") === "light") {
	document.documentElement.setAttribute("data-mode", "light");
}

const root = document.getElementById("root");

if (root === null) {
	throw new Error("index.html has no #root element.");
}

createRoot(root).render(
	<StrictMode>
		<RegistryProvider>
			<App />
		</RegistryProvider>
	</StrictMode>,
);
