import { ApiError, UNSHARED } from "@loopbacktools/client";
import type {
	Actor,
	AskRef,
	Audience,
	Group,
	InboxState,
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
import { audienceOf, shareLabel } from "../src/share.tsx";
import { Host, stamped } from "./host.tsx";

const ME: Actor = { id: "person-zane", name: "Zane Brooks" };
const PRIYA: Actor = { id: "person-priya", name: "Priya Shah" };

/** Everyone the workspace lists: twelve people, Zane among them. */
const PEOPLE: ReadonlyArray<Actor> = [
	ME,
	PRIYA,
	...Array.from({ length: 10 }, (_, n) => ({ id: `person-${n}`, name: `Person ${n}` })),
];

/** The workspace's groups, by name, as `/groups` lists them: two of them are called Design. */
const GROUPS: ReadonlyArray<Group> = [
	{ id: "g-backend", name: "Backend", members: PEOPLE.slice(0, 6).map((person) => person.id) },
	{ id: "g-design", name: "Design", members: PEOPLE.slice(0, 4).map((person) => person.id) },
	{ id: "g-design-2", name: "Design", members: PEOPLE.slice(6, 8).map((person) => person.id) },
	{ id: "g-release", name: "Release", members: PEOPLE.slice(2, 5).map((person) => person.id) },
];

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
 * or 422 for a group the workspace doesn't have (`listed` now), changing nothing.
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

/** What each choice of who in `menu` says, in order. */
const who = (menu: HTMLElement, role: "menuitemcheckbox" | "checkbox" = "menuitemcheckbox") =>
	within(menu)
		.getAllByRole(role)
		.map((item) => item.textContent);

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
		await user.click(within(menu).getByRole("menuitemradio", { name: "Answer" }));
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
		expect(within(menu).getByRole("menuitemradio", { name: "Answer" })).toBeChecked();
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

	it("See and ask back sends canDecide false", async () => {
		const user = userEvent.setup();
		const ask = postgres({ workspace: false, groups: ["g-design"], canDecide: true });
		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		const menu = await openMenu(user, "Shared with Design");
		expect(within(menu).getByRole("menuitemradio", { name: "Answer" })).toBeChecked();
		await user.click(within(menu).getByRole("menuitemradio", { name: "See and ask back" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.body).toEqual({ workspace: false, groups: ["g-design"], canDecide: false });
		await waitFor(() =>
			expect(within(menu).getByRole("menuitemradio", { name: "See and ask back" })).toBeChecked(),
		);
	});

	it("a hook's ask offers Can see alone", async () => {
		const user = userEvent.setup();
		const ask = deploy();
		answers.set("PUT /asks/q1/audience", sharing(ask));
		showAsk(ask);
		const menu = await openMenu(user);
		expect(within(menu).queryByRole("menuitemradio", { name: "Answer" })).toBeNull();
		expect(within(menu).queryByRole("menuitemradio", { name: "See and ask back" })).toBeNull();
		expect(within(menu).getByRole("menuitemradio", { name: "Can see" })).toBeChecked();
		expect(within(menu).getByText("Only you answer what your Claude Code asks.")).toBeVisible();
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Design 4" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.body).toEqual({ workspace: false, groups: ["g-design"], canDecide: false });
		// However it was chosen, a hook's ask is never shared for others to answer.
		expect(
			audienceOf({ everyone: true, groups: ["g-design"], canDecide: true }, GROUPS, true),
		).toEqual({ workspace: true, groups: ["g-design"], canDecide: false });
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
		await user.click(within(menu).getByRole("menuitemradio", { name: "Answer" }));
		await waitFor(() => expect(prompted).toHaveBeenCalledOnce());
		expect(sent).toHaveLength(1);
		// The menu makes way for the host's prompt.
		await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
		// Nothing changed: no error, the same label, and the choice as it was.
		expect(screen.queryByRole("alert")).toBeNull();
		const again = await openMenu(user, "Shared with Design");
		expect(within(again).getByRole("menuitemradio", { name: "See and ask back" })).toBeChecked();
		expect(within(again).getByRole("menuitemradio", { name: "Answer" })).not.toBeChecked();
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
			"It was not shared: An ask is shared with 100 groups at most.",
		);
		expect(screen.getAllByRole("alert")).toHaveLength(1);
		expect(screen.getByRole("button", { name: "Shared with Design" })).toBeVisible();
		await waitFor(() =>
			expect(within(menu).getByRole("menuitemcheckbox", { name: "Release 3" })).not.toBeChecked(),
		);
	});

	it("the button names who it's shared with", async () => {
		expect(shareLabel(UNSHARED, GROUPS)).toBe("Share");
		expect(shareLabel({ workspace: true, groups: [], canDecide: false }, GROUPS)).toBe("Everyone");
		expect(shareLabel({ workspace: true, groups: ["g-design"], canDecide: true }, GROUPS)).toBe(
			"Everyone",
		);
		expect(shareLabel(DESIGN_SEES, GROUPS)).toBe("Design");

		expect(
			shareLabel(
				{ workspace: false, groups: ["g-design", "g-backend", "g-release"], canDecide: true },
				GROUPS,
			),
		).toBe("Design +2");

		// A group the workspace no longer has names no one.
		expect(shareLabel({ workspace: false, groups: ["g-gone"], canDecide: false }, GROUPS)).toBe(
			"Share",
		);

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
		).toEqual(["Answer", "See and ask back"]);

		await user.click(within(sheet).getByRole("radio", { name: "Answer" }));
		await user.click(within(sheet).getByRole("checkbox", { name: "Design 4" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.body).toEqual({ workspace: false, groups: ["g-design"], canDecide: true });
		await user.type(within(sheet).getByRole("textbox", { name: "Find a group" }), "rel");
		expect(who(sheet, "checkbox")).toEqual(["Everyone in this workspace 12", "Release 3"]);
	});

	it("a deployment that lists no people offers Everyone only", async () => {
		const user = userEvent.setup();
		answers.set("GET /people", () => Response.json({ people: [] }));
		showAsk(postgres());
		const menu = await openMenu(user);
		expect(who(menu)).toEqual(["Everyone in this workspace"]);
		expect(within(menu).queryByRole("textbox", { name: "Find a group" })).toBeNull();
		expect(within(menu).getByRole("menuitemradio", { name: "Answer" })).toBeVisible();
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
});
