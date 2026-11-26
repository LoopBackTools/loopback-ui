import { RegistryProvider } from "@effect/atom-react";
import { make } from "@loopbacktools/client";
import type { Actor, Group, ProblemCode, Role } from "@loopbacktools/client";
import { problem } from "@loopbacktools/client";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLoopbackApp, groupsMenuItem, groupsPages } from "../src/index.ts";

afterEach(cleanup);

const NAMES = [
	"Priya Shah",
	"Tom Okafor",
	"Lena Fischer",
	"Sam Rivera",
	"Dara O'Neill",
	"Mei Chen",
	"Arjun Nair",
	"Ollie Brandt",
	"Nadia Haddad",
	"Jo Kim",
	"Ada Lovelace",
];

const PEOPLE: ReadonlyArray<Actor> = NAMES.map((name, i) => ({ id: `p${i + 1}`, name }));

/** A space behind Loopback's HTTP API, with the people and groups it is given and the role of the one asking. */
const space = (options: {
	readonly role: Role;
	readonly groups: ReadonlyArray<Group>;
	readonly people?: ReadonlyArray<Actor>;
	readonly refuseNew?: {
		readonly status: number;
		readonly code: ProblemCode;
		readonly message: string;
	};
}) => {
	const created: Array<{ readonly name: string }> = [];

	const answer = async (request: Request): Promise<Response> => {
		const { pathname } = new URL(request.url);

		if (pathname === "/api/v1/whoami") {
			return Response.json({
				space: "w1",
				actor: { id: "p1", name: "Priya Shah" },
				role: options.role,
				credential: "person",
			});
		}

		if (pathname === "/api/v1/people") {
			return Response.json({ people: options.people ?? PEOPLE });
		}

		if (pathname === "/api/v1/groups" && request.method === "GET") {
			return Response.json({ groups: options.groups });
		}

		if (pathname === "/api/v1/groups" && request.method === "POST") {
			if (options.refuseNew !== undefined) {
				const { status, code, message } = options.refuseNew;

				return Response.json(problem(code, message), { status });
			}

			const body: { readonly name: string } = await request.json();
			created.push(body);

			return Response.json({ id: "made", name: body.name, members: [] }, { status: 201 });
		}

		return Response.json(problem("not_found", "No such route."), { status: 404 });
	};

	const fetch = vi.fn<typeof globalThis.fetch>((input, init) => answer(new Request(input, init)));

	return { created, fetch, client: make({ baseUrl: window.location.origin, fetch }) };
};

/** The app at the workspace's Groups page, with the page mounted as a deployment mounts it. */
const open = (held: ReturnType<typeof space>) => {
	const App = createLoopbackApp({
		session: {
			useSignedIn: () => ({ name: "Priya" }),
			SignIn: () => null,
			reauthenticate: () => {},
		},
		workspaces: { useList: () => [{ id: "w1", name: "Bison Labs" }], useClient: () => held.client },
		extensions: { pages: groupsPages("/w/:space/groups") },
	});

	window.history.replaceState(null, "", "/w/w1/groups");

	render(
		<RegistryProvider>
			<App />
		</RegistryProvider>,
	);
};

const group = (id: string, name: string, members: ReadonlyArray<string> = []): Group => ({
	id,
	name,
	members: [...members],
});

const BACKEND = group(
	"backend",
	"Backend",
	PEOPLE.map((p) => p.id),
);

const DESIGN = group("design", "Design", ["p3", "p4"]);

/** The rows of the list of groups. */
const rows = () => within(screen.getByRole("list", { name: "Groups" })).getAllByRole("listitem");

