import { RegistryProvider } from "@effect/atom-react";
import { permissionsOf, UNSHARED } from "@loopbacktools/client";
import type { Ask, InboxState, LoopbackApi } from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect, Stream } from "effect";
import type { Types } from "effect";
import { useSyncExternalStore } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLoopbackApp } from "../src/index.ts";
import type { Accounts, LoopbackAppOptions, OtherAccount, WorkspaceSummary } from "../src/index.ts";

/**
 * More than one account signed in in one browser (multi-login, boards 1 to 3 and 5): the account
 * menu lists them and adds another, the workspace menu lists each one's workspaces, and a link to
 * another account's workspace offers to switch to it.
 */

const ACME: WorkspaceSummary = { id: "acme", name: "Acme", people: 4 };
const BETA: WorkspaceSummary = { id: "beta", name: "Beta Studio", people: 1 };

const ADA: OtherAccount = {
	id: "ada",
	name: "Ada Lovelace",
	email: "ada@example.com",
	workspaces: [ACME],
};

const BO: OtherAccount = { id: "bo", name: "Bo", email: "bo@example.com", workspaces: [BETA] };

/** An ask in `workspace`, Ada's, waiting on her. */
const ask = (workspace: string): Ask => ({
	kind: "question",
	prompt: { questions: [{ question: `A question in ${workspace}?`, options: [{ label: "Yes" }] }] },
	id: `${workspace}-1`,
	status: "awaiting_human",
	version: 1,
	waiting: true,
	owner: "ada",
	raisedBy: { id: "ada" },
	audience: UNSHARED,
	permissions: permissionsOf(
		{ owner: "ada", hook: false, audience: UNSHARED },
		{ id: "ada", groups: [] },
	),
	thread: [],
	createdAt: "2026-11-01T10:00:00.000Z",
	updatedAt: "2026-11-01T10:00:00.000Z",
});

/** A workspace's Loopback, live, holding one ask, and saying a person is signed in. */
const clientFor = (workspace: string): LoopbackApi => {
	const state: InboxState = {
		status: "live",
		open: [ask(workspace)],
		recent: [],
		heard: new Map(),
		paused: new Map(),
	};

	return {
		baseUrl: window.location.origin,
		more: () => Effect.void,
		groups: Effect.die("unused"),
		createGroup: () => Effect.die("unused"),
		renameGroup: () => Effect.die("unused"),
		removeGroup: () => Effect.die("unused"),
		setMembers: () => Effect.die("unused"),
		people: Effect.die("unused"),
		setAudience: () => Effect.die("unused"),
		settings: Effect.die("unused"),
		changeSettings: () => Effect.die("unused"),
		whoami: Effect.succeed({ space: workspace, actor: { id: "ada" }, credential: "person" }),
		snapshot: Effect.die("unused"),
		ask: () => Effect.die("unused"),
		list: () => Effect.die("unused"),
		reply: () => Effect.die("unused"),
		snooze: () => Effect.die("unused"),
		wake: () => Effect.die("unused"),
		archive: () => Effect.die("unused"),
		unarchive: () => Effect.die("unused"),
		file: () => Effect.die("unused"),
		agentSignIn: Effect.succeed("oauth"),
		room: (thread) => ({
			thread,
			client: () => undefined,
			you: () => undefined,
			peers: () => [],
			state: () => ({ status: "connecting" }),
			on: () => () => {},
			onState: () => () => {},
			send: () => {},
			close: () => {},
		}),
		events: Stream.empty,
		inbox: Stream.make(state).pipe(Stream.concat(Stream.never)),
		update: Stream.make("none" as const).pipe(Stream.concat(Stream.never)),
		recheck: Effect.void,
	};
};

/** Who is signed in in the browser: the account in use first, then the others. */
type Browser = ReadonlyArray<OtherAccount>;

/**
 * A deployment keeping every account in `signedIn` signed in, the first in use, as hosted does
 * with Better Auth's device sessions: `useSignedIn`, `useList` and `useAccounts` all follow a switch
 * at once. Without `accounts`, a deployment that keeps one, as self-host does.
 */
