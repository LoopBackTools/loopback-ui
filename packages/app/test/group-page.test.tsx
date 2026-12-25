import { RegistryProvider } from "@effect/atom-react";
import { make, problem } from "@loopbacktools/client";
import type { Actor, Group, ProblemCode, Role } from "@loopbacktools/client";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { createLoopbackApp, groupsPages } from "../src/index.ts";
import { Page } from "../src/page.tsx";

afterEach(cleanup);

const NAMES = [
	"Priya Shah",
	"Tom Okafor",
	"Lena Fischer",
	"Sam Rivera",
	"Arjun Nair",
	"Arlo Park",
	"Marta Ruiz",
];

const PEOPLE: ReadonlyArray<Actor> = NAMES.map((name, i) => ({ id: `p${i + 1}`, name }));

interface Refusal {
	readonly status: number;
	readonly code: ProblemCode;
	readonly message: string;
}

/**
 * A space behind Loopback's HTTP API, holding one group, and what is sent to change it. A read it is
 * told to refuse (`refuseRead`) fails as a server down would.
 */
const space = (options: {
	readonly role: Role;
	readonly group: Group;
	readonly people?: ReadonlyArray<Actor>;
	readonly refuse?: Refusal;
	readonly refuseRead?: "/people" | "/groups";
}) => {
	let held: Group = options.group;

	const sent: Array<{ readonly method: string; readonly path: string; readonly body: unknown }> =
		[];

	const answer = async (request: Request): Promise<Response> => {
		const { pathname } = new URL(request.url);
		const path = pathname.replace("/api/v1", "");

		if (path === "/whoami") {
			return Response.json({
				space: "w1",
				actor: { id: "p1", name: "Priya Shah" },
				role: options.role,
				credential: "person",
			});
		}

		if (path === options.refuseRead && request.method === "GET") {
			return Response.json(problem("server.defect", "Loopback is down."), { status: 500 });
		}

		if (path === "/people") {
			return Response.json({ people: options.people ?? PEOPLE });
		}

		if (path === "/groups" && request.method === "GET") {
			return Response.json({ groups: [held] });
		}

		if (request.method !== "GET" && path.startsWith("/groups/")) {
			const text = await request.text();
			sent.push({ method: request.method, path, body: text === "" ? undefined : JSON.parse(text) });

			if (options.refuse !== undefined) {
				const { status, code, message } = options.refuse;

				return Response.json(problem(code, message), { status });
			}

			if (path === `/groups/${held.id}/members`) {
				held = { ...held, members: JSON.parse(text).members };

				return Response.json(held);
			}

			if (path === `/groups/${held.id}` && request.method === "PUT") {
				held = { ...held, name: JSON.parse(text).name };

				return Response.json(held);
			}

			if (path === `/groups/${held.id}` && request.method === "DELETE") {
				return new Response(null, { status: 204 });
			}
		}

		return Response.json(problem("not_found", "No such route."), { status: 404 });
	};

	const fetch = vi.fn<typeof globalThis.fetch>((input, init) => answer(new Request(input, init)));

	return { sent, client: make({ baseUrl: window.location.origin, fetch }) };
};

const reauthenticate = vi.fn();

const open = (held: ReturnType<typeof space>, path = "/w/w1/groups/design") => {
	const App = createLoopbackApp({
		session: {
			useSignedIn: () => ({ name: "Priya" }),
			SignIn: () => null,
			reauthenticate,
		},
		workspaces: { useList: () => [{ id: "w1", name: "Bison Labs" }], useClient: () => held.client },
		extensions: { pages: groupsPages("/w/:space/groups") },
	});

	window.history.replaceState(null, "", path);

	render(
		<RegistryProvider>
			<App />
		</RegistryProvider>,
	);
};

const DESIGN: Group = { id: "design", name: "Design", members: ["p3", "p4", "p6"] };

/** The rows of the group's people. */
const rows = () => within(screen.getByRole("list", { name: "People" })).getAllByRole("listitem");

/** The row of the list that holds `text`. */
const rowOf = (text: string, scope: HTMLElement = document.body): HTMLElement => {
	const row = within(scope).getByText(text).closest("li");

	if (row === null || row === undefined) {
		throw new Error(`No row holds ${text}.`);
	}

	return row;
};

const removeIn = (row: HTMLElement) => within(row).getByRole("button", { name: /^Remove/ });

