import { ApiError, UNSHARED } from "@loopbacktools/client";
import type {
	Actor,
	AskRef,
	Audience,
	Group,
	InboxState,
	Person,
	QuestionAsk,
} from "@loopbacktools/client";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect, Option, SubscriptionRef } from "effect";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SignInAgain } from "../src/context.tsx";
import { isJsonObject } from "../src/guards.ts";
import type { Json } from "../src/json.ts";
import { Inbox } from "../src/index.ts";
import { audienceOf, sharedLine, shareLabel } from "../src/share.tsx";
import { Host, stamped } from "./host.tsx";

const ME: Actor = { id: "person-zane", name: "Zane Brooks" };
const PRIYA: Person = { id: "priya", name: "Priya Shah", email: "priya@bisonlabs.dev" };
const MARCUS: Person = { id: "marcus", name: "Marcus Lee", email: "marcus@bisonlabs.dev" };

/** Everyone the workspace lists: twelve people, Zane among them, Priya and Marcus with an email. */
const PEOPLE: ReadonlyArray<Person> = [
	ME,
	PRIYA,
	MARCUS,
	...Array.from({ length: 9 }, (_, n) => ({ id: `person-${n}`, name: `Person ${n}` })),
];

/** Everyone the People tab lists, as each row reads, by name: everyone but Zane. */
const OTHERS = [
	"Marcus Lee marcus@bisonlabs.dev",
	...Array.from({ length: 9 }, (_, n) => `Person ${n}`),
	"Priya Shah priya@bisonlabs.dev",
] as const;

/** The workspace's groups, by name, as `/groups` lists them: two of them are called Design. */
const GROUPS: ReadonlyArray<Group> = [
	{ id: "g-backend", name: "Backend", members: PEOPLE.slice(0, 6).map((person) => person.id) },
	{ id: "g-design", name: "Design", members: PEOPLE.slice(0, 4).map((person) => person.id) },
	{ id: "g-design-2", name: "Design", members: PEOPLE.slice(6, 8).map((person) => person.id) },
	{ id: "g-release", name: "Release", members: PEOPLE.slice(2, 5).map((person) => person.id) },
];

/** The workspace's groups but the second Design: three, as the boards draw them. */
const THREE = GROUPS.filter((group) => group.id !== "g-design-2");

/** Every choice of who, as the menu and the sheet name them, in order. */
const WHO = [
	"Everyone in this workspace 12",
	"Backend 6",
	"Design 4",
	"Design 2",
	"Release 3",
] as const;

const at = "2026-11-23T10:00:00.000Z";

/** Zane's agent asking him which Postgres host to use: an ask of his own, shared as `audience` says. */
const postgres = (
	audience: Audience = UNSHARED,
	extra: Partial<QuestionAsk> = {},
): QuestionAsk => ({
	id: "q1",
	kind: "question",
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	client: "claude-code 2.0.31",
	owner: ME.id,
	...stamped(ME.id, audience),
	createdAt: at,
	updatedAt: at,
	thread: [],
	prompt: {
		questions: [
			{
				question: "Which Postgres host should billing-api use in production?",
				options: [{ label: "Neon" }, { label: "Supabase" }],
			},
		],
	},
	...extra,
});

/** Zane's Claude Code asking whether it may deploy: a hook's ask, which only he may answer. */
const deploy = (audience: Audience = UNSHARED): QuestionAsk => ({
	...postgres(audience),
	...stamped(ME.id, audience, ME.id, true),
	prompt: {
		questions: [
			{
				question: 'Run "wrangler deploy --env production"?',
				options: [{ label: "Allow" }, { label: "Deny" }],
			},
		],
	},
	permission: {
		tool: "Bash",
		input: JSON.stringify({ command: "wrangler deploy --env production" }),
		cwd: "/repo",
	},
});

/** The same ask, answered and closed. */
const closed = (audience: Audience = UNSHARED): QuestionAsk => ({
	...postgres(audience),
	status: "closed",
	waiting: false,
	closedAt: at,
	thread: [
		{
			author: "human",
			reply: { outcome: "answered", version: 1, answers: [{ question: "1", selected: ["Neon"] }] },
			at,
		},
	],
});

/** Shared with the Design group, its people able to see it and ask back. */
const DESIGN_SEES: Audience = { workspace: false, groups: ["g-design"], canDecide: false };

/** What the person sent that changes something, with its body: every request but a read. */
let sent: Array<{ url: string; method: string; body: unknown }> = [];

/** How Loopback answers each request but `whoami`, by its method and path, given its body. */
let answers = new Map<string, (body: Json | undefined) => Response | Promise<Response>>();

const notFound = () =>
	Response.json({ code: "not_found", message: "No such thing." }, { status: 404 });

/** What the client sends with a request, as far as a test reads it: its body is JSON text, or none. */
interface Sent {
	readonly method?: string;
	readonly body?: string;
}

beforeEach(() => {
	sent = [];
	answers = new Map([
		["GET /groups", () => Response.json({ groups: GROUPS })],
		["GET /people", () => Response.json({ people: PEOPLE })],
	]);

	vi.stubGlobal("fetch", async (url: string, init?: Sent) => {
		const method = init?.method ?? "GET";
		const path = new URL(url).pathname.replace(/^\/api\/v1/, "");

		if (path === "/whoami") {
			return Response.json({ space: "acme", actor: ME, credential: "person" });
		}

		const body: Json | undefined = init?.body === undefined ? undefined : JSON.parse(init.body);

		if (method !== "GET") {
			sent.push({ url, method, body });
		}

		return await (answers.get(`${method} ${path}`) ?? notFound)(body);
	});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	localStorage.clear();
});