describe("the Groups list", () => {
	it("lists groups with counts and names", async () => {
		open(space({ role: "owner", groups: [BACKEND, DESIGN] }));

		expect(await screen.findByText("2 groups")).toBeInTheDocument();
		expect(screen.getByText("11 people · Priya Shah, Tom Okafor and 9 more")).toBeInTheDocument();
		expect(screen.getByText("2 people · Lena Fischer and Sam Rivera")).toBeInTheDocument();
		expect(screen.getByRole("heading", { level: 1, name: "Groups" })).toBeInTheDocument();
		// Each row opens its group, under the page's own path.
		expect(screen.getByRole("link", { name: /Backend/ })).toHaveAttribute(
			"href",
			"/w/w1/groups/backend",
		);
	});

	it("keeps each group's way in on its row's line, however narrow, cutting a long name short", async () => {
		open(space({ role: "owner", groups: [BACKEND, DESIGN] }));

		const backend = await screen.findByRole("link", { name: /Backend/ });
		const row = backend.closest("li");
		expect(row).toHaveClass("flex-nowrap");
		expect(row).not.toHaveClass("flex-wrap");
		expect(backend).toHaveAttribute("title", "Backend");
		expect(backend.parentElement).toHaveClass("truncate");
		expect(rows()).toHaveLength(2);
	});

	it("Find a group filters", async () => {
		const user = userEvent.setup();
		open(space({ role: "owner", groups: [BACKEND, DESIGN] }));

		await screen.findByText("2 groups");
		await user.type(screen.getByRole("searchbox", { name: "Find a group" }), "ESIG");

		expect(rows()).toHaveLength(1);
		expect(screen.getByText(/^Design/)).toBeInTheDocument();
		expect(screen.queryByText(/^Backend/)).toBeNull();
		expect(screen.getByText("1 group")).toBeInTheDocument();
	});

	it("twenty at a time, then Show more", async () => {
		const user = userEvent.setup();
		const many = Array.from({ length: 45 }, (_, i) => group(`g${i}`, `Group ${i}`, ["p1"]));
		open(space({ role: "owner", groups: many }));

		await screen.findByText("45 groups");
		expect(rows()).toHaveLength(20);
		expect(screen.getByText("20 of 45")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Show 25 more" }));
		expect(rows()).toHaveLength(40);
		expect(screen.getByText("40 of 45")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Show 5 more" }));
		expect(rows()).toHaveLength(45);
		expect(screen.queryByRole("button", { name: /Show \d+ more/ })).toBeNull();
	});

	it("goes back to the first twenty when the search changes", async () => {
		const user = userEvent.setup();
		const many = Array.from({ length: 45 }, (_, i) => group(`g${i}`, `Group ${i}`));
		open(space({ role: "owner", groups: many }));

		await screen.findByText("45 groups");
		await user.click(screen.getByRole("button", { name: "Show 25 more" }));
		await user.type(screen.getByRole("searchbox", { name: "Find a group" }), "group 3");

		// Group 3 and Group 30 to 39.
		expect(rows()).toHaveLength(11);
		expect(screen.queryByRole("button", { name: /Show \d+ more/ })).toBeNull();
	});

	it("two groups with one name both show", async () => {
		open(
			space({
				role: "owner",
				groups: [group("a", "Design", ["p1"]), group("b", "Design", ["p2"])],
			}),
		);

		await screen.findByText("2 groups");
		expect(rows()).toHaveLength(2);
		const [first, second] = screen.getAllByRole("link", { name: /Design/ });
		expect(first).toHaveAttribute("href", "/w/w1/groups/a");
		expect(second).toHaveAttribute("href", "/w/w1/groups/b");
	});

	it.each(["owner", "admin"] as const)("%s can make a group", async (role) => {
		open(space({ role, groups: [DESIGN] }));

		expect(await screen.findByRole("button", { name: "New group" })).toBeInTheDocument();
	});

	it("New group makes one and opens it", async () => {
		const user = userEvent.setup();
		const held = space({ role: "owner", groups: [DESIGN] });
		open(held);

		await user.click(await screen.findByRole("button", { name: "New group" }));
		// Nothing is made by opening it, and the name field is ready to type in.
		expect(held.created).toEqual([]);
		expect(screen.getByRole("textbox", { name: "Group name" })).toHaveFocus();

		await user.keyboard("  Release  ");
		await user.click(screen.getByRole("button", { name: "Make group" }));

		await waitFor(() => expect(window.location.pathname).toBe("/w/w1/groups/made"));
		expect(held.created).toEqual([{ name: "Release" }]);
	});

	it("a blank name makes nothing", async () => {
		const user = userEvent.setup();
		const held = space({ role: "owner", groups: [DESIGN] });
		open(held);

		await user.click(await screen.findByRole("button", { name: "New group" }));
		await user.keyboard("   {Enter}");
		await user.click(screen.getByRole("button", { name: "Make group" }));

		expect(held.created).toEqual([]);
		expect(window.location.pathname).toBe("/w/w1/groups");
		expect(screen.getByRole("textbox", { name: "Group name" })).toBeInTheDocument();
	});

	it("Escape makes nothing", async () => {
		const user = userEvent.setup();
		const held = space({ role: "owner", groups: [DESIGN] });
		open(held);

		await user.click(await screen.findByRole("button", { name: "New group" }));
		await user.keyboard("Release{Escape}");

		expect(screen.queryByRole("textbox", { name: "Group name" })).toBeNull();
		expect(screen.getByRole("button", { name: "New group" })).toBeInTheDocument();
		expect(held.created).toEqual([]);
		expect(window.location.pathname).toBe("/w/w1/groups");
	});

	it("leaving the field empty closes it and makes nothing", async () => {
		const user = userEvent.setup();
		const held = space({ role: "owner", groups: [DESIGN] });
		open(held);

		await user.click(await screen.findByRole("button", { name: "New group" }));
		await user.click(screen.getByRole("searchbox", { name: "Find a group" }));

		expect(screen.queryByRole("textbox", { name: "Group name" })).toBeNull();
		expect(held.created).toEqual([]);
	});

	it("says in one plain line when a limit stops a new group, and stays", async () => {
		const user = userEvent.setup();
		open(
			space({
				role: "owner",
				groups: [DESIGN],
				refuseNew: {
					status: 422,
					code: "groups.workspace_full",
					message: "This workspace has as many groups as it can hold.",
				},
			}),
		);

		await user.click(await screen.findByRole("button", { name: "New group" }));
		await user.keyboard("Release{Enter}");

		expect(await screen.findByRole("alert")).toHaveTextContent(
			"This workspace has as many groups as it can hold.",
		);
		expect(window.location.pathname).toBe("/w/w1/groups");
		// What was typed stays, to try again.
		expect(screen.getByRole("textbox", { name: "Group name" })).toHaveValue("Release");
	});

	it("a member sees the list but no New group", async () => {
		open(space({ role: "member", groups: [BACKEND] }));

		expect(await screen.findByText("1 group")).toBeInTheDocument();
		expect(screen.getByText("11 people · Priya Shah, Tom Okafor and 9 more")).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "New group" })).toBeNull();
	});

	it("a deployment that lists no people says so", async () => {
		open(space({ role: "owner", groups: [], people: [] }));

		expect(
			await screen.findByText(
				"This Loopback signs people in through your own identity provider, so it doesn't have a list of people to put in a group. Share threads with everyone instead.",
			),
		).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "New group" })).toBeNull();
		expect(screen.queryByRole("searchbox")).toBeNull();
	});

	it("says so where a page's description goes, with no empty body under it", async () => {
		open(space({ role: "owner", groups: [], people: [] }));

		const sentence = await screen.findByText(/signs people in through your own identity provider/);
		const heading = screen.getByRole("heading", { level: 1, name: "Groups" });

		// The board puts the sentence straight under the title, as a description, and draws nothing
		// below it: an empty body would add space of its own.
		expect(heading.nextElementSibling).toBe(sentence);
		expect(sentence.nextElementSibling).toBeNull();
	});
});

describe("the Groups menu item", () => {
	it("goes to the workspace's Groups", () => {
		expect(groupsMenuItem("w1")).toMatchObject({ label: "Groups", to: "/w/w1/groups" });
	});
});