const deployment = ({
	signedIn = [ADA, BO],
	canAdd = true,
	accounts = true,
}: { signedIn?: Browser; canAdd?: boolean; accounts?: boolean } = {}) => {
	let browser = signedIn;
	const listeners = new Set<() => void>();

	const set = (next: Browser) => {
		browser = next;

		for (const listener of listeners) {
			listener();
		}
	};

	const useBrowser = () =>
		useSyncExternalStore(
			(listener) => {
				listeners.add(listener);

				return () => listeners.delete(listener);
			},
			() => browser,
		);

	const signOut = vi.fn<() => Promise<void>>(async () => set([]));

	const switchTo = vi.fn<(account: string) => Promise<void>>(async (account) => {
		const to = browser.find((candidate) => candidate.id === account);

		if (to !== undefined) {
			set([to, ...browser.filter((candidate) => candidate !== to)]);
		}
	});

	const signOutOf = vi.fn<(account: string) => Promise<void>>(async (account) =>
		set(browser.filter((candidate) => candidate.id !== account)),
	);

	const useAccounts = (): Accounts | undefined => {
		const [active, ...others] = useBrowser();

		return active === undefined ? undefined : { active, others, switchTo, signOutOf, canAdd };
	};

	const session: Types.Mutable<LoopbackAppOptions["session"]> = {
		useSignedIn: () => {
			const [active] = useBrowser();

			return active === undefined ? null : { name: active.name ?? active.email, signOut };
		},
		SignIn: ({ next, beside }) => (
			<p>
				{beside === undefined
					? `Sign in, then go to ${next}`
					: `Add an account beside ${beside.email}, or go back to ${next}`}
			</p>
		),
		reauthenticate: () => {
			throw new Error("Nothing here asks the person to sign in again.");
		},
	};

	if (accounts) {
		session.useAccounts = useAccounts;
	}

	const options: LoopbackAppOptions = {
		session,
		workspaces: {
			useList: () => useBrowser()[0]?.workspaces ?? [],
			useClient: (workspace) => clientFor(workspace),
		},
		extensions: { accountMenu: [{ label: "Your account", to: "/account" }] },
	};

	return { options, set, switchTo, signOutOf, signOut };
};

/** The app at `path`, as a browser opening that address. */
const open = (options: LoopbackAppOptions, path: string) => {
	window.history.replaceState(null, "", path);
	const App = createLoopbackApp(options);

	return render(
		<RegistryProvider>
			<App />
		</RegistryProvider>,
	);
};

const here = () => `${window.location.pathname}${window.location.search}`;

/** The open menu's entries, by what each says, in order. */
const entries = () =>
	within(screen.getByRole("menu"))
		.getAllByRole("menuitem")
		.map((item) => item.getAttribute("aria-label") ?? item.textContent);

/** Opens the person's menu, from the foot of the list. */
const openAccountMenu = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
	await user.click(await screen.findByRole("button", { name: `Account: ${name}` }));

	return screen.findByRole("menu");
};

afterEach(() => {
	cleanup();
	localStorage.clear();
});

