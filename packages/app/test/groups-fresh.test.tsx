import { RegistryContext, RegistryProvider } from "@effect/atom-react";
import { make, problem } from "@loopbacktools/client";
import type { Actor, Group } from "@loopbacktools/client";
import { groupsAtom } from "@loopbacktools/inbox";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AtomRegistry } from "effect/reactivity";
import { use } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLoopbackApp, groupsPages } from "../src/index.ts";

afterEach(cleanup);

const PEOPLE: ReadonlyArray<Actor> = [
	{ id: "p1", name: "Priya Shah" },
	{ id: "p2", name: "Tom Okafor" },
	{ id: "p3", name: "Lena Fischer" },
];

const DESIGN: Group = { id: "design", name: "Design", members: ["p1", "p2"] };
const BACKEND: Group = { id: "backend", name: "Backend", members: ["p1"] };

/**
 * A space behind Loopback's HTTP API that holds its groups as the server does: each change that
 * goes through changes what `GET /groups` lists next. `held` is what it holds, for a test to change
 * as someone else would.
 */
const space = (
	initial: ReadonlyArray<Group>,
	held = new Map(initial.map((group) => [group.id, group])),
) => {
	const answer = async (request: Request): Promise<Response> => {
		const path = new URL(request.url).pathname.replace("/api/v1", "");

		if (path === "/whoami") {
			return Response.json({ space: "w1", actor: PEOPLE[0], role: "owner", credential: "person" });
		}

		if (path === "/people") {
			return Response.json({ people: PEOPLE });
		}

		if (path === "/groups" && request.method === "GET") {
			return Response.json({ groups: [...held.values()] });
		}

		if (path === "/groups" && request.method === "POST") {
			const { name }: { readonly name: string } = await request.json();
			const made: Group = { id: "made", name, members: [] };
			held.set(made.id, made);

			return Response.json(made, { status: 201 });
		}

		const [, id = "", members] = /^\/groups\/([^/]+)(\/members)?$/.exec(path) ?? [];
		const group = held.get(id);

		if (group !== undefined && members !== undefined && request.method === "PUT") {
			const body: { readonly members: ReadonlyArray<string> } = await request.json();
			const changed: Group = { ...group, members: [...body.members] };
			held.set(id, changed);

			return Response.json(changed);
		}

		if (group !== undefined && request.method === "PUT") {
			const { name }: { readonly name: string } = await request.json();
			const renamed: Group = { ...group, name };
			held.set(id, renamed);

			return Response.json(renamed);
		}

		if (group !== undefined && request.method === "DELETE") {
			held.delete(id);

			return new Response(null, { status: 204 });
		}

		return Response.json(problem("not_found", "No such route."), { status: 404 });
	};

	const fetch = vi.fn<typeof globalThis.fetch>((input, init) => answer(new Request(input, init)));

	return make({ baseUrl: window.location.origin, fetch });
};

/** The registry the app at hand reads from, as `open` renders it. */
let registry: AtomRegistry.AtomRegistry | undefined;

function Registry() {
	registry = use(RegistryContext);

	return null;
}

/** The app at `path`, with the Groups pages mounted as a deployment mounts them. */
const open = (client: ReturnType<typeof space>, path: string) => {
	const App = createLoopbackApp({
		session: {
			useSignedIn: () => ({ name: "Priya" }),
			SignIn: () => null,
			reauthenticate: () => {},
		},
		workspaces: { useList: () => [{ id: "w1", name: "Bison Labs" }], useClient: () => client },
		extensions: { pages: groupsPages("/w/:space/groups") },
	});

	window.history.replaceState(null, "", path);

	render(
		<RegistryProvider>
			<App />
			<Registry />
		</RegistryProvider>,
	);
};

const isElement = (node: Node): node is Element => node.nodeType === node.ELEMENT_NODE;

/**
 * Counts each time "This group isn't here." is put on the page as an alert while it is watched, from
 * the nodes added, so one drawn and taken away again before anyone looks is counted all the same.
 */
const watchNotHere = () => {
	let drawn = 0;

	const observer = new MutationObserver((records) => {
		for (const record of records) {
			for (const node of record.addedNodes) {
				if (!isElement(node)) {
					continue;
				}

				drawn += [node, ...node.querySelectorAll("[role=alert]")].filter(
					(each) =>
						each.getAttribute("role") === "alert" &&
						each.textContent?.includes("This group isn't here.") === true,
				).length;
			}
		}
	});

	observer.observe(document.body, { childList: true, subtree: true });

	return {
		drawn: () => {
			observer.disconnect();

			return drawn;
		},
	};
};

