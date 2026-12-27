import type { Group, Person } from "@loopbacktools/client";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect } from "effect";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotShared, ShareMenu, WhoHasAccess } from "../src/index.ts";
import type { Chosen, Reach } from "../src/index.ts";
import { Host } from "./host.tsx";

/*
 * The Share menu as a host uses it for something of its own: what a thread's Share does with it is
 * `share.test.tsx`'s to say.
 */

const ALEX: Person = { id: "alex", name: "Alex Reed", email: "alex@kestrel.example" };
const PRIYA: Person = { id: "priya", name: "Priya Shah", email: "priya@kestrel.example" };
const SAM: Person = { id: "sam", name: "Sam Okafor", email: "sam@kestrel.example" };
const DESIGN: Group = { id: "g-design", name: "Design", members: ["priya", "sam"] };

const CAN = [
	{ value: "edit", label: "Can edit", does: "edit" },
	{ value: "read", label: "Can view", does: "view" },
];

/** What `/people` answers. */
let people: ReadonlyArray<Person> = [];

/** What can't be read. */
let broken: ReadonlyArray<string> = [];

beforeEach(() => {
	people = [SAM, PRIYA, ALEX];
	broken = [];

	vi.stubGlobal("fetch", async (url: string) =>
		broken.some((path) => url.endsWith(path))
			? new Response(null, { status: 503 })
			: Response.json(url.endsWith("/groups") ? { groups: [DESIGN] } : { people }),
	);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const chosen = (more: Partial<Chosen>): Chosen => ({
	everyone: false,
	groups: [],
	people: new Set(),
	can: "read",
	...more,
});

/** A handbook with a Share menu, shared as `first` says, and each change made as `send` answers it. */
function Handbook({
	first,
	send,
	owner,
}: {
	readonly first: Chosen;
	readonly send: (next: Chosen, reach: Reach) => Effect.Effect<Chosen | null, NotShared>;
	readonly owner?: string;
}) {
	const [shared] = useState(first);

	return (
		<ShareMenu
			of="Handbook"
			shared={shared}
			owner={owner}
			me={ALEX.id}
			can={CAN}
			note="Their agents get the same access."
			keepsFormer
			send={send}
		/>
	);
}

const open = async (name: string) => {
	const user = userEvent.setup();
	await user.click(await screen.findByRole("button", { name }));
	const menu = await screen.findByRole("menu");

	await waitFor(() =>
		expect(within(menu).getAllByRole("menuitemcheckbox")[0]).not.toHaveAttribute("aria-disabled"),
	);

	return { user, menu };
};

/** Each choice of whom, as it reads. */
const rows = (menu: HTMLElement) =>
	within(menu)
		.getAllByRole("menuitemcheckbox")
		.map((row) => row.textContent);

describe("a Share menu of a host's own", () => {
	it("offers what the host says they can do, and gives it whom each change reaches", async () => {
		const send = vi.fn((next: Chosen, _reach: Reach) => Effect.succeed(next));

		render(
			<Host>
				<Handbook first={chosen({})} send={send} owner={ALEX.id} />
			</Host>,
		);

		const { user, menu } = await open("Share Handbook");
		expect(within(menu).getByText("Their agents get the same access.")).toBeVisible();
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: /^Design/ }));

		await waitFor(() => expect(send).toHaveBeenCalledOnce());

		expect(send.mock.calls[0]).toEqual([
			chosen({ groups: [DESIGN.id] }),
			{ everyone: false, groups: [DESIGN.id], people: [] },
		]);

		await screen.findByRole("button", { name: "Handbook, shared with Design", hidden: true });

		await waitFor(() =>
			expect(within(menu).getByRole("menuitemradio", { name: "Can edit" })).not.toHaveAttribute(
				"aria-disabled",
			),
		);

		await user.click(within(menu).getByRole("menuitemradio", { name: "Can edit" }));
		await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
		expect(send.mock.calls[1]?.[0].can).toBe("edit");
	});

	it("offers whoever chooses themselves, as You, after those ticked, where it is no one's", async () => {
		render(
			<Host>
				<Handbook first={chosen({ people: new Set([PRIYA.id]) })} send={Effect.succeed} />
			</Host>,
		);

		const { menu } = await open("Handbook, shared with Priya Shah");

		expect(rows(menu)).toEqual([
			"Everyone in this workspace 3",
			"PSPriya Shah priya@kestrel.example",
			"ARYou alex@kestrel.example",
			"SOSam Okafor sam@kestrel.example",
		]);
	});

	it("chooses neither where they can't all do the same, and gives a tick no answer of its own", async () => {
		const send = vi.fn((next: Chosen, _reach: Reach) => Effect.succeed(next));

		render(
			<Host>
				<Handbook first={chosen({ groups: [DESIGN.id], can: null })} send={send} />
			</Host>,
		);

		const { user, menu } = await open("Handbook, shared with Design");

		for (const each of within(menu).getAllByRole("menuitemradio", { name: /^Can/ })) {
			expect(each).toHaveAttribute("aria-checked", "false");
		}

		await user.click(within(menu).getByRole("menuitemcheckbox", { name: /^Everyone/ }));
		await waitFor(() => expect(send).toHaveBeenCalledOnce());
		expect(send.mock.calls[0]?.[0].can).toBeNull();
	});

	it("keeps someone who has left until they are unticked", async () => {
		const send = vi.fn((next: Chosen, _reach: Reach) => Effect.succeed(next));

		render(
			<Host>
				<Handbook first={chosen({ people: new Set(["gone", PRIYA.id]) })} send={send} />
			</Host>,
		);

		const { user, menu } = await open("Handbook, shared with Former member +1");
		const gone = /^– ?Former member No longer in this workspace$|^Former member/;
		expect(rows(menu)).toContain("–Former member No longer in this workspace");
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: /^You/ }));
		await waitFor(() => expect(send).toHaveBeenCalledOnce());
		expect(send.mock.calls[0]?.[1].people).toEqual([ALEX.id, "gone", PRIYA.id]);

		await waitFor(() =>
			expect(within(menu).getByRole("menuitemcheckbox", { name: gone })).not.toHaveAttribute(
				"aria-disabled",
			),
		);

		await user.click(within(menu).getByRole("menuitemcheckbox", { name: gone }));
		await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
		expect(send.mock.calls[1]?.[1].people).toEqual([ALEX.id, PRIYA.id]);
	});

	it("keeps a deleted group until it is unticked, and never looks shared with no one for it", async () => {
		const send = vi.fn((next: Chosen, _reach: Reach) => Effect.succeed(next));

		render(
			<Host>
				<Handbook first={chosen({ groups: ["g-gone"] })} send={send} />
			</Host>,
		);

		const { user, menu } = await open("Handbook, shared with Deleted group");
		const gone = () => within(menu).getByRole("menuitemcheckbox", { name: "Deleted group" });
		expect(gone()).toHaveAttribute("aria-checked", "true");

		// Another tick leaves it as it is.
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: /^Design/ }));
		await waitFor(() => expect(send).toHaveBeenCalledOnce());
		expect(send.mock.calls[0]?.[1].groups).toEqual(["g-gone", DESIGN.id]);

		await waitFor(() => expect(gone()).not.toHaveAttribute("aria-disabled"));
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: /^Design/ }));
		await waitFor(() => expect(send).toHaveBeenCalledTimes(2));

		// The last one it is shared with: unticked, that is sent as well.
		await waitFor(() => expect(gone()).not.toHaveAttribute("aria-disabled"));
		await user.click(gone());
		await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
		expect(send.mock.calls[2]?.[1]).toEqual({ everyone: false, groups: [], people: [] });
		expect(
			await screen.findByRole("button", { name: "Share Handbook", hidden: true }),
		).toBeTruthy();
	});

	it.each([
		["the people", ["/people"], { people: new Set([PRIYA.id, SAM.id]) }, "2 people"],
		["the groups", ["/groups"], { groups: [DESIGN.id] }, "1 group"],
		[
			"either",
			["/people", "/groups"],
			{ groups: [DESIGN.id], people: new Set([PRIYA.id]) },
			"1 group, 1 person",
		],
	] as const)(
		"counts whom it is shared with where %s can't be read",
		async (_, paths, more, says) => {
			broken = paths;

			render(
				<Host>
					<Handbook first={chosen(more)} send={Effect.succeed} />
				</Host>,
			);

			await new Promise((resolve) => {
				setTimeout(resolve, 100);
			});

			expect(screen.getByRole("button", { name: `Handbook, shared with ${says}` })).toBeVisible();
		},
	);

	it("says why a change wasn't made in the host's words, in the open menu, and shows what stands", async () => {
		const said = "It has changed.";

		render(
			<Host>
				<Handbook first={chosen({})} send={() => Effect.fail(new NotShared({ said }))} />
			</Host>,
		);

		const { user, menu } = await open("Share Handbook");
		await user.click(within(menu).getByRole("menuitemcheckbox", { name: /^Design/ }));
		expect(await within(menu).findByText(said)).toBeVisible();

		expect(within(menu).getByRole("menuitemcheckbox", { name: /^Design/ })).toHaveAttribute(
			"aria-checked",
			"false",
		);
	});
});

