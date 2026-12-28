import { RegistryProvider } from "@effect/atom-react";
import { ApiError, INBOX_ROUTES, permissionsOf, UNSHARED } from "@loopbacktools/client";
import type { Ask, InboxState, LoopbackApi } from "@loopbacktools/client";
import { Person } from "@phosphor-icons/react";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect, Stream, SubscriptionRef } from "effect";
import type { Types } from "effect";
import { usePaused, usePictureOf } from "@loopbacktools/inbox";
import { useSyncExternalStore } from "react";
import { Link } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLoopbackApp } from "../src/index.ts";
import type {
	CreateWorkspace,
	MakeWorkspace,
	Extensions,
	LoopbackAppOptions,
	PictureOf,
	SignedIn,
	WorkspaceSummary,
} from "../src/index.ts";
import { loadPage } from "../src/location.ts";
import { commandParts, Page, Section } from "../src/page.tsx";

// oxlint-disable-next-line anti-slop/no-module-mocking -- the app loads a page with window.location.assign, which jsdom won't let a test replace or watch (it can't be redefined), so the only other stand-in is a seam in the app: a change to its props or to what production runs
vi.mock("../src/location.ts", () => ({ loadPage: vi.fn<(url: string) => void>() }));

const ask = (id: string, question: string): Ask => ({
	kind: "question",
	prompt: { questions: [{ question, options: [{ label: "Yes" }, { label: "No" }] }] },
	id,
	status: "awaiting_human",
	version: 1,
	waiting: true,
	owner: "ada",
	// As the server stamps an ask of Ada's own for her: raised by her agent, shared with no one.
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

/** Who `whoami` says is signed in: Ada, with a credential of the kind `credential` names. */
const signedInWith = (credential: "person" | "agent"): LoopbackApi["whoami"] =>
	Effect.succeed({ space: "acme", actor: { id: "ada" }, credential });

/**
 * A workspace's space as its client sees it: the asks it holds, live unless a test says, and who
 * `whoami` says is signed in.
 */
const clientWith = (
	open: Array<Ask>,
	agentSignIn: LoopbackApi["agentSignIn"] = Effect.succeed("oauth"),
	status: InboxState["status"] = "live",
	whoami: LoopbackApi["whoami"] = signedInWith("person"),
	// Served where the page is, as the app's own Loopback is, unless a test says.
	baseUrl: string = window.location.origin,
	// Whose asks its feeds say are paused: nobody's, unless a test says.
	paused: Stream.Stream<InboxState["paused"]> = Stream.make(new Map<string, string>()),
): LoopbackApi => {
	const state: InboxState = { status, open, recent: [], heard: new Map(), paused: new Map() };

	return {
		baseUrl,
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
		whoami,
		snapshot: Effect.die("unused"),
		ask: () => Effect.die("unused"),
		list: () => Effect.die("unused"),
		reply: () => Effect.die("unused"),
		snooze: () => Effect.die("unused"),
		wake: () => Effect.die("unused"),
		archive: () => Effect.die("unused"),
		unarchive: () => Effect.die("unused"),
		file: () => Effect.die("unused"),
		agentSignIn,
		// A thread's room that never admits: the thread shows no one else here, as before a room answers.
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
		inbox: paused.pipe(
			Stream.map((now) => ({ ...state, paused: now })),
			Stream.concat(Stream.never),
		),
		update: Stream.make("none" as const).pipe(Stream.concat(Stream.never)),
		recheck: Effect.void,
	};
};

/** A value a test changes, read by the app through a hook, as a deployment's session store is. */
const held = <A,>(initial: A) => {
	let value = initial;
	const listeners = new Set<() => void>();

	return {
		set: (next: A) => {
			value = next;

			for (const listener of listeners) {
				listener();
			}
		},
		use: () =>
			useSyncExternalStore(
				(listener) => {
					listeners.add(listener);

					return () => listeners.delete(listener);
				},
				() => value,
			),
	};
};

/**
 * Waits for each call of the host's sign-out to have settled, by what it returned or threw: what it
 * returned is awaited, a rejection too, and a call that threw at once has settled already. Then waits
 * for one turn of the runtime, which is when it reports a rejection nobody handled.
 */
const settle = async (signOut: {
	readonly mock: {
		readonly results: ReadonlyArray<{ readonly type: string; readonly value: unknown }>;
	};
}) => {
	for (const { type, value } of signOut.mock.results) {
		if (type === "return") {
			await Promise.resolve(value).catch(() => undefined);
		}
	}

	await new Promise<void>((resolve) => {
		setImmediate(resolve);
	});
};

const DRAFT = 'loopback.draft.ada.["ada","w-1"].comment';

const ACME: WorkspaceSummary = { id: "acme", name: "Acme" };
const BETA: WorkspaceSummary = { id: "beta", name: "Beta" };

/** A deployment, with fakes for whatever a test leaves out. */
const deployment = ({
	signedIn = { name: "Ada" },
	workspaces = [ACME],
	preferred,
	create,
	agents = "oauth",
	connection = "live",
	extensions,
	continueAt,
	asks,
	whoami,
	edge,
	paused,
	useShown,
	usePictures,
}: {
	/** Told which workspace the app shows, as a deployment that remembers the one used last is. */
	useShown?: (workspace: string) => void;
	/** The pictures of a workspace's people, as a deployment that has them gives them. */
	usePictures?: (workspace: string) => PictureOf;
	/** Whose asks each workspace's feeds say are paused. */
	paused?: Stream.Stream<InboxState["paused"]>;
	continueAt?: (search: URLSearchParams) => string | undefined;
	/** Where each workspace's Loopback is served, as its client names it: where the page is, unless a test says. */
	edge?: string;
	/** The asks each workspace holds: one question of its own unless a test says. */
	asks?: Array<Ask>;
	whoami?: LoopbackApi["whoami"];
	connection?: InboxState["status"];
	signedIn?: SignedIn | null;
	workspaces?: Array<WorkspaceSummary>;
	preferred?: string;
	create?: CreateWorkspace;
	/** How agents sign in, as the server says it: an effect where a test has it fail. */
	agents?: "oauth" | "token" | LoopbackApi["agentSignIn"];
	extensions?: Extensions;
} = {}) => {
	const session = held<SignedIn | null | undefined>(signedIn);
	const clients = new Map<string, LoopbackApi>();

	const clientFor = vi.fn<(workspace: string) => LoopbackApi>((workspace) => {
		const client =
			clients.get(workspace) ??
			clientWith(
				asks ?? [ask(`${workspace}-1`, `A question in ${workspace}?`)],
				Effect.isEffect(agents) ? agents : Effect.succeed(agents),
				connection,
				whoami,
				edge,
				paused,
			);

		clients.set(workspace, client);

		return client;
	});

	const signing: Types.Mutable<LoopbackAppOptions["session"]> = {
		useSignedIn: session.use,
		SignIn: ({ next }) => (
			<button type="button" onClick={() => session.set({ name: "Ada" })}>
				Sign in, then go to {next}
			</button>
		),
		// Signing in again is sign-in-again.test.tsx's: here nothing asks for it.
		reauthenticate: () => {
			throw new Error("Nothing here asks the person to sign in again.");
		},
	};

	if (continueAt !== undefined) {
		signing.continueAt = continueAt;
	}

	const listing: Types.Mutable<Pick<LoopbackAppOptions["workspaces"], "useList" | "usePreferred">> =
		{
			useList: () => workspaces,
		};

	if (preferred !== undefined) {
		listing.usePreferred = () => preferred;
	}

	const spaces: Types.Mutable<LoopbackAppOptions["workspaces"]> = {
		...listing,
		useClient: clientFor,
	};

	if (create !== undefined) {
		spaces.create = create;
	}

	if (useShown !== undefined) {
		spaces.useShown = useShown;
	}

	if (usePictures !== undefined) {
		spaces.usePictures = usePictures;
	}

	const options: Types.Mutable<LoopbackAppOptions> = { session: signing, workspaces: spaces };

	if (extensions !== undefined) {
		options.extensions = extensions;
	}

	return { options, session, clientFor };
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

const here = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

/** The header's buttons, in order, by their names. */
const headerButtons = () =>
	[...(document.querySelector("aside header")?.querySelectorAll("button") ?? [])].map((button) =>
		button.getAttribute("aria-label"),
	);

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.mocked(loadPage).mockClear();
});

const authorize = (search: URLSearchParams) =>
	search.has("client_id") ? `/api/auth/oauth2/authorize?${search}` : undefined;

describe("the app", () => {
	it("sends someone not signed in to sign in, and on to where they were going", async () => {
		const user = userEvent.setup();
		open(deployment({ signedIn: null }).options, "/w/acme/asks/acme-1?owner=ada");
		await user.click(
			await screen.findByRole("button", {
				name: "Sign in, then go to /w/acme/asks/acme-1?owner=ada",
			}),
		);
		expect(await screen.findAllByText("A question in acme?")).not.toHaveLength(0);
		expect(here()).toBe("/w/acme/asks/acme-1?owner=ada");
	});

	it("sends someone signing in nowhere but this app", async () => {
		const user = userEvent.setup();
		open(deployment({ signedIn: null }).options, "/sign-in?next=//elsewhere.example/steal");
		await user.click(await screen.findByRole("button", { name: "Sign in, then go to /" }));
		await waitFor(() => expect(here()).toBe("/w/acme"));
	});

	it.each([
		"/%09/elsewhere.example/steal",
		"/%0A/elsewhere.example/steal",
		"/%0D/elsewhere.example/steal",
	])("sends someone signing in nowhere but this app, past next=%s", async (next) => {
		const user = userEvent.setup();
		open(deployment({ signedIn: null }).options, `/sign-in?next=${next}`);
		await user.click(await screen.findByRole("button", { name: "Sign in, then go to /" }));
		await waitFor(() => expect(here()).toBe("/w/acme"));
	});

	it.each(["/.//elsewhere.example/steal", "/%2e%2e//elsewhere.example/steal"])(
		"hands sign-in %s as given, which the browser resolves on this origin, not as a re-parsed //elsewhere.example",
		async (next) => {
			open(deployment({ signedIn: null }).options, `/sign-in?next=${next}`);
			const button = await screen.findByRole("button", { name: /^Sign in, then go to / });
			const handed = (button.textContent ?? "").replace("Sign in, then go to ", "");

			expect(handed).toBe(new URLSearchParams(`next=${next}`).get("next"));
			expect(new URL(handed, window.location.href).origin).toBe(window.location.origin);
		},
	);

	it("loads the server's page a sign-in continues to, once signed in, and nowhere else", async () => {
		const user = userEvent.setup();
		const { options } = deployment({ signedIn: null, continueAt: authorize });
		open(options, "/sign-in?client_id=agent&sig=signed");
		await user.click(await screen.findByRole("button", { name: /^Sign in/ }));
		await waitFor(() =>
			expect(loadPage).toHaveBeenCalledWith(
				"/api/auth/oauth2/authorize?client_id=agent&sig=signed",
			),
		);
		expect(loadPage).toHaveBeenCalledOnce();
		expect(here()).toBe("/sign-in?client_id=agent&sig=signed");
	});

	it("loads it at once for someone already signed in", async () => {
		open(deployment({ continueAt: authorize }).options, "/sign-in?client_id=agent&sig=signed");
		await waitFor(() => expect(loadPage).toHaveBeenCalledOnce());
		expect(here()).toBe("/sign-in?client_id=agent&sig=signed");
	});

	it("opens the workspace the person prefers at the front door", async () => {
		const { options, clientFor } = deployment({ workspaces: [ACME, BETA], preferred: "beta" });
		open(options, "/");
		await waitFor(() => expect(here()).toBe("/w/beta"));
		expect(clientFor).toHaveBeenLastCalledWith("beta");
	});

	it("opens the preferred workspace at the front door, and no ask its hash names", async () => {
		const { options, clientFor } = deployment({ workspaces: [ACME, BETA], preferred: "beta" });
		open(options, "/#/beta-1");
		await waitFor(() => expect(here()).toBe("/w/beta"));
		expect(await screen.findAllByText("A question in beta?")).not.toHaveLength(0);
		await act(async () => {});
		expect(here()).toBe("/w/beta");
		expect(clientFor).toHaveBeenLastCalledWith("beta");
	});

	it("opens the ask a link names by its owner and id, and links each ask so", async () => {
		const user = userEvent.setup();

		const asks = [
			{ ...ask("q1", "Ada's question?"), owner: "ada" },
			{ ...ask("q1", "Bea's question?"), owner: "bea" },
		];

		open(deployment({ asks }).options, "/w/acme/asks/q1?owner=bea");
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Bea's question?");
		// The list shows Team agents, which holds Bea's: Ada's own is under My agents.
		await user.click(screen.getByRole("button", { name: "My agents 1" }));
		const row = screen.getByRole("link", { name: /Ada's question\?/ });
		expect(row).toHaveAttribute("href", "/w/acme/asks/q1?owner=ada");
		await user.click(row);
		await waitFor(() => expect(here()).toBe("/w/acme/asks/q1?owner=ada"));
		await waitFor(() =>
			expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Ada's question?"),
		);
	});

	it("says a link to an ask that names no owner leads nowhere, as it names no ask", async () => {
		const { options, clientFor } = deployment();
		open(options, "/w/acme/asks/acme-1");
		expect(await screen.findByRole("heading", { level: 1, name: "Nothing here" })).toBeVisible();
		expect(screen.queryByText("A question in acme?")).toBeNull();
		expect(clientFor).not.toHaveBeenCalled();
	});

	it("offers a new workspace to someone in none, named and with the deployment's choices", async () => {
		const user = userEvent.setup();
		const make = vi.fn<MakeWorkspace["make"]>(async () => "acme");

		const create: CreateWorkspace = {
			make,
			choices: [
				{
					key: "sharing",
					label: "Share its questions and answers?",
					initial: "off",
					options: [
						{ value: "off", label: "Don't share" },
						{ value: "on", label: "Share to help improve Loopback" },
					],
				},
			],
		};

		const { options } = deployment({ workspaces: [], create });
		open(options, "/");
		await user.click(await screen.findByRole("button", { name: "New workspace" }));
		const dialog = await screen.findByRole("dialog", { name: "New workspace" });
		const submit = within(dialog).getByRole("button", { name: "Create workspace" });
		expect(submit).toBeDisabled();
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Acme");
		expect(within(dialog).getByRole("radio", { name: "Don't share" })).toBeChecked();
		await user.click(within(dialog).getByRole("radio", { name: "Share to help improve Loopback" }));
		await user.click(submit);
		expect(make).toHaveBeenCalledWith({ name: "Acme", choices: { sharing: "on" } });
		await waitFor(() => expect(here()).toBe("/w/acme"));
	});

	it("says so when a workspace isn't the person's, with the way to their inbox", async () => {
		const { options, clientFor } = deployment();
		open(options, "/w/someone-else");
		expect(
			await screen.findByRole("heading", { level: 1, name: "Not one of your workspaces" }),
		).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Go to your inbox" })).toHaveAttribute("href", "/");
		expect(clientFor).not.toHaveBeenCalled();
	});

	it("says an address leads nowhere, rather than opening the inbox in its place", async () => {
		const { options, clientFor } = deployment();
		open(options, "/no/such/page");
		expect(
			await screen.findByRole("heading", { level: 1, name: "Nothing here" }),
		).toBeInTheDocument();
		expect(here()).toBe("/no/such/page");
		expect(clientFor).not.toHaveBeenCalled();
		await userEvent.setup().click(screen.getByRole("link", { name: "Go to your inbox" }));
		await waitFor(() => expect(here()).toBe("/w/acme"));
	});

	it("says so to someone not signed in too, without sending them to sign in first", async () => {
		const { options } = deployment({ signedIn: null });
		open(options, "/no/such/page");
		expect(
			await screen.findByRole("heading", { level: 1, name: "Nothing here" }),
		).toBeInTheDocument();
		expect(here()).toBe("/no/such/page");
	});

	it("keeps a deployment's own pages off the page that says nothing is there", async () => {
		const { options } = deployment({
			extensions: { pages: [{ path: "/terms", Page: () => <h1>Terms</h1>, signedIn: false }] },
		});

		open(options, "/terms");
		expect(await screen.findByRole("heading", { name: "Terms" })).toBeInTheDocument();
		expect(screen.queryByText("Nothing here")).not.toBeInTheDocument();
	});
});

describe("the header", () => {
	it("switches workspace, with a client of the workspace's own", async () => {
		const user = userEvent.setup();
		const { options, clientFor } = deployment({ workspaces: [ACME, BETA] });
		open(options, "/w/acme");
		await user.click(await screen.findByRole("button", { name: "Workspace: Acme" }));
		await user.click(await screen.findByRole("menuitem", { name: "Beta" }));
		await waitFor(() => expect(here()).toBe("/w/beta"));
		expect(clientFor).toHaveBeenLastCalledWith("beta");
	});

	it("links to connecting an agent from the person's menu, followed in the app", async () => {
		const user = userEvent.setup();
		open(deployment().options, "/w/acme");
		await user.click(await screen.findByRole("button", { name: "Account: Ada" }));
		await user.click(await screen.findByRole("menuitem", { name: "Connect an agent" }));
		expect(await screen.findByRole("heading", { name: "Connect an agent" })).toBeInTheDocument();
		expect(here()).toBe("/w/acme/connect");
	});

	it("has no workspace menu when there's one workspace and no way to make another", async () => {
		open(deployment().options, "/w/acme");
		expect(await screen.findByRole("button", { name: "Account: Ada" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Workspace: Acme" })).toBeNull();
	});

	it("says nothing about the connection while it's live", async () => {
		open(deployment().options, "/w/acme");
		expect(await screen.findByRole("navigation", { name: "Threads" })).toBeInTheDocument();
		expect(screen.queryByText("Live")).toBeNull();
		expect(screen.queryByText("Reconnecting")).toBeNull();
	});

	it("says when the connection is down", async () => {
		open(deployment({ connection: "reconnecting" }).options, "/w/acme");
		expect(await screen.findByRole("status")).toHaveTextContent("Reconnecting");
	});

	it("signs out from the person's menu, though nothing else is in it", async () => {
		const user = userEvent.setup();
		const { options, session } = deployment({ signedIn: null });
		const signOut = vi.fn<() => void>(() => session.set(null));
		session.set({ signOut });
		open(options, "/w/acme");
		await user.click(await screen.findByRole("button", { name: "Account" }));
		await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
		expect(signOut).toHaveBeenCalledOnce();
		// The menu goes on home once the sign-out is through, so the page asks for a sign-in twice: the last one counts.
		expect(
			await screen.findByRole("button", { name: "Sign in, then go to /" }),
		).toBeInTheDocument();
	});

	it("lets go of every draft kept in this browser when the person signs out", async () => {
		const user = userEvent.setup();
		const { options, session } = deployment({ signedIn: null });
		session.set({ signOut: () => session.set(null) });
		localStorage.setItem(
			'loopback.draft.ada.["ada","w-1"].comment',
			JSON.stringify("Unsent words"),
		);
		localStorage.setItem("loopback.notify", "on");
		open(options, "/w/acme");
		await user.click(await screen.findByRole("button", { name: "Account" }));
		await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
		// The menu goes on home once the sign-out is through, so the page asks for a sign-in twice: the last one counts.
		expect(
			await screen.findByRole("button", { name: "Sign in, then go to /" }),
		).toBeInTheDocument();
		expect(Object.keys(localStorage)).toEqual(["loopback.notify"]);
	});

	it("keeps the drafts until the host's sign-out has gone through", async () => {
		const user = userEvent.setup();
		const { options, session } = deployment({ signedIn: null });
		const held = Promise.withResolvers<void>();
		session.set({ signOut: () => held.promise });
		localStorage.setItem(DRAFT, JSON.stringify("Unsent words"));
		open(options, "/w/acme");
		await user.click(await screen.findByRole("button", { name: "Account" }));
		await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
		expect(localStorage.getItem(DRAFT)).not.toBeNull();
		act(() => {
			session.set(null);
			held.resolve();
		});
		await waitFor(() => expect(localStorage.getItem(DRAFT)).toBeNull());
	});

	it("goes home (and on to the workspace) after a sign-out that went through, from the account menu", async () => {
		const user = userEvent.setup();
		const { options, session } = deployment({ signedIn: null });
		session.set({ name: "Ada", signOut: () => undefined });
		open(options, "/w/acme/connect");
		await user.click(await screen.findByRole("button", { name: "Account: Ada" }));
		await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
		await waitFor(() => expect(here()).toBe("/w/acme"));
	});

	describe("when the host refuses to sign the person out", () => {
		const unhandled: Array<Error> = [];

		const record = (reason: Error) => {
			unhandled.push(reason);
		};

		beforeEach(() => {
			unhandled.length = 0;
			process.on("unhandledRejection", record);
		});

		afterEach(() => {
			process.off("unhandledRejection", record);
		});

		it("keeps their drafts, stays where they are and raises nothing, from the account menu", async () => {
			const user = userEvent.setup();
			const signOut = vi.fn<() => Promise<void>>(() => Promise.reject(new Error("refused")));
			const { options } = deployment({ signedIn: { name: "Ada", signOut } });
			localStorage.setItem(DRAFT, JSON.stringify("Unsent words"));
			open(options, "/w/acme/connect");
			await user.click(await screen.findByRole("button", { name: "Account: Ada" }));
			await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
			await settle(signOut);
			expect(signOut).toHaveBeenCalledOnce();
			expect(localStorage.getItem(DRAFT)).toBe(JSON.stringify("Unsent words"));
			expect(here()).toBe("/w/acme/connect");
			expect(unhandled).toEqual([]);
		});

		it("does the same from the agent-credential page's button", async () => {
			const user = userEvent.setup();
			const signOut = vi.fn<() => Promise<void>>(() => Promise.reject(new Error("refused")));

			const { options } = deployment({
				whoami: signedInWith("agent"),
				signedIn: { name: "Ada", signOut },
			});

			localStorage.setItem(DRAFT, JSON.stringify("Unsent words"));
			open(options, "/w/acme/connect");
			await user.click(await screen.findByRole("button", { name: "Sign out" }));
			await settle(signOut);
			expect(signOut).toHaveBeenCalledOnce();
			expect(localStorage.getItem(DRAFT)).toBe(JSON.stringify("Unsent words"));
			expect(here()).toBe("/w/acme/connect");
			expect(unhandled).toEqual([]);
		});

		it("does the same when the sign-out throws at once", async () => {
			const user = userEvent.setup();

			const signOut = vi.fn<() => void>(() => {
				throw new Error("refused");
			});

			const { options } = deployment({ signedIn: { name: "Ada", signOut } });
			localStorage.setItem(DRAFT, JSON.stringify("Unsent words"));
			open(options, "/w/acme/connect");
			await user.click(await screen.findByRole("button", { name: "Account: Ada" }));
			await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
			await settle(signOut);
			expect(signOut).toHaveBeenCalledOnce();
			expect(localStorage.getItem(DRAFT)).toBe(JSON.stringify("Unsent words"));
			expect(here()).toBe("/w/acme/connect");
			expect(unhandled).toEqual([]);
		});
	});

	it("says when the browser has blocked notifications, rather than asking again", async () => {
		const user = userEvent.setup();
		const requestPermission = vi.fn<() => Promise<NotificationPermission>>();
		vi.stubGlobal("Notification", { permission: "denied", requestPermission });
		open(deployment().options, "/w/acme");

		const bell = await screen.findByRole("button", {
			name: "Notifications are blocked in this browser's settings",
		});

		await user.click(bell);
		expect(requestPermission).not.toHaveBeenCalled();
		expect(bell).toHaveAttribute("aria-pressed", "false");
		vi.unstubAllGlobals();
	});

	it("turns notifications on from the bell, once the browser allows them", async () => {
		const user = userEvent.setup();
		const requestPermission = vi.fn<() => Promise<NotificationPermission>>(async () => "granted");
		vi.stubGlobal("Notification", { permission: "default", requestPermission });
		open(deployment().options, "/w/acme");
		await user.click(await screen.findByRole("button", { name: "Notify me when an agent asks" }));
		expect(requestPermission).toHaveBeenCalledOnce();
		expect(screen.getByRole("button", { name: "Turn notifications off" })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		vi.unstubAllGlobals();
	});

	it("puts search, notifications and the fold in the header, the fold first on the rail", async () => {
		const user = userEvent.setup();
		vi.stubGlobal("Notification", {
			permission: "default",
			requestPermission: vi.fn<() => Promise<NotificationPermission>>(),
		});
		open(deployment().options, "/w/acme");
		expect(await screen.findByRole("navigation", { name: "Threads" })).toBeInTheDocument();
		expect(headerButtons()).toEqual([
			"Search",
			expect.stringMatching(/otif/),
			"Collapse the inbox list",
		]);
		// On the rail the mark is the fold, and search is above the bell.
		await user.click(screen.getByRole("button", { name: "Collapse the inbox list" }));
		expect(headerButtons()).toEqual([
			"Expand the inbox list",
			"Search",
			expect.stringMatching(/otif/),
		]);
		// It opens search in the list's place.
		await user.click(screen.getByRole("button", { name: "Search" }));
		expect(screen.getByRole("searchbox")).toBeVisible();
		vi.unstubAllGlobals();
	});

	it("offers no signing out where there is nothing to sign out of", async () => {
		const user = userEvent.setup();
		open(deployment({ signedIn: {} }).options, "/w/acme");
		await user.click(await screen.findByRole("button", { name: "Account" }));
		expect(await screen.findByRole("menuitem", { name: "Connect an agent" })).toBeInTheDocument();
		expect(screen.queryByRole("menuitem", { name: "Sign out" })).toBeNull();
	});
});

describe("the list's foot and the rail", () => {
	it("puts the person at the foot of the list, by name, and their menu opens from there", async () => {
		const user = userEvent.setup();
		open(deployment().options, "/w/acme");
		const account = await screen.findByRole("button", { name: "Account: Ada" });
		expect(account).toHaveTextContent("Ada");
		const list = account.closest("aside");
		expect(list).toBeInstanceOf(HTMLElement);
		expect(within(list!).getByRole("navigation", { name: "Threads" })).toBeInTheDocument();
		await user.click(account);
		expect(await screen.findByRole("menuitem", { name: "Connect an agent" })).toBeInTheDocument();
	});

	it("opens the list out by the mark on the rail, the one button that does", async () => {
		const user = userEvent.setup();
		open(deployment().options, "/w/acme");
		await user.click(await screen.findByRole("button", { name: "Collapse the inbox list" }));
		const mark = screen.getByRole("button", { name: /Expand/ });
		expect(mark).toHaveAttribute("aria-expanded", "false");
		// The mark itself, and the icon that stands in for it under the pointer and the keyboard.
		expect(mark.querySelector('[viewBox="2 4 86 72"]')).not.toBeNull();
		expect(screen.queryByRole("link", { name: "Loopback" })).toBeNull();
		await user.click(mark);
		expect(screen.getByRole("button", { name: "Collapse the inbox list" })).toHaveAttribute(
			"aria-expanded",
			"true",
		);
		expect(screen.queryByRole("button", { name: /Expand/ })).toBeNull();
	});

	it("keeps the focus on the fold as the keyboard folds the list and opens it out", async () => {
		const user = userEvent.setup();
		open(deployment().options, "/w/acme");
		(await screen.findByRole("button", { name: "Collapse the inbox list" })).focus();
		await user.keyboard("{Enter}");
		expect(screen.getByRole("button", { name: "Expand the inbox list" })).toHaveFocus();
		await user.keyboard("{Enter}");
		expect(screen.getByRole("button", { name: "Collapse the inbox list" })).toHaveFocus();
	});

	it("draws the person as an avatar on the rail, their menu still working", async () => {
		const user = userEvent.setup();
		open(deployment().options, "/w/acme");
		await user.click(await screen.findByRole("button", { name: "Collapse the inbox list" }));
		const account = screen.getByRole("button", { name: "Account: Ada" });
		expect(account).toHaveTextContent("A");
		expect(account).not.toHaveTextContent("Ada");
		await user.click(account);
		await user.click(await screen.findByRole("menuitem", { name: "Connect an agent" }));
		expect(here()).toBe("/w/acme/connect");
	});

	it("draws the person square, the workspace tile's shape and size, across the list and on the rail", async () => {
		const user = userEvent.setup();
		open(deployment().options, "/w/acme");
		// The workspace's own tile at the foot of the list: the whole 48 square, its corners 8.
		const square = ["size-12", "rounded-lg"];
		const across = (await screen.findByRole("button", { name: "Account: Ada" })).firstElementChild;
		expect(across).toHaveClass(...square);
		expect(across).not.toHaveClass("rounded-full");
		await user.click(screen.getByRole("button", { name: "Collapse the inbox list" }));
		const rail = screen.getByRole("button", { name: "Account: Ada" }).firstElementChild;
		expect(rail).toHaveClass(...square);
		expect(rail).not.toHaveClass("rounded-full");
	});
});

/** The slot that leads each row of the menu open, before its words. */
const leads = () =>
	screen.getAllByRole("menuitem").map((item) => item.querySelector("[data-lead]")?.className);

describe("the menus' one left edge", () => {
	it("leads every row of the workspaces' menu with a slot as wide as a workspace's tile", async () => {
		const user = userEvent.setup();

		const { options } = deployment({
			workspaces: [ACME, BETA],
			create: { make: async () => "gamma" },
		});

		open(options, "/w/acme");
		await user.click(await screen.findByRole("button", { name: "Workspace: Acme" }));
		await screen.findByRole("menuitem", { name: "New workspace" });
		expect(new Set(leads())).toEqual(new Set(["flex w-[30px] shrink-0 justify-center"]));
		// Kumo insets a row with no icon of its own where another has one, the heading among them.
		expect(document.querySelector("[data-kumo-part=icon]")).toBeNull();
	});

	it("heads the person's menu with their picture beside their name, in the items' slot", async () => {
		const user = userEvent.setup();
		open(deployment().options, "/w/acme");
		await user.click(await screen.findByRole("button", { name: "Account: Ada" }));
		await screen.findByRole("menuitem", { name: "Connect an agent" });
		const slot = "flex w-8 shrink-0 justify-center";
		expect(new Set(leads())).toEqual(new Set([slot]));
		const head = screen.getByText("Ada", { selector: "[data-account-name]" }).parentElement;
		expect(head?.querySelector("[data-lead]")?.className).toBe(slot);
		expect(head?.querySelector("[data-lead] > span")).toHaveClass("size-8", "rounded-lg");
		expect(document.querySelector("[data-kumo-part=icon]")).toBeNull();
	});
});

describe("the workspace switcher", () => {
	it("is the workspace's tile at the end of the person's bar, named on hover, and its menu says who is in each and what waits", async () => {
		const user = userEvent.setup();

		const { options } = deployment({
			workspaces: [
				{ ...ACME, people: 4, waiting: 3 },
				{ ...BETA, people: 1, waiting: 2 },
			],
		});

		open(options, "/w/acme");
		const trigger = await screen.findByRole("button", { name: "Workspace: Acme" });
		const account = screen.getByRole("button", { name: "Account: Ada" });
		expect(trigger).toHaveAttribute("title", "Acme");
		expect(trigger.closest("header")).toBeNull();
		expect(trigger.parentElement).toContainElement(account);
		expect(
			account.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		await user.click(trigger);
		// What waits in the workspace open is in its list already.
		expect(await screen.findByRole("menuitem", { name: /Acme/ })).toHaveTextContent("4 people");
		expect(screen.getByRole("menuitem", { name: /Acme/ })).not.toHaveTextContent("waiting");
		expect(await screen.findByRole("menuitem", { name: /Beta/ })).toHaveTextContent(
			"Just you · 2 waiting",
		);
	});

	it("opens from the rail as well, and makes a workspace from the menu", async () => {
		const user = userEvent.setup();
		const make = vi.fn<MakeWorkspace["make"]>(async () => "gamma");
		const { options } = deployment({ workspaces: [ACME, BETA], create: { make } });
		open(options, "/w/acme");
		await user.click(await screen.findByRole("button", { name: "Collapse the inbox list" }));
		const tile = screen.getByRole("button", { name: "Workspace: Acme" });
		// Above the person's picture, where the fold was.
		const account = screen.getByRole("button", { name: "Account: Ada" });
		expect(account.compareDocumentPosition(tile) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
		await user.click(tile);
		await user.click(await screen.findByRole("menuitem", { name: "New workspace" }));
		const dialog = await screen.findByRole("dialog", { name: "New workspace" });
		await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Gamma{Enter}");
		expect(make).toHaveBeenCalledWith({ name: "Gamma", choices: {} });
		await waitFor(() => expect(here()).toBe("/w/gamma"));
	});
});

/** A deployment's pictures of a workspace's people: an address naming the workspace and the person. */
const picturesIn =
	(workspace: string): PictureOf =>
	(person) =>
		`https://pictures.test/${workspace}/${person}`;

describe("the workspace shown, as the deployment is told it", () => {
	it("is the one the path names, and the other after a switch on the rail", async () => {
		const user = userEvent.setup();
		const shown = vi.fn<(workspace: string) => void>();
		open(deployment({ workspaces: [ACME, BETA], useShown: shown }).options, "/w/acme");
		await screen.findByRole("heading", { name: "A question in acme?" });
		expect(shown).toHaveBeenLastCalledWith("acme");
		await user.click(await screen.findByRole("button", { name: "Workspace: Acme" }));
		await user.click(await screen.findByRole("menuitem", { name: "Beta" }));
		await screen.findByRole("heading", { name: "A question in beta?" });
		expect(shown).toHaveBeenLastCalledWith("beta");
	});

	it("is the preferred one, under a page in the app whose path names none", async () => {
		const shown = vi.fn<(workspace: string) => void>();

		const { options } = deployment({
			workspaces: [ACME, BETA],
			preferred: "beta",
			useShown: shown,
			extensions: {
				pages: [
					{ path: "/account", Page: () => <h1>Your account</h1>, signedIn: true, inApp: true },
				],
			},
		});

		open(options, "/account");
		await screen.findByRole("heading", { name: "Your account" });
		expect(new Set(shown.mock.calls.map(([workspace]) => workspace))).toEqual(new Set(["beta"]));
	});

	it("is nothing for a page standing alone, with no workspace to sit beside", async () => {
		const shown = vi.fn<(workspace: string) => void>();

		const { options } = deployment({
			workspaces: [],
			useShown: shown,
			extensions: {
				pages: [
					{ path: "/account", Page: () => <h1>Your account</h1>, signedIn: true, inApp: true },
				],
			},
		});

		open(options, "/account");
		await screen.findByRole("heading", { name: "Your account" });
		expect(shown).not.toHaveBeenCalled();
	});

	it("is the one whose people's pictures are asked for", async () => {
		const user = userEvent.setup();
		const pictures = vi.fn<(workspace: string) => PictureOf>(() => () => undefined);
		open(deployment({ workspaces: [ACME, BETA], usePictures: pictures }).options, "/w/acme");
		await screen.findByRole("heading", { name: "A question in acme?" });
		expect(pictures).toHaveBeenLastCalledWith("acme");
		await user.click(await screen.findByRole("button", { name: "Workspace: Acme" }));
		await user.click(await screen.findByRole("menuitem", { name: "Beta" }));
		await screen.findByRole("heading", { name: "A question in beta?" });
		expect(pictures).toHaveBeenLastCalledWith("beta");
	});

	it("gives the inbox the pictures the deployment answers for it", async () => {
		const extensions: Extensions = {
			Banner: () => <p>{usePictureOf()("ada") ?? "No picture"}</p>,
		};

		open(deployment({ usePictures: picturesIn, extensions }).options, "/w/acme");
		expect(await screen.findByText("https://pictures.test/acme/ada")).toBeInTheDocument();
	});
});

describe("pages beside the list", () => {
	it("draws a deployment's page marked in-app beside the list of the workspace its path names, its banner above", async () => {
		const extensions: Extensions = {
			pages: [
				{
					path: `${INBOX_ROUTES.space}/settings`,
					Page: () => (
						<Page back={{ to: "/", label: "Back" }} title="Settings">
							<Section title="Members">Nobody yet</Section>
						</Page>
					),
					signedIn: true,
					inApp: true,
				},
			],
			Banner: () => <p>Add a passkey</p>,
		};

		const { options, clientFor } = deployment({
			workspaces: [ACME, BETA],
			preferred: "beta",
			extensions,
		});

		open(options, "/w/acme/settings");
		expect(await screen.findByRole("heading", { name: "Settings" })).toBeInTheDocument();
		expect(screen.getByRole("navigation", { name: "Threads" })).toBeInTheDocument();
		expect(clientFor).toHaveBeenLastCalledWith("acme");
		expect(screen.getByText("Add a passkey")).toBeInTheDocument();
		// Drawn in the app, the list is the way back.
		expect(screen.queryByRole("link", { name: "Back" })).toBeNull();
	});

	it("opens a page marked in-app without a workspace in its path beside the preferred one", async () => {
		const { options, clientFor } = deployment({
			workspaces: [ACME, BETA],
			preferred: "beta",
			extensions: {
				pages: [
					{ path: "/account", Page: () => <h1>Your account</h1>, signedIn: true, inApp: true },
				],
			},
		});

		open(options, "/account");
		expect(await screen.findByRole("heading", { name: "Your account" })).toBeInTheDocument();
		expect(clientFor).toHaveBeenLastCalledWith("beta");
	});

	it("draws a page marked in-app on its own for someone in no workspace, not the offer of one", async () => {
		const { options, clientFor } = deployment({
			workspaces: [],
			extensions: {
				pages: [
					{
						path: "/account",
						Page: () => (
							<Page back={{ to: "/", label: "Back to the inbox" }} title="Your account">
								<p>Delete your account</p>
							</Page>
						),
						signedIn: true,
						inApp: true,
					},
				],
			},
		});

		open(options, "/account");
		expect(await screen.findByRole("heading", { name: "Your account" })).toBeInTheDocument();
		expect(screen.getByText("Delete your account")).toBeInTheDocument();
		expect(screen.queryByText("You're not in a workspace")).not.toBeInTheDocument();
		// Alone: the way back, and no workspace's inbox opened beside it.
		expect(screen.getByRole("link", { name: "Back to the inbox" })).toHaveAttribute("href", "/");
		expect(clientFor).not.toHaveBeenCalled();
	});

	it("shows how to connect an agent beside the list", async () => {
		open(deployment().options, "/w/acme/connect");
		expect(await screen.findByRole("heading", { name: "Connect an agent" })).toBeInTheDocument();
		expect(screen.getByRole("navigation", { name: "Threads" })).toBeInTheDocument();
	});
});

describe("a deployment's own", () => {
	it("pages, menu items and banner sit in the app", async () => {
		const user = userEvent.setup();

		const extensions: Extensions = {
			pages: [{ path: "/account", Page: () => <h1>Your account</h1>, signedIn: true }],
			accountMenu: [{ label: "Your account", icon: Person, to: "/account" }],
			workspaceMenu: (workspace) => [{ label: "Members", to: `/w/${workspace}/members` }],
			Banner: ({ workspace }) => <p>Add a passkey to {workspace}</p>,
		};

		open(deployment({ extensions }).options, "/w/acme");
		expect(await screen.findByText("Add a passkey to acme")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Account: Ada" }));
		await user.click(await screen.findByRole("menuitem", { name: "Your account" }));
		expect(await screen.findByRole("heading", { name: "Your account" })).toBeInTheDocument();
		expect(here()).toBe("/account");
	});
});

/** Something to copy, found by all of its words, however a narrow screen is allowed to wrap it. */
const toCopy = (text: string) =>
	screen.findByText((_, element) => element?.tagName === "P" && element.textContent === text);

/** The ask opened beside the list: its question as the page's heading. */
const askOpen = () => screen.queryByRole("heading", { name: "A question in acme?" });

/** Whose asks the feeds say are paused, as a test has them say: Ada's, or nobody's. */
const pausing = () => {
	const until = new Date(Date.now() + 5 * 24 * 3_600_000).toISOString();
	const feeds = Effect.runSync(SubscriptionRef.make<InboxState["paused"]>(new Map()));

	const say = (paused: InboxState["paused"]) =>
		act(() => Effect.runSync(SubscriptionRef.set(feeds, paused)));

	return {
		until,
		paused: SubscriptionRef.changes(feeds),
		pause: () => say(new Map([["ada", until]])),
		lift: () => say(new Map()),
	};
};

/** Two questions in Acme, the newest first, and the links to each. */
const TWO = [ask("acme-2", "A second question?"), ask("acme-1", "A question in acme?")];
const FIRST_ASK = "/w/acme/asks/acme-1?owner=ada";
const SECOND_ASK = "/w/acme/asks/acme-2?owner=ada";

/** The row an ask is listed in. */
const row = (path: string): HTMLElement => {
	const found = document.querySelector<HTMLElement>(`nav a[href="${path}"]`);

	if (found === null) {
		throw new Error(`No row links to ${path}.`);
	}

	return found;
};

/** The deployment's cover, where it is drawn. */
const cover = () => screen.queryByText("Your agents are waiting");

describe("a deployment's cover", () => {
	/** Hosted's, in outline: over the inbox while the person's own asks are paused, with a card for one. */
	const whilePaused: Extensions = {
		useCover: () =>
			usePaused() === undefined ? undefined : (
				<p>
					Your agents are waiting <Link to={FIRST_ASK}>The first question</Link>
				</p>
			),
	};

	it("draws in place of the ask that would open by itself", async () => {
		const extensions: Extensions = { useCover: () => <p>Your agents are waiting</p> };
		open(deployment({ extensions }).options, "/w/acme");
		expect(await screen.findByText("Your agents are waiting")).toBeInTheDocument();
		// The list still shows what waits, and opening it is the way back to work.
		expect(await screen.findByText("A question in acme?")).toBeInTheDocument();
		expect(askOpen()).toBeNull();
	});

	it("draws over the ask open as it comes up, at once, and gives it back as it was", async () => {
		const user = userEvent.setup();
		const { paused, pause, lift } = pausing();
		open(deployment({ extensions: whilePaused, asks: TWO, paused }).options, FIRST_ASK);
		expect(await screen.findByRole("heading", { name: "A question in acme?" })).toBeVisible();
		await user.type(screen.getByRole("textbox"), "Use eu");
		pause();
		expect(cover()).toBeVisible();
		expect(askOpen()).toBeNull();
		expect(here()).toBe(FIRST_ASK);
		lift();
		expect(cover()).toBeNull();
		expect(askOpen()).toBeVisible();
		expect(screen.getByRole("textbox")).toHaveValue("Use eu");
		expect(here()).toBe(FIRST_ASK);
	});

	it("draws over the ask a page is loaded at", async () => {
		const { paused, pause } = pausing();
		pause();
		open(deployment({ extensions: whilePaused, asks: TWO, paused }).options, FIRST_ASK);
		expect(await screen.findByText("Your agents are waiting")).toBeVisible();
		expect(askOpen()).toBeNull();
	});

	it("gives way to an ask opened from it or from the list, the one it came up over among them", async () => {
		const user = userEvent.setup();
		const { paused, pause } = pausing();
		open(deployment({ extensions: whilePaused, asks: TWO, paused }).options, FIRST_ASK);
		expect(await screen.findByRole("heading", { name: "A question in acme?" })).toBeVisible();
		pause();
		await user.click(screen.getByRole("link", { name: "The first question" }));
		expect(await screen.findByRole("heading", { name: "A question in acme?" })).toBeVisible();
		expect(cover()).toBeNull();
		await user.click(row(SECOND_ASK));
		expect(await screen.findByRole("heading", { name: "A second question?" })).toBeVisible();
		expect(cover()).toBeNull();
	});

	it("gives way to the ask it came up over, opened again from the list", async () => {
		const user = userEvent.setup();
		const { paused, pause } = pausing();
		open(deployment({ extensions: whilePaused, asks: TWO, paused }).options, FIRST_ASK);
		expect(await screen.findByRole("heading", { name: "A question in acme?" })).toBeVisible();
		pause();
		await user.click(row(FIRST_ASK));
		expect(await screen.findByRole("heading", { name: "A question in acme?" })).toBeVisible();
		expect(cover()).toBeNull();
	});

	it("is back at the inbox's home, and over the view the person is on as it next comes up", async () => {
		const user = userEvent.setup();
		const { paused, pause, lift } = pausing();
		open(deployment({ extensions: whilePaused, asks: TWO, paused }).options, "/w/acme");
		expect(await screen.findByRole("heading", { name: "A second question?" })).toBeVisible();
		pause();
		await user.click(row(FIRST_ASK));
		expect(await screen.findByRole("heading", { name: "A question in acme?" })).toBeVisible();
		act(() => window.history.back());
		expect(await screen.findByText("Your agents are waiting")).toBeVisible();
		await user.click(row(FIRST_ASK));
		await waitFor(() => expect(cover()).toBeNull());
		// Lifted and paused again, it comes up over the ask that is open.
		lift();
		pause();
		expect(cover()).toBeVisible();
		expect(askOpen()).toBeNull();
	});

	it("is at the inbox's home, gone to from an ask it gave way to", async () => {
		const user = userEvent.setup();
		const { paused, pause } = pausing();
		open(deployment({ extensions: whilePaused, asks: TWO, paused }).options, FIRST_ASK);
		expect(await screen.findByRole("heading", { name: "A question in acme?" })).toBeVisible();
		pause();
		await user.click(row(SECOND_ASK));
		expect(await screen.findByRole("heading", { name: "A second question?" })).toBeVisible();
		await user.click(screen.getByRole("link", { name: "Loopback" }));
		expect(here()).toBe("/w/acme");
		expect(cover()).toBeVisible();
	});

	it("comes up over an ask of another workspace the person goes to", async () => {
		const user = userEvent.setup();
		const { paused, pause } = pausing();

		const extensions: Extensions = {
			...whilePaused,
			Banner: () => <Link to="/w/beta/asks/acme-1?owner=ada">The same in Beta</Link>,
		};

		const { options } = deployment({ extensions, asks: TWO, paused, workspaces: [ACME, BETA] });
		open(options, FIRST_ASK);
		expect(await screen.findByRole("heading", { name: "A question in acme?" })).toBeVisible();
		pause();
		await user.click(row(FIRST_ASK));
		await waitFor(() => expect(cover()).toBeNull());
		await user.click(screen.getByRole("link", { name: "The same in Beta" }));
		expect(await screen.findByText("Your agents are waiting")).toBeVisible();
		expect(askOpen()).toBeNull();
	});

	it("leaves the ask to open by itself when it draws nothing", async () => {
		const extensions: Extensions = { useCover: () => undefined };
		open(deployment({ extensions }).options, "/w/acme");
		expect(await screen.findByRole("heading", { name: "A question in acme?" })).toBeInTheDocument();
	});

	it("comes up over the first ask opened from the page it found open", async () => {
		const user = userEvent.setup();
		const { paused, pause } = pausing();

		const extensions: Extensions = {
			...whilePaused,
			pages: [
				{
					path: `${INBOX_ROUTES.space}/settings`,
					signedIn: true,
					inApp: true,
					Page: () => <h1>Settings</h1>,
				},
			],
		};

		open(deployment({ extensions, asks: TWO, paused }).options, "/w/acme/settings");
		expect(await screen.findByRole("heading", { name: "Settings" })).toBeVisible();
		pause();
		expect(cover()).toBeNull();
		await user.click(row(FIRST_ASK));
		expect(await screen.findByText("Your agents are waiting")).toBeVisible();
		expect(askOpen()).toBeNull();
	});

	it("gives way to a page open beside the list", async () => {
		const extensions: Extensions = {
			useCover: () => <p>Your agents are waiting</p>,
			pages: [
				{
					path: `${INBOX_ROUTES.space}/settings`,
					signedIn: true,
					inApp: true,
					Page: () => (
						<Page back={{ to: "/", label: "Back" }} title="Settings">
							<Section title="Name">Acme</Section>
						</Page>
					),
				},
			],
		};

		open(deployment({ extensions }).options, "/w/acme/settings");
		expect(await screen.findByRole("heading", { name: "Settings" })).toBeInTheDocument();
		expect(screen.queryByText("Your agents are waiting")).toBeNull();
	});

	it("is asked for the workspace on screen", async () => {
		const asked: Array<string> = [];

		const extensions: Extensions = {
			useCover: (workspace) => {
				asked.push(workspace);

				return undefined;
			},
		};

		open(deployment({ extensions }).options, "/w/acme");
		await screen.findByRole("heading", { name: "A question in acme?" });
		expect(new Set(asked)).toEqual(new Set(["acme"]));
	});
});

describe("a deployment's start for a workspace with nothing to show", () => {
	/** The deployment's start, as it draws it for each workspace: named, so a test can tell whose. */
	const starting: Extensions = {
		useEmpty: (workspace) => ({
			list: <p>{`Steps for ${workspace}`}</p>,
			main: <h2>{`Set up ${workspace}`}</h2>,
		}),
	};

	it("draws it in the list and beside it, for the workspace open", async () => {
		open(deployment({ extensions: starting, asks: [] }).options, "/w/acme");
		expect(await screen.findByRole("heading", { name: "Set up acme" })).toBeVisible();
		expect(screen.getByText("Steps for acme")).toBeVisible();
		expect(screen.queryByText("Nothing yet")).toBeNull();
		expect(screen.queryByText("All done")).toBeNull();
	});

	it("leaves Nothing yet and All done where it draws nothing", async () => {
		const extensions: Extensions = { useEmpty: () => undefined };
		open(deployment({ extensions, asks: [] }).options, "/w/acme");
		expect(await screen.findByText("Nothing yet")).toBeVisible();
		expect(screen.getByText("All done")).toBeVisible();
	});
});

describe("a deployment's wall over a workspace's replies", () => {
	const LINE = "Your agents can't reach you until Monday.";

	it("puts its line and Subscribe in the open ask's dock, in place of its moves, until it lifts", async () => {
		const user = userEvent.setup();
		const onSubscribe = vi.fn<() => void>();

		const wall = held<{ line: string; onSubscribe: () => void } | undefined>({
			line: LINE,
			onSubscribe,
		});

		const asked: Array<string> = [];

		const extensions: Extensions = {
			useWalled: (workspace) => {
				asked.push(workspace);

				return wall.use();
			},
		};

		const until = new Date(Date.now() + 5 * 24 * 3_600_000).toISOString();

		const paused = Effect.runSync(
			SubscriptionRef.make<InboxState["paused"]>(new Map([["ada", until]])),
		);

		open(
			deployment({ extensions, paused: SubscriptionRef.changes(paused) }).options,
			"/w/acme/asks/acme-1?owner=ada",
		);
		expect(await screen.findByRole("heading", { name: "A question in acme?" })).toBeVisible();
		expect(await screen.findByText(LINE)).toBeVisible();
		expect(screen.queryByRole("button", { name: /^(Send|Ask back|Dismiss)/ })).toBeNull();
		await user.click(screen.getByRole("button", { name: "Subscribe" }));
		expect(onSubscribe).toHaveBeenCalledOnce();
		expect(new Set(asked)).toEqual(new Set(["acme"]));
		// The deployment's word alone lifts nothing: the store's does, and the line says until when.
		act(() => wall.set(undefined));
		expect(screen.queryByText(LINE)).toBeNull();
		expect(screen.getByText(/^Paused until .+\.$/)).toBeVisible();
		expect(screen.queryByRole("button", { name: /^Send/ })).toBeNull();
		// Subscribed: the moves come back, nothing reloaded.
		act(() => Effect.runSync(SubscriptionRef.set(paused, new Map())));
		expect(await screen.findByRole("button", { name: /^Send/ })).toBeVisible();
		expect(screen.queryByText(LINE)).toBeNull();
		expect(screen.queryByRole("button", { name: "Subscribe" })).toBeNull();
	});
});

describe("the kind of credential someone signs in with", () => {
	it("refuses an agent's credential in neutral words where the deployment gives none of its own", async () => {
		const user = userEvent.setup();
		const signOut = vi.fn<() => void>();
		open(
			deployment({ whoami: signedInWith("agent"), signedIn: { name: "Ada", signOut } }).options,
			"/w/acme",
		);
		expect(
			await screen.findByRole("heading", { level: 1, name: "That's an agent's sign-in" }),
		).toBeInTheDocument();
		expect(screen.getByText(/Sign out, and sign in as yourself/)).toBeVisible();
		expect(screen.queryByText(/token/)).toBeNull();
		expect(screen.queryByText("A question in acme?")).toBeNull();
		await user.click(screen.getByRole("button", { name: "Sign out" }));
		expect(signOut).toHaveBeenCalledOnce();
	});

	it("refuses it in the deployment's own words, as its session gives them", async () => {
		const { options } = deployment({ whoami: signedInWith("agent") });
		open(
			{
				...options,
				session: {
					...options.session,
					agentCredential: {
						title: "That's an agent's token",
						description:
							"Agents ask with it, and only you can answer. Sign in with your inbox token.",
					},
				},
			},
			"/w/acme",
		);
		expect(
			await screen.findByRole("heading", { level: 1, name: "That's an agent's token" }),
		).toBeInTheDocument();
		expect(screen.getByText(/Sign in with your inbox token\./)).toBeVisible();
	});

	it("opens the inbox for the person's own", async () => {
		open(deployment({ whoami: signedInWith("person") }).options, "/w/acme");
		expect(await screen.findAllByText("A question in acme?")).not.toHaveLength(0);
		await act(async () => {});
		expect(screen.queryByText("That's an agent's sign-in")).toBeNull();
	});

	it("opens nothing until the server says who is signed in", async () => {
		open(deployment({ whoami: Effect.never }).options, "/w/acme");
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 50);
				}),
		);
		expect(screen.queryByText("A question in acme?")).toBeNull();
		expect(screen.queryByText("That's an agent's sign-in")).toBeNull();
	});

	it("shows a whoami that failed as a failure, and asks again with Try again", async () => {
		const user = userEvent.setup();
		let asked = 0;

		const refused = Effect.suspend(() => {
			asked += 1;

			return Effect.fail(
				new ApiError({ status: 403, code: "auth.unauthorized", message: "Sign in again." }),
			);
		});

		open(deployment({ whoami: refused }).options, "/w/acme");
		expect(
			await screen.findByRole("heading", { level: 1, name: "Loopback couldn't say who you are" }),
		).toBeInTheDocument();
		expect(screen.getByText(/Sign in again\./)).toBeVisible();
		expect(screen.queryByText("A question in acme?")).toBeNull();
		await user.click(screen.getByRole("button", { name: "Try again" }));
		await waitFor(() => expect(asked).toBe(2));
	});
});

describe("connecting an agent", () => {
	it("says to install the plugin and sign in to its server where the server says agents use OAuth", async () => {
		open(deployment({ agents: "oauth" }).options, "/w/acme/connect");
		expect(
			await toCopy(
				`claude plugin install loopback --marketplace LoopBackTools/claude-plugin --config mcp_url=${location.origin}/mcp`,
			),
		).toBeInTheDocument();
		expect(
			screen.getByText(
				"Then run /mcp in Claude Code, choose plugin:loopback:loopback and sign in.",
			),
		).toBeInTheDocument();
		// The plugin holds the MCP server: one added by hand at its address would take its place.
		expect(document.body.textContent).not.toContain("claude mcp add");
		expect(document.body.textContent).not.toContain("LOOPBACK_TOKEN");
	});

	it("installs the plugin with no address of its own for Loopback's hosted one", async () => {
		const edge = "https://app.loopback.tools";
		open(deployment({ agents: "oauth", edge }).options, "/w/acme/connect");
		expect(
			await toCopy("claude plugin install loopback --marketplace LoopBackTools/claude-plugin"),
		).toBeInTheDocument();
		expect(document.body.textContent).not.toContain("mcp_url");
	});

	it("says to send the token, and not to install the plugin, where the server says agents do", async () => {
		open(deployment({ agents: "token" }).options, "/w/acme/connect");
		const command = `claude mcp add --scope user --transport http loopback ${location.origin}/mcp --header "Authorization: Bearer $LOOPBACK_TOKEN"`;
		const box = await toCopy(command);
		// Each part is kept whole and the spaces between them are not, so a long command wraps between
		// its parts; a part wider than the box, as at high zoom, breaks inside itself rather than run
		// past the box's edge.
		const parts = [...box.querySelectorAll(":scope > span")];
		expect(parts.map((part) => part.textContent)).toEqual(commandParts(command));

		for (const part of parts) {
			expect(part).toHaveClass("inline-block", "max-w-full", "wrap-anywhere");
		}

		// The plugin's server signs in with OAuth only, so it can't connect here.
		expect(document.body.textContent).not.toContain("claude plugin install");
		expect(document.body.textContent).not.toContain("/mcp in Claude Code");
	});

	it("shows no steps where the server couldn't say how agents sign in, says why, and asks again", async () => {
		const user = userEvent.setup();
		let asked = 0;

		const agents = Effect.suspend(() => {
			asked += 1;

			return asked === 1
				? Effect.fail(
						new ApiError({
							status: 503,
							code: "unknown",
							message: "Loopback answered 503 asked how agents sign in.",
						}),
					)
				: Effect.succeed("oauth" as const);
		});

		open(deployment({ agents }).options, "/w/acme/connect");
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"The steps didn't load. Loopback answered 503 asked how agents sign in.",
		);
		expect(screen.getByRole("heading", { level: 1, name: "Connect an agent" })).toBeInTheDocument();
		// Neither kind's: a token's steps don't work where agents sign in with OAuth, nor the other way.
		expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
		expect(document.body.textContent).not.toContain("LOOPBACK_TOKEN");

		await user.click(screen.getByRole("button", { name: "Try again" }));
		expect(
			await toCopy(
				`claude plugin install loopback --marketplace LoopBackTools/claude-plugin --config mcp_url=${location.origin}/mcp`,
			),
		).toBeInTheDocument();
		expect(asked).toBe(2);
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("copies a command whole, however it is wrapped on screen", async () => {
		const user = userEvent.setup();
		open(deployment({ agents: "oauth" }).options, "/w/acme/connect");
		const [first] = await screen.findAllByRole("button", { name: "Copy" });
		await user.click(first!);
		expect(await navigator.clipboard.readText()).toBe(
			`claude plugin install loopback --marketplace LoopBackTools/claude-plugin --config mcp_url=${location.origin}/mcp`,
		);
		expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
	});

	it("breaks a command only between its parts, never inside a flag", () => {
		expect(
			commandParts(
				'claude mcp add --scope user --transport http loopback https://loopback.test/mcp --header "Authorization: Bearer $LOOPBACK_TOKEN"',
			),
		).toEqual([
			"claude mcp add",
			"--scope user",
			"--transport http",
			"loopback",
			"https://loopback.test/mcp",
			'--header "Authorization: Bearer $LOOPBACK_TOKEN"',
		]);
		expect(
			commandParts("claude plugin install loopback --marketplace LoopBackTools/claude-plugin"),
		).toEqual(["claude plugin install loopback", "--marketplace LoopBackTools/claude-plugin"]);
	});

	it.each(["oauth", "token"] as const)(
		"names where Loopback is served, as its client does, though the page is served elsewhere, where agents sign in with %s",
		async (agents) => {
			const edge = "https://loopback.example.workers.dev";
			open(deployment({ agents, edge }).options, "/w/acme/connect");
			expect(
				await toCopy(
					agents === "oauth"
						? `claude plugin install loopback --marketplace LoopBackTools/claude-plugin --config mcp_url=${edge}/mcp`
						: `claude mcp add --scope user --transport http loopback ${edge}/mcp --header "Authorization: Bearer $LOOPBACK_TOKEN"`,
				),
			).toBeInTheDocument();
			expect(await toCopy(`${edge}/mcp`)).toBeInTheDocument();
			expect(
				screen.getByText(`Connect yourself to Loopback as ${edge}/llms.txt says.`),
			).toBeInTheDocument();
			expect(document.body.textContent).not.toContain(location.origin);
		},
	);

	it.each(["oauth", "token"] as const)(
		"says to hand the agent llms.txt, where agents sign in with %s",
		async (agents) => {
			open(deployment({ agents }).options, "/w/acme/connect");
			expect(
				await screen.findByText(
					`Connect yourself to Loopback as ${location.origin}/llms.txt says.`,
				),
			).toBeInTheDocument();
		},
	);
});