/**
 * Loopback's answer to sharing `ask`, as the server gives it: the ask with the audience asked for,
 * or 422 for a group the workspace doesn't have (`listed` now), or a person `/people` doesn't list,
 * changing nothing.
 */
const sharing =
	(ask: QuestionAsk, listed: () => ReadonlyArray<Group> = () => GROUPS) =>
	(body: Json | undefined) => {
		const groups = isJsonObject(body) && Array.isArray(body["groups"]) ? body["groups"] : [];
		const unknown = groups.filter((id) => !listed().some((group) => group.id === id));

		if (unknown.length > 0) {
			return Response.json(
				{
					code: "audience.unknown_group",
					message: `This workspace has no group ${unknown.join(", ")}.`,
				},
				{ status: 422 },
			);
		}

		const people = isJsonObject(body) && Array.isArray(body["people"]) ? body["people"] : [];
		const strangers = people.filter((id) => !PEOPLE.some((person) => person.id === id));

		if (strangers.length > 0) {
			return Response.json(
				{
					code: "audience.unknown_person",
					message: `This workspace has no one called ${strangers.join(", ")}.`,
				},
				{ status: 422 },
			);
		}

		return Response.json({ ...ask, audience: body });
	};

const feed = (state: InboxState) => Effect.runSync(SubscriptionRef.make<InboxState>(state));

const live = (open: Array<QuestionAsk>, recent: Array<QuestionAsk> = []): InboxState => ({
	status: "live",
	open,
	recent,
	heard: new Map(),
	paused: new Map(),
});

/** The inbox, with the ask the person opens kept as a host keeps it. */
function Navigated({ initial }: { readonly initial: AskRef }) {
	const [selected, setSelected] = useState<AskRef | null>(initial);

	return (
		<Inbox selected={selected} onSelect={setSelected} hrefFor={(ask) => `/w/acme/asks/${ask.id}`} />
	);
}

/** The inbox opened on `ask`, which is open or closed as it says. */
const showAsk = (ask: QuestionAsk, signInAgain?: SignInAgain) =>
	render(
		<Host
			inbox={SubscriptionRef.changes(feed(ask.status === "closed" ? live([], [ask]) : live([ask])))}
			{...(signInAgain === undefined ? {} : { signInAgain })}
		>
			<div style={{ height: 600 }}>
				<Navigated initial={{ id: ask.id, owner: ask.owner }} />
			</div>
		</Host>,
	);

/** A screen too narrow for the list and an ask side by side, as a phone's is. */
const phone = () =>
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));

/** Opens the Share menu from the button named `name`, once the workspace's groups have loaded. */
const openMenu = async (user: ReturnType<typeof userEvent.setup>, name = "Share") => {
	await user.click(await screen.findByRole("button", { name }));
	const menu = await screen.findByRole("menu");

	await waitFor(() =>
		expect(
			within(menu).getByRole("menuitemcheckbox", { name: /^Everyone in this workspace/ }),
		).not.toHaveAttribute("aria-disabled", "true"),
	);

	return menu;
};

/** What a choice says to someone who can't see it: its words, without what is drawn for the eye. */
const said = (item: HTMLElement): string => {
	const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
	let words = "";

	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		if (node.parentElement?.closest("[aria-hidden='true']") === null) {
			words += node.textContent ?? "";
		}
	}

	return words;
};

/** What each choice of who in `menu` says, in order. */
const who = (menu: HTMLElement, role: "menuitemcheckbox" | "checkbox" = "menuitemcheckbox") =>
	within(menu).getAllByRole(role).map(said);