describe("who has access, for somebody who can't change it", () => {
	it("lists the owner, the groups and the people with what each can do, and nothing to press", async () => {
		const user = userEvent.setup();

		render(
			<Host>
				<WhoHasAccess
					of="Handbook"
					owner={SAM.id}
					me={ALEX.id}
					access={{
						groups: new Map([[DESIGN.id, "Can view"]]),
						people: new Map([
							[ALEX.id, "Can edit"],
							["gone", "Can view"],
						]),
					}}
					note={(owner) => `Only ${owner} can change who has access.`}
				/>
			</Host>,
		);

		await user.click(
			await screen.findByRole("button", { name: "Handbook, shared with Design +1" }),
		);
		const list = await screen.findByRole("dialog", { name: "Who has access" });
		await within(list).findByText("Only Sam Okafor can change who has access.");

		expect(
			within(list)
				.getAllByRole("listitem")
				.map((row) => row.textContent),
		).toEqual([
			"SOSam Okafor Owner",
			"Design Can view 2",
			"ARYou Can edit",
			"–Former member Can view",
		]);

		expect(within(list).queryAllByRole("button")).toEqual([]);
	});

	it("names no owner in its line where it is no one's", async () => {
		const user = userEvent.setup();

		render(
			<Host>
				<WhoHasAccess
					of="Handbook"
					access={{ everyone: "Can view", groups: new Map(), people: new Map() }}
					note={(owner) => (owner === undefined ? "No one's." : null)}
				/>
			</Host>,
		);

		await user.click(await screen.findByRole("button", { name: "Handbook, shared with Everyone" }));

		const list = await screen.findByRole("dialog", { name: "Who has access" });
		expect(await within(list).findByText("No one's.")).toBeVisible();
		expect(within(list).getByRole("listitem")).toHaveTextContent(
			"Everyone in this workspace Can view 3",
		);
	});
});
