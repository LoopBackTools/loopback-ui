import { RegistryProvider } from "@effect/atom-react";
import { make, problem } from "@loopbacktools/client";
import type { Actor, Group } from "@loopbacktools/client";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { useParams } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLoopbackApp, GroupDetail, GroupsList, groupsPages, Page } from "../src/index.ts";
import type { Extensions } from "../src/index.ts";

afterEach(cleanup);

const PEOPLE: ReadonlyArray<Actor> = [
	{ id: "p1", name: "Priya Shah" },
	{ id: "p2", name: "Tom Okafor" },
];

const DESIGN: Group = { id: "design", name: "Design", members: ["p1", "p2"] };

/** A space that holds its groups as the server does, each change changing what it lists next. */
const space = () => {
	const held = new Map([[DESIGN.id, DESIGN]]);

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

		if (path === "/groups/design" && request.method === "DELETE") {
			held.delete("design");

			return new Response(null, { status: 204 });
		}

		return Response.json(problem("not_found", "No such route."), { status: 404 });
	};

	const fetch = vi.fn<typeof globalThis.fetch>((input, init) => answer(new Request(input, init)));

	return make({ baseUrl: window.location.origin, fetch });
};

/** A workspace's settings, as hosted draws them: its own heading, then the tab's content. */
function Settings({ children }: { readonly children: ReactNode }) {
	return (
		<Page
			back={{ to: "/w/w1", label: "Back to the inbox" }}
			title="Bison Labs"
			description="Each person's asks are their own until they share them."
		>
			{children}
		</Page>
	);
}

/** The settings' Groups tab, holding the list, as hosted mounts it. */
function ListTab() {
	const { space: workspace = "" } = useParams();

	return (
		<Settings>
			<GroupsList workspace={workspace} base={`/w/${workspace}/settings/groups`} />
		</Settings>
	);
}

/** One group under the settings' Groups tab, as hosted mounts it. */
function GroupTab() {
	const { space: workspace = "", group = "" } = useParams();

	return (
		<Settings>
			<GroupDetail workspace={workspace} base={`/w/${workspace}/settings/groups`} group={group} />
		</Settings>
	);
}

/** The app at `path`, with the Groups pages mounted as `extensions` says. */
const open = (path: string, extensions: Extensions) => {
	const client = space();

	const App = createLoopbackApp({
		session: {
			useSignedIn: () => ({ name: "Priya" }),
			SignIn: () => null,
			reauthenticate: () => {},
		},
		workspaces: { useList: () => [{ id: "w1", name: "Bison Labs" }], useClient: () => client },
		extensions,
	});

	window.history.replaceState(null, "", path);

	render(
		<RegistryProvider>
			<App />
		</RegistryProvider>,
	);
};

/** As hosted mounts the groups: inside its own settings page, under `/w/:space/settings/groups`. */
const SETTINGS: Extensions = {
	pages: [
		{ path: "/w/:space/settings/groups", Page: ListTab, signedIn: true, inApp: true },
		{ path: "/w/:space/settings/groups/:group", Page: GroupTab, signedIn: true, inApp: true },
	],
};

/** Every page heading, h1, on screen. */
const titles = () =>
	screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent);

describe("the groups inside a deployment's own page", () => {
	it("draws the list with no page or heading of its own, its rows under base", async () => {
		open("/w/w1/settings/groups", SETTINGS);

		expect(await screen.findByRole("link", { name: /Design/ })).toHaveAttribute(
			"href",
			"/w/w1/settings/groups/design",
		);
		expect(titles()).toEqual(["Bison Labs"]);
		expect(screen.getByText("1 group")).toBeVisible();
	});

	it("draws a group with its own step back to base, its name a section's heading", async () => {
		open("/w/w1/settings/groups/design", SETTINGS);

		expect(await screen.findByRole("heading", { level: 2, name: "Design" })).toBeVisible();
		expect(titles()).toEqual(["Bison Labs"]);
		expect(
			screen.getAllByRole("link", { name: "Groups" }).map((link) => link.getAttribute("href")),
		).toEqual(["/w/w1/settings/groups"]);
	});

	it("makes a group and removes one under base, and nowhere else", async () => {
		const user = userEvent.setup();
		open("/w/w1/settings/groups", SETTINGS);

		await user.click(await screen.findByRole("button", { name: "New group" }));
		await user.keyboard("Release{Enter}");
		await waitFor(() => expect(window.location.pathname).toBe("/w/w1/settings/groups/made"));
		expect(await screen.findByRole("heading", { level: 2, name: "Release" })).toBeVisible();
		cleanup();

		open("/w/w1/settings/groups/design", SETTINGS);
		await user.click(await screen.findByRole("button", { name: "Remove group" }));
		await user.click(screen.getByRole("button", { name: "Remove Design" }));
		await waitFor(() => expect(window.location.pathname).toBe("/w/w1/settings/groups"));
	});
});

describe("the app's own group page", () => {
	it("draws the group's one step back, and no second", async () => {
		open("/w/w1/groups/design", { pages: groupsPages("/w/:space/groups") });

		expect(await screen.findByRole("heading", { level: 2, name: "Design" })).toBeVisible();
		expect(
			screen.getAllByRole("link", { name: "Groups" }).map((link) => link.getAttribute("href")),
		).toEqual(["/w/w1/groups"]);
	});
});