describe("the account menu", () => {
	it("is as it was where the deployment keeps one account", async () => {
		const user = userEvent.setup();
		open(deployment({ signedIn: [ADA], accounts: false }).options, "/w/acme");
		await openAccountMenu(user, "Ada Lovelace");

		expect(entries()).toStrictEqual(["Connect an agent", "Your account", "Sign out"]);
	});

	it("adds Add another account to it with one account signed in, opening sign-in in its add mode", async () => {
		const user = userEvent.setup();
		open(deployment({ signedIn: [ADA] }).options, "/w/acme");
		await openAccountMenu(user, "Ada Lovelace");

		expect(entries()).toStrictEqual([
			"Add another account",
			"Connect an agent",
			"Your account",
			"Sign out",
		]);

		await user.click(screen.getByRole("menuitem", { name: "Add another account" }));

		expect(
			await screen.findByText("Add an account beside ada@example.com, or go back to /"),
		).toBeInTheDocument();
		expect(here()).toBe("/sign-in?add&next=%2F");
	});

	it("offers no Add another account at the deployment's limit, and its add mode goes straight on", async () => {
		const user = userEvent.setup();
		open(deployment({ canAdd: false }).options, "/w/acme");
		await openAccountMenu(user, "Ada Lovelace");

		expect(entries()).not.toContain("Add another account");

		cleanup();
		open(deployment({ canAdd: false }).options, "/sign-in?add&next=%2Fw%2Facme");

		await waitFor(() => expect(here()).toBe("/w/acme"));
	});

	it("goes on from its add mode once the account added is the one in use", async () => {
		const browser = deployment({ signedIn: [ADA] });
		open(browser.options, "/sign-in?add&next=%2F");
		await screen.findByText("Add an account beside ada@example.com, or go back to /");

		act(() => browser.set([BO, ADA]));

		await waitFor(() => expect(here()).toBe("/w/beta"));
	});

	it("lists every account, the one in use ticked, each other with its own Sign out", async () => {
		const user = userEvent.setup();
		open(deployment().options, "/w/acme");
		const menu = await openAccountMenu(user, "Ada Lovelace");

		expect(within(menu).getByText("Accounts")).toBeInTheDocument();
		expect(entries()).toStrictEqual([
			"Ada Lovelace ada@example.com",
			"Bo bo@example.com",
			"Sign out of Bo",
			"Add another account",
			"Connect an agent",
			"Your account",
			"Sign out of everything",
		]);
		expect(
			within(screen.getByRole("menuitem", { name: "Ada Lovelace ada@example.com" })).getByLabelText(
				"In use",
			),
		).toBeInTheDocument();
	});

	it("switches to another account picked, and opens its inbox", async () => {
		const user = userEvent.setup();
		const browser = deployment();
		open(browser.options, "/w/acme");
		await openAccountMenu(user, "Ada Lovelace");
		await user.click(screen.getByRole("menuitem", { name: "Bo bo@example.com" }));

		expect(browser.switchTo).toHaveBeenCalledWith("bo");
		await waitFor(() => expect(here()).toBe("/w/beta"));
		expect(await screen.findAllByText("A question in beta?")).not.toHaveLength(0);
	});

	it("signs another account out alone, forgetting its drafts alone", async () => {
		const user = userEvent.setup();
		const browser = deployment();
		localStorage.setItem('loopback.draft.ada.["ada","acme-1"].comment', '"Ada\'s words"');
		localStorage.setItem('loopback.draft.bo.["bo","beta-1"].comment', '"Bo\'s words"');
		open(browser.options, "/w/acme");
		await openAccountMenu(user, "Ada Lovelace");
		await user.click(screen.getByRole("menuitem", { name: "Sign out of Bo" }));

		expect(browser.signOutOf).toHaveBeenCalledWith("bo");
		expect(browser.signOut).not.toHaveBeenCalled();
		await waitFor(() => expect(Object.keys(localStorage)).toHaveLength(1));
		expect(Object.keys(localStorage)).toStrictEqual([
			'loopback.draft.ada.["ada","acme-1"].comment',
		]);
		expect(here()).toBe("/w/acme");
	});
});

describe("the workspace menu", () => {
	it("lists another account's workspaces under its name; picking one switches to it and opens it", async () => {
		const user = userEvent.setup();
		const browser = deployment();
		open(browser.options, "/w/acme");
		await user.click(await screen.findByRole("button", { name: "Workspace: Acme" }));
		const menu = await screen.findByRole("menu");

		expect(within(menu).getByText("bo@example.com")).toBeInTheDocument();
		expect(
			within(menu)
				.getAllByRole("menuitem")
				.map((item) => within(item).getByText(/^(Acme|Beta Studio)$/).textContent),
		).toStrictEqual(["Acme", "Beta Studio"]);

		await user.click(screen.getByRole("menuitem", { name: /Beta Studio/ }));

		expect(browser.switchTo).toHaveBeenCalledWith("bo");
		await waitFor(() => expect(here()).toBe("/w/beta"));
		expect(await screen.findAllByText("A question in beta?")).not.toHaveLength(0);
	});
});

describe("a link to a workspace of another account", () => {
	it("says whose it is beside the list of the one in use, never opening it as that account, and switches", async () => {
		const user = userEvent.setup();
		const browser = deployment();
		open(browser.options, "/w/beta");

		expect(
			await screen.findByRole("heading", { name: "Beta Studio is in another of your accounts" }),
		).toBeInTheDocument();
		expect(screen.getByText("Bo · bo@example.com")).toBeInTheDocument();
		expect(screen.getAllByText("A question in acme?")).not.toHaveLength(0);
		expect(screen.queryByText("A question in beta?")).toBeNull();

		await user.click(screen.getByRole("button", { name: "Switch to Bo" }));

		expect(browser.switchTo).toHaveBeenCalledWith("bo");
		expect(await screen.findAllByText("A question in beta?")).not.toHaveLength(0);
		expect(here()).toBe("/w/beta");
	});

	it("is still not one of theirs where no account signed in has it", async () => {
		open(deployment().options, "/w/gamma");

		expect(
			await screen.findByRole("heading", { name: "Not one of your workspaces" }),
		).toBeInTheDocument();
	});
});