describe("a group's page", () => {
	it("lists the group's people, searchable and paged", async () => {
		const user = userEvent.setup();
		const many = Array.from({ length: 45 }, (_, i) => ({ id: `m${i}`, name: `Member ${i}` }));

		const held = space({
			role: "owner",
			group: { id: "design", name: "Design", members: many.map((m) => m.id) },
			people: [...PEOPLE, ...many],
		});

		open(held);

		expect(await screen.findByRole("heading", { level: 2, name: "Design" })).toBeInTheDocument();
		expect(screen.getByText("· 45")).toBeInTheDocument();
		expect(rows()).toHaveLength(20);
		expect(screen.getByText("20 of 45")).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Groups" })).toHaveAttribute("href", "/w/w1/groups");

		await user.click(screen.getByRole("button", { name: "Show 25 more" }));
		expect(rows()).toHaveLength(40);

		await user.type(screen.getByRole("searchbox", { name: "Find someone in Design" }), "member 4");
		// Member 4 and 40 to 44, the first twenty again.
		expect(rows()).toHaveLength(6);
		expect(screen.queryByRole("button", { name: /Show \d+ more/ })).toBeNull();
	});

	it("Add people finds anyone in the workspace and adds them", async () => {
		const user = userEvent.setup();
		const held = space({ role: "owner", group: DESIGN });
		open(held);

		await user.click(await screen.findByRole("button", { name: "Add people" }));
		await user.type(screen.getByRole("searchbox", { name: "Find someone to add" }), "ar");

		const picker = screen.getByRole("group", { name: "Add people" });
		const arjun = rowOf("Arjun Nair", picker);
		const arlo = rowOf("Arlo Park", picker);
		expect(within(arjun).getByRole("button", { name: "Add" })).toBeInTheDocument();
		expect(within(arlo).getByText("In Design")).toBeInTheDocument();
		expect(within(arlo).queryByRole("button", { name: "Add" })).toBeNull();

		await user.click(within(arjun).getByRole("button", { name: "Add" }));

		await waitFor(() =>
			expect(held.sent).toEqual([
				{
					method: "PUT",
					path: "/groups/design/members",
					body: { members: ["p3", "p4", "p6", "p5"] },
				},
			]),
		);
		// Now in the group: the picker says so, and the page lists them.
		await waitFor(() => expect(within(picker).getAllByText("In Design")).toHaveLength(2));
		await waitFor(() => expect(rows()).toHaveLength(4));
	});

	it("Add people lists everyone with no search, and shows those already in the group as In Design", async () => {
		const user = userEvent.setup();
		const held = space({ role: "owner", group: DESIGN });
		open(held);

		await user.click(await screen.findByRole("button", { name: "Add people" }));

		const picker = screen.getByRole("group", { name: "Add people" });
		const inside = within(picker).getAllByText("In Design");
		expect(inside).toHaveLength(DESIGN.members.length);

		for (const member of DESIGN.members) {
			const name = PEOPLE.find((person) => person.id === member)?.name ?? "";
			expect(within(rowOf(name, picker)).queryByRole("button", { name: "Add" })).toBeNull();
		}

		// Everyone else is there to add.
		expect(within(picker).getAllByRole("button", { name: "Add" })).toHaveLength(
			PEOPLE.length - DESIGN.members.length,
		);
	});

	it("keeps each person's Remove on their row's line, however narrow, cutting a long name short", async () => {
		open(space({ role: "owner", group: DESIGN }));

		await screen.findByRole("heading", { level: 2, name: "Design" });
		const lena = rowOf("Lena Fischer");
		// jsdom lays nothing out: the row is one line that never wraps, and its name is cut short.
		expect(lena).toHaveClass("flex-nowrap");
		expect(lena).not.toHaveClass("flex-wrap");
		expect(within(lena).getByText("Lena Fischer")).toHaveClass("truncate");
		expect(within(lena).getByText("Lena Fischer")).toHaveAttribute("title", "Lena Fischer");
		expect(removeIn(lena)).toBeVisible();
	});

	it("names each person whole in the Add people picker, where a long name is cut short", async () => {
		const user = userEvent.setup();
		open(space({ role: "owner", group: DESIGN }));

		await user.click(await screen.findByRole("button", { name: "Add people" }));
		const picker = screen.getByRole("group", { name: "Add people" });
		const tom = within(picker).getByText("Tom Okafor");
		expect(tom).toHaveClass("truncate");
		expect(tom).toHaveAttribute("title", "Tom Okafor");
	});

	it("Remove takes someone out", async () => {
		const user = userEvent.setup();
		const held = space({ role: "owner", group: DESIGN });
		open(held);

		await screen.findByRole("heading", { level: 2, name: "Design" });
		const lena = rowOf("Lena Fischer");
		await user.click(removeIn(lena));

		await waitFor(() =>
			expect(held.sent).toEqual([
				{ method: "PUT", path: "/groups/design/members", body: { members: ["p4", "p6"] } },
			]),
		);
		await waitFor(() => expect(screen.queryByText("Lena Fischer")).toBeNull());
		expect(rows()).toHaveLength(2);
	});

	it("someone who left the workspace shows as left, and can be removed", async () => {
		const user = userEvent.setup();

		const held = space({
			role: "owner",
			group: { id: "design", name: "Design", members: ["p3", "gone"] },
		});

		open(held);

		await screen.findByRole("heading", { level: 2, name: "Design" });
		const left = rowOf("Left the workspace");
		expect(left).not.toBeNull();

		// The picker never offers them: it lists the workspace's people, and they are not in it.
		await user.click(screen.getByRole("button", { name: "Add people" }));
		const picker = screen.getByRole("group", { name: "Add people" });
		expect(within(picker).queryByText("Left the workspace")).toBeNull();
		expect(within(picker).queryByText("gone")).toBeNull();
		await user.click(screen.getByRole("button", { name: "Add people" }));

		await user.click(removeIn(left));
		await waitFor(() =>
			expect(held.sent).toEqual([
				{ method: "PUT", path: "/groups/design/members", body: { members: ["p3"] } },
			]),
		);
	});

	it("a listed person with no name is named by their id, never as having left", async () => {
		open(
			space({
				role: "owner",
				group: { id: "design", name: "Design", members: ["p1", "p8"] },
				people: [...PEOPLE, { id: "p8" }],
			}),
		);

		await screen.findByRole("heading", { level: 2, name: "Design" });
		expect(screen.queryByText("Left the workspace")).toBeNull();
		expect(within(rowOf("p8")).getByRole("button", { name: "Remove" })).toBeInTheDocument();
		expect(rows().map((row) => row.textContent)).toEqual(["PSPriya ShahRemove", "p8Remove"]);
	});

	it("a /people that fails says so in one line, and offers no change to who is in it", async () => {
		open(
			space({
				role: "owner",
				group: { id: "design", name: "Design", members: ["p3", "p4"] },
				refuseRead: "/people",
			}),
		);

		const line = await screen.findByRole("alert");
		expect(line).toHaveTextContent(/^The people didn't load\. Loopback is down\.$/);
		expect(screen.getAllByRole("alert")).toHaveLength(1);
		expect(screen.queryByText("Left the workspace")).toBeNull();
		expect(screen.queryByRole("button", { name: "Add people" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
		expect(rows().map((row) => row.textContent)).toEqual(["p3", "p4"]);
	});

	it("a /groups that fails says so in one line, and nothing else", async () => {
		open(space({ role: "owner", group: DESIGN, refuseRead: "/groups" }));

		expect(await screen.findByRole("alert")).toHaveTextContent(
			/^The groups didn't load\. Loopback is down\.$/,
		);
		expect(screen.getAllByRole("alert")).toHaveLength(1);
		expect(screen.queryByRole("list", { name: "People" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Add people" })).toBeNull();
		expect(screen.queryByText("Remove this group")).toBeNull();
		expect(screen.queryByText("This group isn't here.")).toBeNull();
	});

	it("Rename renames", async () => {
		const user = userEvent.setup();
		const held = space({ role: "owner", group: DESIGN });
		open(held);

		await user.click(await screen.findByRole("button", { name: "Rename" }));
		expect(screen.getByRole("textbox", { name: "Group name" })).toHaveValue("Design");
		await user.clear(screen.getByRole("textbox", { name: "Group name" }));
		await user.keyboard("  Brand  {Enter}");

		await waitFor(() =>
			expect(held.sent).toEqual([
				{ method: "PUT", path: "/groups/design", body: { name: "Brand" } },
			]),
		);
		expect(await screen.findByRole("heading", { level: 2, name: "Brand" })).toBeInTheDocument();
	});

	it("Escape or a blank name renames nothing", async () => {
		const user = userEvent.setup();
		const held = space({ role: "owner", group: DESIGN });
		open(held);

		await user.click(await screen.findByRole("button", { name: "Rename" }));
		await user.keyboard("{Escape}");
		expect(screen.queryByRole("textbox", { name: "Group name" })).toBeNull();

		await user.click(screen.getByRole("button", { name: "Rename" }));
		await user.clear(screen.getByRole("textbox", { name: "Group name" }));
		await user.keyboard("   {Enter}");

		expect(held.sent).toEqual([]);
		expect(screen.getByRole("heading", { level: 2, name: "Design" })).toBeInTheDocument();
	});

	it("one press of Remove group removes nothing", async () => {
		const user = userEvent.setup();
		const held = space({ role: "owner", group: DESIGN });
		open(held);

		await user.click(await screen.findByRole("button", { name: "Remove group" }));

		expect(held.sent).toEqual([]);
		expect(screen.getByRole("button", { name: "Remove Design" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
		expect(screen.queryByRole("button", { name: "Remove group" })).toBeNull();
		// What the section says stays as it was.
		expect(screen.getByText("Remove this group")).toBeInTheDocument();
	});

	it("Remove group asks once, removes it, and goes back to Groups", async () => {
		const user = userEvent.setup();
		const held = space({ role: "owner", group: DESIGN });
		const confirm = vi.spyOn(window, "confirm");
		open(held);

		expect(await screen.findByText("Remove this group")).toBeInTheDocument();
		expect(
			screen.getByText(
				"Threads shared with Design stop reaching its people. Nobody leaves the workspace.",
			),
		).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Remove group" }));
		await user.click(screen.getByRole("button", { name: "Remove Design" }));

		await waitFor(() =>
			expect(held.sent).toEqual([{ method: "DELETE", path: "/groups/design", body: undefined }]),
		);
		await waitFor(() => expect(window.location.pathname).toBe("/w/w1/groups"));
		expect(confirm).not.toHaveBeenCalled();
	});

	it("Cancel removes nothing", async () => {
		const user = userEvent.setup();
		const held = space({ role: "owner", group: DESIGN });
		open(held);

		await user.click(await screen.findByRole("button", { name: "Remove group" }));
		await user.click(screen.getByRole("button", { name: "Cancel" }));

		expect(screen.getByRole("button", { name: "Remove group" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Remove Design" })).toBeNull();

		await user.click(screen.getByRole("button", { name: "Remove group" }));
		await user.keyboard("{Escape}");

		expect(screen.getByRole("button", { name: "Remove group" })).toBeInTheDocument();
		expect(held.sent).toEqual([]);
		expect(window.location.pathname).toBe("/w/w1/groups/design");
	});

	it("a member sees the people but can't change them", async () => {
		open(space({ role: "member", group: DESIGN }));

		expect(await screen.findByRole("heading", { level: 2, name: "Design" })).toBeInTheDocument();
		expect(rows()).toHaveLength(3);
		expect(screen.getByRole("searchbox", { name: "Find someone in Design" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
		expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Add people" })).toBeNull();
		expect(screen.queryByText("Remove this group")).toBeNull();
	});

	it("a stale sign-in on a change asks to sign in again", async () => {
		const user = userEvent.setup();

		const held = space({
			role: "owner",
			group: DESIGN,
			refuse: { status: 403, code: "auth.reauthenticate", message: "Sign in again." },
		});

		open(held);

		await screen.findByRole("heading", { level: 2, name: "Design" });
		const lena = rowOf("Lena Fischer");
		await user.click(removeIn(lena));

		expect(await screen.findByText("Sign in again to do this")).toBeInTheDocument();
		expect(screen.queryByRole("alert")).toBeNull();
		// Nothing is shown as done: Lena is still listed, behind the prompt.
		expect(screen.getByText("Lena Fischer", { exact: false })).toBeInTheDocument();
	});

	it("a limit refusal shows one plain line", async () => {
		const user = userEvent.setup();

		const held = space({
			role: "owner",
			group: DESIGN,
			refuse: {
				status: 422,
				code: "groups.too_many",
				message: "Someone is in as many groups as they can be.",
			},
		});

		open(held);

		await user.click(await screen.findByRole("button", { name: "Add people" }));
		await user.type(screen.getByRole("searchbox", { name: "Find someone to add" }), "arjun");
		await user.click(screen.getByRole("button", { name: "Add" }));

		const lines = await screen.findAllByRole("alert");
		expect(lines).toHaveLength(1);
		expect(lines[0]).toHaveTextContent("Someone is in as many groups as they can be.");
	});

	it("a deployment that lists no people shows members by id, without Add people", async () => {
		open(
			space({
				role: "owner",
				group: { id: "design", name: "Design", members: ["u-1"] },
				people: [],
			}),
		);

		expect(await screen.findByRole("heading", { level: 2, name: "Design" })).toBeInTheDocument();
		expect(screen.getByText("u-1")).toBeInTheDocument();
		expect(screen.queryByText("Left the workspace")).toBeNull();
		expect(screen.queryByRole("button", { name: "Add people" })).toBeNull();
	});
});

describe("the step back above a group's name", () => {
	it("comes before the group's name", async () => {
		open(space({ role: "owner", group: DESIGN }));

		const heading = await screen.findByRole("heading", { level: 2, name: "Design" });
		const crumb = screen.getByRole("link", { name: "Groups" });

		expect(crumb.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it("leaves a Page's heading first, straight under the way back, as before", () => {
		render(
			<MemoryRouter>
				<Page back={{ to: "/", label: "Back" }} title="Settings">
					<p>Body</p>
				</Page>
			</MemoryRouter>,
		);

		const heading = screen.getByRole("heading", { level: 1, name: "Settings" });

		// Straight under the way back, with nothing drawn between.
		expect(heading.previousElementSibling).toBe(screen.getByRole("link", { name: "Back" }));
	});
});