describe("the Share control", () => {
	it("the owner of an open ask sees Share; a sharee and a closed ask don't", async () => {
		showAsk(postgres());
		expect(await screen.findByRole("button", { name: "Share" })).toBeVisible();
		cleanup();

		// Priya's ask, shared with the workspace: Zane may see it and ask back, but never share it.
		const theirs: QuestionAsk = {
			...postgres(),
			owner: PRIYA.id,
			...stamped(PRIYA.id, { workspace: true, groups: [], canDecide: false }, ME.id),
			raisedBy: PRIYA,
		};

		showAsk(theirs);
		expect(await screen.findByRole("heading", { level: 1 })).toBeVisible();
		expect(await screen.findByRole("button", { name: "Snooze" })).toBeVisible();
		expect(screen.queryByRole("button", { name: /^Share/ })).toBeNull();
		cleanup();

		showAsk(closed());
		expect(await screen.findByRole("button", { name: "Archive" })).toBeVisible();
		expect(screen.queryByRole("button", { name: /^Share/ })).toBeNull();
	});

	it("ticking a group and Answer shares it", async () => {
		const user = userEvent.setup();
		const ask = postgres();
		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		const menu = await openMenu(user);
		expect(within(menu).getByText("Share with")).toBeVisible();
		expect(who(menu)).toEqual(WHO);
		expect(within(menu).getByText("They can")).toBeVisible();
		// Nobody to answer yet: choosing Answer sends nothing until someone is ticked.
		await user.click(within(menu).getByRole("menuitemradio", { name: "Can answer" }));
		expect(sent).toEqual([]);
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Design 4" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]).toMatchObject({
			url: expect.stringMatching(/\/asks\/q1\/audience\?owner=person-zane$/),
			method: "PUT",
			body: { workspace: false, groups: ["g-design"], canDecide: true },
		});
		expect(await screen.findByRole("button", { name: "Shared with Design" })).toHaveTextContent(
			"Design",
		);
		expect(within(menu).getByRole("menuitemcheckbox", { name: "Design 4" })).toBeChecked();
		expect(within(menu).getByRole("menuitemradio", { name: "Can answer" })).toBeChecked();
	});

	it("Everyone shares with the workspace", async () => {
		const user = userEvent.setup();
		const ask = postgres();
		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		const menu = await openMenu(user);
		await user.click(
			within(menu).getByRole("menuitemcheckbox", { name: "Everyone in this workspace 12" }),
		);
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.body).toEqual({ workspace: true, groups: [], canDecide: false });
		expect(await screen.findByRole("button", { name: "Shared with Everyone" })).toBeVisible();
	});

	it("Can comment sends canDecide false", async () => {
		const user = userEvent.setup();
		const ask = postgres({ workspace: false, groups: ["g-design"], canDecide: true });
		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		const menu = await openMenu(user, "Shared with Design");
		expect(within(menu).getByRole("menuitemradio", { name: "Can answer" })).toBeChecked();
		await user.click(within(menu).getByRole("menuitemradio", { name: "Can comment" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.body).toEqual({ workspace: false, groups: ["g-design"], canDecide: false });
		await waitFor(() =>
			expect(within(menu).getByRole("menuitemradio", { name: "Can comment" })).toBeChecked(),
		);
	});

	it("a hook's ask offers Can view alone", async () => {
		const user = userEvent.setup();
		const ask = deploy();
		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		const menu = await openMenu(user);
		expect(within(menu).queryByRole("menuitemradio", { name: "Can answer" })).toBeNull();
		expect(within(menu).queryByRole("menuitemradio", { name: "Can comment" })).toBeNull();
		expect(within(menu).getByRole("menuitemradio", { name: "Can view" })).toBeChecked();
		expect(within(menu).getByText("Only you answer what your Claude Code asks.")).toBeVisible();
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Design 4" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.body).toEqual({ workspace: false, groups: ["g-design"], canDecide: false });
		// However it was chosen, a hook's ask is never shared for others to answer.
		expect(
			audienceOf(
				{ everyone: true, groups: ["g-design"], people: new Set([PRIYA.id]), canDecide: true },
				GROUPS,
				PEOPLE,
				true,
			),
		).toEqual({ workspace: true, groups: ["g-design"], people: [PRIYA.id], canDecide: false });
	});

	it("a removed group is dropped before sending", async () => {
		const user = userEvent.setup();
		// Shared with Design and with a group since removed, which `/groups` no longer lists.
		const ask = postgres({ workspace: false, groups: ["g-design", "g-gone"], canDecide: false });
		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		const menu = await openMenu(user, "Shared with Design");
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Backend 6" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.body).toEqual({
			workspace: false,
			groups: ["g-design", "g-backend"],
			canDecide: false,
		});
		expect(await screen.findByRole("button", { name: "Shared with Design +1" })).toBeVisible();
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("a group removed while the menu is open is dropped before sending", async () => {
		const user = userEvent.setup();
		let listed = GROUPS;
		answers.set("GET /groups", () => Response.json({ groups: listed }));
		const ask = postgres(DESIGN_SEES);
		answers.set(
			"PUT /asks/q1/audience",
			sharing(ask, () => listed),
		);
		showAsk(ask);
		const menu = await openMenu(user, "Shared with Design");
		// Someone else removes Design now, while the menu is open.
		listed = GROUPS.filter((group) => group.id !== "g-design");
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Backend 6" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.body).toEqual({ workspace: false, groups: ["g-backend"], canDecide: false });
		expect(await screen.findByRole("button", { name: "Shared with Backend" })).toBeVisible();
		expect(screen.queryByRole("alert")).toBeNull();
		// The menu shows the groups as they are now.
		await waitFor(() =>
			expect(who(menu)).toEqual([
				"Everyone in this workspace 12",
				"Backend 6",
				"Design 2",
				"Release 3",
			]),
		);
	});

	it("two groups with one name are two choices", async () => {
		const user = userEvent.setup();
		const ask = postgres();
		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		const menu = await openMenu(user);
		const designs = within(menu).getAllByRole("menuitemcheckbox", { name: /^Design/ });
		expect(designs).toHaveLength(2);
		await user.click(designs[1]!);
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.body).toEqual({ workspace: false, groups: ["g-design-2"], canDecide: false });
		await waitFor(() => expect(designs[1]).toBeChecked());
		expect(designs[0]).not.toBeChecked();
	});

	it("Find a group filters the list", async () => {
		const user = userEvent.setup();
		showAsk(postgres());
		const menu = await openMenu(user);
		await user.type(within(menu).getByRole("textbox", { name: "Find a group" }), "rel");
		// Everyone stays: it isn't a group.
		expect(who(menu)).toEqual(["Everyone in this workspace 12", "Release 3"]);
	});

	it("a stale sign-in asks to sign in again and changes nothing", async () => {
		const user = userEvent.setup();
		const prompted = vi.fn();

		// As the app's sign-in-again runs a change: a stale sign-in prompts, and gives back none.
		const signInAgain: SignInAgain = (change) =>
			change.pipe(
				Effect.map(Option.some),
				Effect.catchIf(
					(cause) =>
						cause instanceof ApiError &&
						cause.status === 403 &&
						cause.code === "auth.reauthenticate",
					() =>
						Effect.sync(() => {
							prompted();

							return Option.none();
						}),
				),
			);

		answers.set("PUT /asks/q1/audience", () =>
			Response.json(
				{
					code: "auth.reauthenticate",
					message: "Sign in again to change who may decide this thread: it needs a recent sign-in.",
				},
				{ status: 403 },
			),
		);

		showAsk(postgres(DESIGN_SEES), signInAgain);
		const menu = await openMenu(user, "Shared with Design");
		await user.click(within(menu).getByRole("menuitemradio", { name: "Can answer" }));
		await waitFor(() => expect(prompted).toHaveBeenCalledOnce());
		expect(sent).toHaveLength(1);
		// The menu makes way for the host's prompt.
		await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
		// Nothing changed: no error, the same label, and the choice as it was.
		expect(screen.queryByRole("alert")).toBeNull();
		const again = await openMenu(user, "Shared with Design");
		expect(within(again).getByRole("menuitemradio", { name: "Can comment" })).toBeChecked();
		expect(within(again).getByRole("menuitemradio", { name: "Can answer" })).not.toBeChecked();
	});

	it("says why a change didn't go, in one line", async () => {
		const user = userEvent.setup();

		answers.set("PUT /asks/q1/audience", () =>
			Response.json(
				{ code: "audience.too_many_groups", message: "An ask is shared with 100 groups at most." },
				{ status: 422 },
			),
		);

		showAsk(postgres(DESIGN_SEES));
		const menu = await openMenu(user, "Shared with Design");
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Release 3" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"It was not shared. An ask is shared with 100 groups at most.",
		);
		expect(screen.getAllByRole("alert")).toHaveLength(1);
		expect(screen.getByRole("button", { name: "Shared with Design" })).toBeVisible();
		await waitFor(() =>
			expect(within(menu).getByRole("menuitemcheckbox", { name: "Release 3" })).not.toBeChecked(),
		);
	});

	it("the button names who it's shared with", async () => {
		expect(shareLabel(UNSHARED, GROUPS, PEOPLE)).toBe("Share");
		expect(shareLabel({ workspace: true, groups: [], canDecide: false }, GROUPS, PEOPLE)).toBe(
			"Everyone",
		);
		expect(
			shareLabel({ workspace: true, groups: ["g-design"], canDecide: true }, GROUPS, PEOPLE),
		).toBe("Everyone");
		expect(shareLabel(DESIGN_SEES, GROUPS, PEOPLE)).toBe("Design");

		expect(
			shareLabel(
				{ workspace: false, groups: ["g-design", "g-backend", "g-release"], canDecide: true },
				GROUPS,
				PEOPLE,
			),
		).toBe("Design +2");

		// A group the workspace no longer has names no one.
		expect(
			shareLabel({ workspace: false, groups: ["g-gone"], canDecide: false }, GROUPS, PEOPLE),
		).toBe("Share");

		showAsk(postgres(DESIGN_SEES));
		expect(await screen.findByRole("button", { name: "Shared with Design" })).toHaveTextContent(
			/^Design$/,
		);
	});

	it("on a phone it's a sheet with the same choices", async () => {
		phone();
		const user = userEvent.setup();
		const ask = postgres();
		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		// In the bar at the top, after Snooze.
		expect(await screen.findByRole("button", { name: "Snooze" })).toBeVisible();
		await user.click(await screen.findByRole("button", { name: "Share" }));
		const sheet = await screen.findByRole("dialog", { name: "Share with" });
		await waitFor(() =>
			expect(
				within(sheet).getByRole("checkbox", { name: /^Everyone in this workspace/ }),
			).toBeEnabled(),
		);
		expect(who(sheet, "checkbox")).toEqual(WHO);
		expect(within(sheet).getByRole("textbox", { name: "Find a group" })).toBeVisible();
		expect(within(sheet).getByText("They can")).toBeVisible();

		expect(
			within(sheet)
				.getAllByRole("radio")
				.map((choice) => choice.textContent),
		).toEqual(["Can answer", "Can comment"]);

		await user.click(within(sheet).getByRole("radio", { name: "Can answer" }));
		await user.click(within(sheet).getByRole("checkbox", { name: "Design 4" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.body).toEqual({ workspace: false, groups: ["g-design"], canDecide: true });
		await user.type(within(sheet).getByRole("textbox", { name: "Find a group" }), "rel");
		expect(who(sheet, "checkbox")).toEqual(["Everyone in this workspace 12", "Release 3"]);
	});

	it("on a phone, a choice keeps the focus while it is on its way, and after it was refused", async () => {
		phone();
		const user = userEvent.setup();
		const { promise: gate, resolve: release } = Promise.withResolvers<void>();

		answers.set("PUT /asks/q1/audience", async () => {
			await gate;

			return Response.json({ code: "server.error", message: "Not now." }, { status: 500 });
		});

		showAsk(postgres());
		await user.click(await screen.findByRole("button", { name: "Share" }));
		const sheet = await screen.findByRole("dialog", { name: "Share with" });
		const design = within(sheet).getByRole("checkbox", { name: "Design 4" });
		await waitFor(() => expect(design).toBeEnabled());
		await user.click(design);
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(design).toHaveFocus();
		expect(design).toHaveAttribute("aria-busy", "true");
		// A press meanwhile is passed over, on it and on any other choice.
		await user.keyboard("{Enter}");
		await user.click(within(sheet).getByRole("radio", { name: "Can answer" }));
		expect(sent).toHaveLength(1);
		design.focus();
		release();
		await waitFor(() => expect(design).not.toHaveAttribute("aria-busy"));
		expect(design).toHaveFocus();
		expect(design).not.toBeChecked();
	});

	it("a deployment that lists no people offers Everyone only", async () => {
		const user = userEvent.setup();
		answers.set("GET /people", () => Response.json({ people: [] }));
		showAsk(postgres());
		const menu = await openMenu(user);
		expect(who(menu)).toEqual(["Everyone in this workspace"]);
		expect(within(menu).queryByRole("textbox", { name: "Find a group" })).toBeNull();
		expect(within(menu).getByRole("menuitemradio", { name: "Can answer" })).toBeVisible();
	});

	it("a closed shared ask names who it's shared with as plain text, and an unshared one nothing", async () => {
		showAsk(closed(DESIGN_SEES));
		const named = await screen.findByText("Design");
		expect(named).toBeVisible();
		expect(named.closest("button")).toBeNull();
		expect(screen.getByText("Shared with")).toHaveClass("sr-only");
		expect(screen.queryByRole("button", { name: /^Share/ })).toBeNull();
		cleanup();

		showAsk(closed());
		expect(await screen.findByRole("button", { name: "Archive" })).toBeVisible();
		await waitFor(() => expect(screen.queryByText("Shared with")).toBeNull());
		expect(screen.queryByText("Share")).toBeNull();
	});

	it("(a) with groups and people, the menu has Groups and People tabs, the ticked first", async () => {
		const user = userEvent.setup();
		answers.set("GET /groups", () => Response.json({ groups: THREE }));
		showAsk(
			postgres({ workspace: false, groups: ["g-design"], people: [PRIYA.id], canDecide: false }),
		);
		const menu = await openMenu(user, "Shared with Design +1");
		const groups = within(menu).getByRole("menuitemradio", { name: "Groups 3" });
		const people = within(menu).getByRole("menuitemradio", { name: "People 11" });
		// A group is ticked, so it opens on Groups.
		expect(groups).toBeChecked();
		expect(people).not.toBeChecked();
		expect(within(menu).getByRole("textbox", { name: "Find a group" })).toBeVisible();
		await user.click(people);
		await waitFor(() => expect(people).toBeChecked());
		expect(groups).not.toBeChecked();
		expect(within(menu).getByRole("textbox", { name: "Find someone" })).toBeVisible();
		expect(within(menu).queryByRole("textbox", { name: "Find a group" })).toBeNull();

		// Priya is ticked, so she comes first; then everyone else by name.
		expect(who(menu)).toEqual([
			"Everyone in this workspace 12",
			"Priya Shah priya@bisonlabs.dev",
			...OTHERS.filter((row) => !row.startsWith("Priya")),
		]);

		const priya = within(menu).getByRole("menuitemcheckbox", { name: /^Priya Shah/ });
		expect(priya).toBeChecked();
		expect(within(priya).getByText("priya@bisonlabs.dev")).toBeVisible();
		expect(within(priya).getByText("PS")).toBeVisible();
	});

	it("(b) ticking someone shares with them too, the people sorted", async () => {
		const user = userEvent.setup();
		const ask = postgres({ workspace: false, groups: [], people: [PRIYA.id], canDecide: true });
		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		const menu = await openMenu(user, "Shared with Priya Shah");
		// Someone is ticked and no group is, so it opens on People.
		expect(within(menu).getByRole("menuitemradio", { name: "People 11" })).toBeChecked();
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: /^Marcus Lee/ }));
		await waitFor(() => expect(sent).toHaveLength(1));

		expect(sent[0]?.body).toEqual({
			workspace: false,
			groups: [],
			people: ["marcus", "priya"],
			canDecide: true,
		});

		expect(await screen.findByRole("button", { name: "Shared with Marcus Lee +1" })).toBeVisible();
		// Ticked as it opened stays where it was: nothing moves under the pointer.
		expect(who(menu).slice(0, 3)).toEqual([
			"Everyone in this workspace 12",
			"Priya Shah priya@bisonlabs.dev",
			"Marcus Lee marcus@bisonlabs.dev",
		]);
	});

	it("(c) names people as it names groups, on the button and in the shared-with line", async () => {
		const both: Audience = {
			workspace: false,
			groups: ["g-design"],
			people: [PRIYA.id],
			canDecide: true,
		};

		expect(shareLabel(both, GROUPS, PEOPLE)).toBe("Design +1");
		expect(shareLabel({ ...both, groups: [] }, GROUPS, PEOPLE)).toBe("Priya Shah");
		expect(sharedLine(both, GROUPS, PEOPLE, false)).toBe(
			"Shared with Design and Priya Shah · they can answer",
		);

		expect(
			sharedLine(
				{ ...both, people: [MARCUS.id, PRIYA.id], canDecide: false },
				GROUPS,
				PEOPLE,
				false,
			),
		).toBe("Shared with Design, Marcus Lee and Priya Shah · they can comment");

		expect(sharedLine({ ...both, canDecide: false }, GROUPS, PEOPLE, true)).toBe(
			"Shared with Design and Priya Shah · they can view",
		);

		expect(sharedLine(UNSHARED, GROUPS, PEOPLE, false)).toBeNull();
		// Someone the deployment gives no name is named by their id.
		const nameless: ReadonlyArray<Person> = [...PEOPLE, { id: "token-ci" }];
		expect(shareLabel({ ...both, groups: [], people: ["token-ci"] }, GROUPS, nameless)).toBe(
			"token-ci",
		);

		showAsk(postgres(both));
		const button = await screen.findByRole("button", { name: "Shared with Design +1" });
		// Its name says "Shared with" once; its description goes on with everyone and what they can do.
		expect(button).toHaveAccessibleDescription("Design and Priya Shah · they can answer");
		expect(button).toHaveAttribute("title", "Shared with Design and Priya Shah · they can answer");
		cleanup();

		// A closed ask shared with Priya alone names her where Share sat, with nothing only a pointer finds.
		showAsk(closed({ ...both, groups: [] }));
		const named = await screen.findByText("Priya Shah");
		expect(named).toBeVisible();
		expect(named.closest("[title]")).toBeNull();
		cleanup();

		// On a phone, where nothing hovers, the bar's button is described, with no tooltip.
		phone();
		showAsk(postgres(both));
		const bar = await screen.findByRole("button", { name: "Shared with Design +1" });
		expect(bar).toHaveAccessibleDescription("Design and Priya Shah · they can answer");
		expect(bar).not.toHaveAttribute("title");
	});

	it("(d) someone gone from /people isn't offered, and is left out of the next send", async () => {
		const user = userEvent.setup();

		// Shared with Design and with someone since gone, whom `/people` no longer lists.
		const ask = postgres({
			workspace: false,
			groups: ["g-design"],
			people: ["person-gone"],
			canDecide: false,
		});

		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		const menu = await openMenu(user, "Shared with Design");
		await user.click(within(menu).getByRole("menuitemradio", { name: "People 11" }));
		expect(who(menu)).toEqual(["Everyone in this workspace 12", ...OTHERS]);
		await user.click(within(menu).getByRole("menuitemradio", { name: "Groups 4" }));
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Backend 6" }));
		await waitFor(() => expect(sent).toHaveLength(1));

		expect(sent[0]?.body).toEqual({
			workspace: false,
			groups: ["g-design", "g-backend"],
			canDecide: false,
		});

		// Never `people: []`: with no one chosen, the key is left out.
		expect(sent[0]?.body).not.toHaveProperty("people");
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("(e) never lists the owner", async () => {
		const user = userEvent.setup();
		showAsk(postgres());
		const menu = await openMenu(user);
		await user.click(within(menu).getByRole("menuitemradio", { name: "People 11" }));
		expect(who(menu)).toEqual(["Everyone in this workspace 12", ...OTHERS]);
		expect(within(menu).queryByRole("menuitemcheckbox", { name: /Zane/ })).toBeNull();
		await user.type(within(menu).getByRole("textbox", { name: "Find someone" }), "zane");
		expect(who(menu)).toEqual(["Everyone in this workspace 12"]);
	});

	it("(f) with no groups, the people show under Find someone, without tabs", async () => {
		const user = userEvent.setup();
		answers.set("GET /groups", () => Response.json({ groups: [] }));
		showAsk(postgres());
		const menu = await openMenu(user);
		expect(within(menu).queryByRole("menuitemradio", { name: /^(Groups|People)/ })).toBeNull();
		expect(within(menu).queryByRole("textbox", { name: "Find a group" })).toBeNull();
		const find = within(menu).getByRole("textbox", { name: "Find someone" });
		expect(who(menu)).toEqual(["Everyone in this workspace 12", ...OTHERS]);
		await user.type(find, "pri");
		expect(who(menu)).toEqual(["Everyone in this workspace 12", "Priya Shah priya@bisonlabs.dev"]);
	});

	it("(g) a deployment that lists no one has no People tab", async () => {
		const user = userEvent.setup();
		showAsk(postgres());
		// The same groups, with people listed: a People tab.
		const listed = await openMenu(user);
		expect(within(listed).getByRole("menuitemradio", { name: "People 11" })).toBeVisible();
		cleanup();

		answers.set("GET /people", () => Response.json({ people: [] }));
		showAsk(postgres());
		const menu = await openMenu(user);
		expect(within(menu).queryByRole("menuitemradio", { name: /^People/ })).toBeNull();
		expect(within(menu).queryByRole("textbox", { name: "Find someone" })).toBeNull();
	});

	it("(h) on a phone, the sheet has the same tabs and rows", async () => {
		phone();
		const user = userEvent.setup();
		answers.set("GET /groups", () => Response.json({ groups: THREE }));
		const ask = postgres({ workspace: false, groups: [], people: [PRIYA.id], canDecide: false });
		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		await user.click(await screen.findByRole("button", { name: "Shared with Priya Shah" }));
		const sheet = await screen.findByRole("dialog", { name: "Share with" });

		await waitFor(() =>
			expect(
				within(sheet).getByRole("checkbox", { name: /^Everyone in this workspace/ }),
			).toBeEnabled(),
		);

		const tabs = within(sheet).getByRole("tablist", { name: "Share with" });
		const groups = within(tabs).getByRole("tab", { name: "Groups 3" });
		const people = within(tabs).getByRole("tab", { name: "People 11" });
		expect(people).toHaveAttribute("aria-selected", "true");
		expect(groups).toHaveAttribute("aria-selected", "false");
		expect(within(sheet).getByRole("textbox", { name: "Find someone" })).toBeVisible();

		expect(who(sheet, "checkbox")).toEqual([
			"Everyone in this workspace 12",
			"Priya Shah priya@bisonlabs.dev",
			...OTHERS.filter((row) => !row.startsWith("Priya")),
		]);

		const priya = within(sheet).getByRole("checkbox", { name: /^Priya Shah/ });
		expect(within(priya).getByText("priya@bisonlabs.dev")).toBeVisible();
		await user.click(within(sheet).getByRole("checkbox", { name: /^Marcus Lee/ }));
		await waitFor(() => expect(sent).toHaveLength(1));

		expect(sent[0]?.body).toEqual({
			workspace: false,
			groups: [],
			people: ["marcus", "priya"],
			canDecide: false,
		});

		await user.click(groups);
		expect(groups).toHaveAttribute("aria-selected", "true");
		expect(within(sheet).getByRole("textbox", { name: "Find a group" })).toBeVisible();

		expect(who(sheet, "checkbox")).toEqual([
			"Everyone in this workspace 12",
			"Backend 6",
			"Design 4",
			"Release 3",
		]);
	});

	it("each tab keeps its own search", async () => {
		const user = userEvent.setup();
		showAsk(postgres());
		const menu = await openMenu(user);
		await user.type(within(menu).getByRole("textbox", { name: "Find a group" }), "rel");
		await user.click(within(menu).getByRole("menuitemradio", { name: "People 11" }));
		const find = within(menu).getByRole("textbox", { name: "Find someone" });
		expect(find).toHaveValue("");
		await user.type(find, "mar");
		expect(who(menu)).toEqual(["Everyone in this workspace 12", "Marcus Lee marcus@bisonlabs.dev"]);
		await user.click(within(menu).getByRole("menuitemradio", { name: "Groups 4" }));
		expect(within(menu).getByRole("textbox", { name: "Find a group" })).toHaveValue("rel");
		expect(who(menu)).toEqual(["Everyone in this workspace 12", "Release 3"]);
	});

	it("a change of what they can do keeps the people it's shared with", async () => {
		const user = userEvent.setup();
		const ask = postgres({ workspace: false, groups: [], people: [PRIYA.id], canDecide: false });
		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		const menu = await openMenu(user, "Shared with Priya Shah");
		// Shared with Priya alone, it is shared with someone: Answer goes at once.
		await user.click(within(menu).getByRole("menuitemradio", { name: "Can answer" }));
		await waitFor(() => expect(sent).toHaveLength(1));

		expect(sent[0]?.body).toEqual({
			workspace: false,
			groups: [],
			people: [PRIYA.id],
			canDecide: true,
		});
	});

	it("lists people 20 at a time", async () => {
		const user = userEvent.setup();

		const many: ReadonlyArray<Person> = [
			ME,
			...Array.from({ length: 29 }, (_, n) => ({
				id: `many-${n}`,
				name: `Someone ${String(n).padStart(2, "0")}`,
			})),
		];

		answers.set("GET /people", () => Response.json({ people: many }));
		answers.set("GET /groups", () => Response.json({ groups: [] }));
		showAsk(postgres());
		const menu = await openMenu(user);
		expect(who(menu)).toHaveLength(21);
		await user.click(within(menu).getByRole("menuitem", { name: "Show 9 more" }));
		expect(who(menu)).toHaveLength(30);
	});

	it("someone removed while the menu is open is dropped before sending, and not offered again", async () => {
		const user = userEvent.setup();
		let listed = PEOPLE;
		answers.set("GET /people", () => Response.json({ people: listed }));
		const ask = postgres({ workspace: false, groups: [], people: [PRIYA.id], canDecide: false });
		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		const menu = await openMenu(user, "Shared with Priya Shah");
		// Someone else removes Priya from the workspace now, while the menu is open.
		listed = PEOPLE.filter((person) => person.id !== PRIYA.id);
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: /^Marcus Lee/ }));
		await waitFor(() => expect(sent).toHaveLength(1));

		expect(sent[0]?.body).toEqual({
			workspace: false,
			groups: [],
			people: ["marcus"],
			canDecide: false,
		});

		expect(await screen.findByRole("button", { name: "Shared with Marcus Lee" })).toBeVisible();
		await user.keyboard("{Escape}");
		await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
		const again = await openMenu(user, "Shared with Marcus Lee");
		expect(within(again).queryByRole("menuitemcheckbox", { name: /^Priya Shah/ })).toBeNull();
		expect(within(again).getByRole("menuitemradio", { name: "People 10" })).toBeChecked();
	});

	it("(a) names someone who joined after the page read its people, once it reads them again", async () => {
		const withoutPriya = PEOPLE.filter((person) => person.id !== PRIYA.id);
		const { promise: gate, resolve: release } = Promise.withResolvers<void>();

		let reads = 0;

		answers.set("GET /people", async () => {
			reads += 1;

			// The first read has no Priya; the second, held until the test lets it go, has her.
			if (reads === 1) {
				return Response.json({ people: withoutPriya });
			}

			await gate;

			return Response.json({ people: PEOPLE });
		});

		showAsk(postgres({ workspace: false, groups: [], people: [PRIYA.id], canDecide: false }));

		// While the second read is in flight, it names the one person, never "Share".
		expect(await screen.findByRole("button", { name: "Shared with 1 person" })).toBeVisible();
		expect(reads).toBe(2);
		expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
		release();
		expect(await screen.findByRole("button", { name: "Shared with Priya Shah" })).toBeVisible();
		expect(reads).toBe(2);
	});

	it("(b) an id still missing after the second read triggers no more reads", async () => {
		let reads = 0;

		answers.set("GET /people", async () => {
			reads += 1;

			// A runaway re-read is stopped here, so it fails the count below instead of hanging.
			if (reads > 20) {
				await new Promise<never>(() => {
					// Never answers.
				});
			}

			return Response.json({ people: PEOPLE.filter((person) => person.id !== PRIYA.id) });
		});

		showAsk(postgres({ workspace: false, groups: [], people: [PRIYA.id], canDecide: false }));

		// Gone for good: it settles on "Share" after one more read.
		expect(await screen.findByRole("button", { name: "Share" })).toBeVisible();
		await new Promise((resolve) => {
			setTimeout(resolve, 300);
		});
		expect(reads).toBe(2);
		expect(screen.getByRole("button", { name: "Share" })).toBeVisible();
	});

	it("opens afresh each time: on its tab, with empty searches", async () => {
		const user = userEvent.setup();
		showAsk(postgres());
		const menu = await openMenu(user);
		await user.click(within(menu).getByRole("menuitemradio", { name: "People 11" }));
		await user.type(within(menu).getByRole("textbox", { name: "Find someone" }), "mar");
		await user.keyboard("{Escape}");
		await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
		const again = await openMenu(user);
		// Nothing is ticked, so it opens on Groups again.
		expect(within(again).getByRole("menuitemradio", { name: "Groups 4" })).toBeChecked();
		await user.click(within(again).getByRole("menuitemradio", { name: "People 11" }));
		expect(within(again).getByRole("textbox", { name: "Find someone" })).toHaveValue("");
	});

	it("offers nothing to choose until the groups come, then opens on its tab", async () => {
		const user = userEvent.setup();
		// `/people` answers at once; `/groups` only when the test lets it.
		const { promise: later, resolve: arrive } = Promise.withResolvers<void>();

		answers.set("GET /groups", async () => {
			await later;

			return Response.json({ groups: THREE });
		});

		showAsk(postgres({ workspace: false, groups: [], people: [PRIYA.id], canDecide: false }));
		await user.click(await screen.findByRole("button", { name: "Shared with Priya Shah" }));
		const menu = await screen.findByRole("menu");
		// Everyone's count needs only `/people`: once it shows, the people have come.
		await waitFor(() => expect(who(menu)).toEqual(["Everyone in this workspace 12"]));
		expect(within(menu).queryByRole("menuitemradio", { name: /^(Groups|People)/ })).toBeNull();
		expect(within(menu).queryByRole("textbox")).toBeNull();
		arrive();

		// Only people are ticked, so it opens on People, never on the people alone first.
		await waitFor(() =>
			expect(within(menu).getByRole("menuitemradio", { name: "People 11" })).toBeChecked(),
		);

		expect(within(menu).getByRole("menuitemradio", { name: "Groups 3" })).not.toBeChecked();
		expect(within(menu).getByRole("textbox", { name: "Find someone" })).toBeVisible();
	});

	it("names someone whose name is blank by their id", async () => {
		const user = userEvent.setup();
		const blank: Person = { id: "token-ci", name: "   " };
		answers.set("GET /people", () => Response.json({ people: [...PEOPLE, blank] }));
		answers.set("GET /groups", () => Response.json({ groups: [] }));

		expect(
			shareLabel({ workspace: false, groups: [], people: [blank.id], canDecide: false }, GROUPS, [
				blank,
			]),
		).toBe("token-ci");

		showAsk(postgres());
		const menu = await openMenu(user);
		const row = within(menu).getByRole("menuitemcheckbox", { name: "token-ci" });
		expect(within(row).getByText("TO")).toBeVisible();
	});

	it("holds the people ticked to a hundred: past it, no one else can be ticked", async () => {
		const user = userEvent.setup();
		const ask = aHundredTicked();
		showAsk(ask);
		const menu = await openMenu(user, "Shared with Someone 000 +99");
		const find = within(menu).getByRole("textbox", { name: "Find someone" });
		await user.type(find, "one more");
		const another = within(menu).getByRole("menuitemcheckbox", { name: "One More" });
		expect(another).toHaveAttribute("aria-disabled", "true");
		await user.click(another);
		expect(another).not.toBeChecked();
		expect(sent).toEqual([]);

		// Someone ticked can still be unticked, which leaves room for another.
		await user.clear(find);
		await user.type(find, "someone 042");
		const ticked = within(menu).getByRole("menuitemcheckbox", { name: "Someone 042" });
		expect(ticked).not.toHaveAttribute("aria-disabled", "true");
		await user.click(ticked);
		await waitFor(() => expect(sent).toHaveLength(1));

		expect(sent[0]?.body).toEqual({
			workspace: false,
			groups: [],
			people: HUNDRED.flatMap((person) => (person.id === "many-042" ? [] : [person.id])),
			canDecide: false,
		});

		await user.clear(find);
		await user.type(find, "one more");

		await waitFor(() =>
			expect(within(menu).getByRole("menuitemcheckbox", { name: "One More" })).not.toHaveAttribute(
				"aria-disabled",
				"true",
			),
		);
	});

	it("on a phone, holds the people ticked to a hundred too", async () => {
		phone();
		const user = userEvent.setup();
		showAsk(aHundredTicked());
		await user.click(await screen.findByRole("button", { name: "Shared with Someone 000 +99" }));
		const sheet = await screen.findByRole("dialog", { name: "Share with" });

		await waitFor(() =>
			expect(
				within(sheet).getByRole("checkbox", { name: /^Everyone in this workspace/ }),
			).toBeEnabled(),
		);

		await user.type(within(sheet).getByRole("textbox", { name: "Find someone" }), "one more");
		const another = within(sheet).getByRole("checkbox", { name: "One More" });
		expect(another).toBeDisabled();
		await user.click(another);
		expect(another).not.toBeChecked();
		expect(sent).toEqual([]);
	});
});

/** A hundred people, as many as a thread may be shared with, by name. */
const HUNDRED: ReadonlyArray<Person> = Array.from({ length: 100 }, (_, n) => ({
	id: `many-${String(n).padStart(3, "0")}`,
	name: `Someone ${String(n).padStart(3, "0")}`,
}));

/**
 * Zane's ask shared with a hundred people, in a workspace that lists one more and no groups, which
 * Loopback shares as asked.
 */
const aHundredTicked = () => {
	answers.set("GET /people", () =>
		Response.json({ people: [ME, ...HUNDRED, { id: "another", name: "One More" }] }),
	);
	answers.set("GET /groups", () => Response.json({ groups: [] }));

	const ask = postgres({
		workspace: false,
		groups: [],
		people: HUNDRED.map((person) => person.id),
		canDecide: false,
	});

	answers.set("PUT /asks/q1/audience", (body) => Response.json({ ...ask, audience: body }));

	return ask;
};