/** What each row of the Groups list says, in order. */
const listed = () =>
	within(screen.getByRole("list", { name: "Groups" }))
		.getAllByRole("listitem")
		.map((row) => row.textContent);

describe("the Groups pages after a change", () => {
	it("New group lands on the group it made", async () => {
		const user = userEvent.setup();
		open(space([DESIGN]), "/w/w1/groups");

		await user.click(await screen.findByRole("button", { name: "New group" }));
		await user.keyboard("Release{Enter}");

		await waitFor(() => expect(window.location.pathname).toBe("/w/w1/groups/made"));
		expect(await screen.findByRole("searchbox", { name: "Find someone in Release" })).toBeVisible();
		expect(screen.queryByText("This group isn't here.")).toBeNull();
	});

	it("Remove group goes back to a list without it", async () => {
		const user = userEvent.setup();
		open(space([DESIGN, BACKEND]), "/w/w1/groups/design");

		await user.click(await screen.findByRole("button", { name: "Remove group" }));
		await user.click(screen.getByRole("button", { name: "Remove Design" }));

		await waitFor(() => expect(window.location.pathname).toBe("/w/w1/groups"));
		await screen.findByRole("list", { name: "Groups" });
		expect(screen.getByText("1 group")).toBeVisible();
		expect(listed()).toEqual(["Backend1 person · Priya Shah"]);
	});

	it("Remove group never says the group isn't here, from the press to the list", async () => {
		const user = userEvent.setup();
		open(space([DESIGN, BACKEND]), "/w/w1/groups/design");

		await user.click(await screen.findByRole("button", { name: "Remove group" }));
		const notHere = watchNotHere();
		await user.click(screen.getByRole("button", { name: "Remove Design" }));

		await waitFor(() => expect(window.location.pathname).toBe("/w/w1/groups"));
		await screen.findByRole("list", { name: "Groups" });
		expect(notHere.drawn()).toBe(0);
	});

	it("a group someone else removes says it isn't here, even with Remove group pressed once", async () => {
		const user = userEvent.setup();
		const held = new Map([DESIGN, BACKEND].map((group) => [group.id, group]));
		const client = space([], held);
		open(client, "/w/w1/groups/design");

		// Remove group pressed once is not a remove: nothing has gone to the server.
		await user.click(await screen.findByRole("button", { name: "Remove group" }));
		const notHere = watchNotHere();
		held.delete("design");
		registry?.refresh(groupsAtom(client));

		expect(await screen.findByRole("alert")).toHaveTextContent("This group isn't here.");
		expect(notHere.drawn()).toBe(1);
		expect(window.location.pathname).toBe("/w/w1/groups/design");
	});

	it("Rename shows the new name, on the group and back on the list", async () => {
		const user = userEvent.setup();
		open(space([DESIGN]), "/w/w1/groups/design");

		await user.click(await screen.findByRole("button", { name: "Rename" }));
		await user.clear(screen.getByRole("textbox", { name: "Group name" }));
		await user.keyboard("Brand{Enter}");

		expect(await screen.findByRole("searchbox", { name: "Find someone in Brand" })).toBeVisible();
		await user.click(screen.getByRole("link", { name: "Groups" }));
		await waitFor(() => expect(window.location.pathname).toBe("/w/w1/groups"));
		await screen.findByRole("list", { name: "Groups" });
		expect(listed()).toEqual(["Brand2 people · Priya Shah and Tom Okafor"]);
	});

	it("Add people shows who is in the group back on the list", async () => {
		const user = userEvent.setup();
		open(space([DESIGN]), "/w/w1/groups/design");

		await user.click(await screen.findByRole("button", { name: "Add people" }));

		const lena = within(screen.getByRole("group", { name: "Add people" }))
			.getByText("Lena Fischer")
			.closest("li");

		await user.click(within(lena ?? document.body).getByRole("button", { name: "Add" }));

		await waitFor(() =>
			expect(
				within(screen.getByRole("list", { name: "People" })).getByText("Lena Fischer"),
			).toBeVisible(),
		);
		await user.click(screen.getByRole("link", { name: "Groups" }));
		await waitFor(() => expect(window.location.pathname).toBe("/w/w1/groups"));
		await screen.findByRole("list", { name: "Groups" });
		expect(listed()).toEqual(["Design3 people · Priya Shah, Tom Okafor and Lena Fischer"]);
	});
});
