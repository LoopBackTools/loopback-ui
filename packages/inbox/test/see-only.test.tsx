import type { Actor, Ask, Audience } from "@loopbacktools/client";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WallsContext } from "../src/context.tsx";
import { AskDetail } from "../src/detail.tsx";
import { Host, stamped } from "./host.tsx";

/** Priya raised every ask here, and Ada is who reads them. */
const PRIYA: Actor = { id: "priya", name: "Priya" };
const ADA: Actor = { id: "ada", name: "Ada Lovelace" };

/** Shared with the workspace, and saying nobody it is shared with may decide. */
const SEEING: Audience = { workspace: true, groups: [], canDecide: false };

const at = "2026-11-22T10:00:00.000Z";

const base = {
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	client: "claude-code 2.0.31",
	owner: PRIYA.id,
	thread: [],
	createdAt: at,
	updatedAt: at,
} as const;

/** What the server stamps on Priya's ask for Ada: `hook` is whether Claude Code's hook opened it. */
const sharedWith = (hook: boolean) => ({
	...stamped(PRIYA.id, SEEING, ADA.id, hook),
	raisedBy: PRIYA,
});

const question = (): Ask => ({
	...base,
	id: "q1",
	kind: "question",
	blocking: "creating the production database",
	...sharedWith(false),
	prompt: { questions: [{ question: "Keep dead letters?", options: [{ label: "Yes" }] }] },
});

const review = (): Ask => ({
	...base,
	id: "r1",
	kind: "review",
	plan: false,
	...sharedWith(false),
	prompt: { title: "Retry design", content: [{ type: "markdown", text: "Retry with backoff." }] },
});

const plan = (): Ask => ({
	...base,
	id: "p1",
	kind: "review",
	plan: true,
	...sharedWith(true),
	prompt: { title: "Plan: retries", content: [{ type: "markdown", text: "1. Add a queue." }] },
});

const action = (): Ask => ({
	...base,
	id: "a1",
	kind: "action",
	...sharedWith(false),
	prompt: { title: "Add the key", steps: "1. Open the vault." },
});

const permission = (): Ask => ({
	...base,
	id: "x1",
	kind: "question",
	...sharedWith(true),
	prompt: {
		questions: [
			{ question: 'Run "wrangler deploy"?', options: [{ label: "Allow" }, { label: "Deny" }] },
		],
	},
	permission: { tool: "Bash", input: JSON.stringify({ command: "wrangler deploy" }), cwd: "/repo" },
});

/** An update, which an agent follows, or no longer does. */
const update = (following: boolean): Ask => ({
	...base,
	id: "u1",
	kind: "update",
	waiting: following,
	...sharedWith(false),
	prompt: { title: "Deployed to staging", body: "The retry queue is live on staging." },
});

/** The asks Ada can ask back on, which she may not decide, and the hook's, which she only sees. */
const ASKING = { question, review, action, "update an agent follows": () => update(true) } as const;
const HOOKS = { plan, permission } as const;

/** A phone's width, where the inbox draws the dock at a thumb's size. */
const phone = () =>
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));

beforeEach(() => {
	vi.stubGlobal("fetch", async (url: string) =>
		new URL(url).pathname.endsWith("/whoami")
			? Response.json({ space: "acme", actor: ADA, credential: "person" })
			: new Response(null, { status: 404 }),
	);
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

/** The buttons of the dock, enabled, by name. */
const moves = (names: ReadonlyArray<string>) =>
	names.filter((move) =>
		screen
			.queryAllByRole("button", { name: new RegExp(`^${move}`) })
			.some((button) => !button.hasAttribute("disabled")),
	);

const ALL = ["Send", "Allow", "Deny", "Approve", "Done", "Got it", "Ask back", "Dismiss"];

for (const [width, narrow] of [
	["desktop", false],
	["390px", true],
] as const) {
	describe(`${width}: someone who can only see an ask`, () => {
		beforeEach(() => {
			if (narrow) {
				phone();
			}
		});

		for (const [kind, make] of Object.entries(ASKING)) {
			it(`see and ask back: the field asks the owner's agent (${kind})`, async () => {
				render(
					<Host>
						<AskDetail ask={make()} />
					</Host>,
				);
				const field = await screen.findByPlaceholderText("Ask Priya's agent a question");
				expect(field).toBeVisible();
				expect(screen.getByText("Priya answers this one. You can ask back.")).toBeVisible();
				await waitFor(() => expect(moves(ALL)).toEqual(["Ask back"]));
				expect(screen.queryByPlaceholderText(/or ask a question back/)).toBeNull();
				// The one move is the main one, as the primary button is drawn.
				expect(screen.getByRole("button", { name: /^Ask back/ })).toHaveAttribute(
					"data-tone",
					"primary",
				);
			});
		}

		for (const [kind, make] of Object.entries(HOOKS)) {
			it(`a hook's ask shared see-only shows one line and no field (${kind})`, async () => {
				render(
					<Host>
						<AskDetail ask={make()} />
					</Host>,
				);
				expect(await screen.findByText("Only Priya can answer this.")).toBeVisible();
				expect(screen.queryByRole("textbox")).toBeNull();
				expect(screen.queryByPlaceholderText(/ask a question back/)).toBeNull();
				expect(moves(ALL)).toEqual([]);
				expect(screen.queryByRole("button", { name: /Ask back|Dismiss|Send/ })).toBeNull();
			});
		}

		for (const [kind, make] of Object.entries({
			...HOOKS,
			"update no agent follows": () => update(false),
		})) {
			it(`while Priya's asks are paused, the wall's line stands in for who can answer (${kind})`, async () => {
				const ask = make();

				const tree = (line: string | null) => (
					<Host>
						<WallsContext value={() => (line === null ? null : { line })}>
							<AskDetail ask={ask} />
						</WallsContext>
					</Host>
				);

				// Once Loopback says who is reading, the one line; then the pause comes.
				const view = render(tree(null));
				expect(await screen.findByText("Only Priya can answer this.")).toBeVisible();
				view.rerender(tree("Paused until 15:00."));
				expect(screen.getByText("Paused until 15:00.")).toBeVisible();
				expect(screen.queryByText("Only Priya can answer this.")).toBeNull();
				expect(screen.queryByRole("textbox")).toBeNull();
				expect(moves(ALL)).toEqual([]);
			});
		}

		it("an update no agent follows shows the same one line, and no field and no move", async () => {
			render(
				<Host>
					<AskDetail ask={update(false)} />
				</Host>,
			);
			expect(await screen.findByText("Only Priya can answer this.")).toBeVisible();
			expect(screen.getByText("Deployed to staging")).toBeVisible();
			expect(screen.queryByRole("textbox")).toBeNull();
			expect(moves(ALL)).toEqual([]);
			expect(screen.queryByRole("button", { name: /Got it|Ask back|Dismiss|Send/ })).toBeNull();
		});

		for (const [kind, make] of Object.entries({ ...ASKING, ...HOOKS })) {
			// A question says what blocks its agent, and no update says it waits on anyone.
			if (kind === "question" || kind.startsWith("update")) {
				continue;
			}

			it(`the header says who the ask waits for in place of waiting for you (${kind})`, async () => {
				render(
					<Host>
						<AskDetail ask={make()} />
					</Host>,
				);
				expect(await screen.findByText("Waiting for Priya")).toBeVisible();
				expect(screen.queryByText(/Waiting for your answer/)).toBeNull();
			});
		}

		it("the header keeps what blocks the agent, as the owner sees it (question)", async () => {
			render(
				<Host>
					<AskDetail ask={question()} />
				</Host>,
			);
			expect(await screen.findByText(/Blocking:/)).toHaveTextContent(
				"Blocking: creating the production database",
			);
			expect(screen.queryByText(/Waiting for/)).toBeNull();
		});

		it("a question's own-words box is gone for someone who can't answer it, its choices stay", async () => {
			render(
				<Host>
					<AskDetail ask={question()} />
				</Host>,
			);
			expect(await screen.findByPlaceholderText("Ask Priya's agent a question")).toBeVisible();
			expect(screen.queryByRole("textbox", { name: "Your own words" })).toBeNull();
			expect(screen.getAllByRole("textbox")).toHaveLength(1);
			expect(screen.getByRole("button", { name: /Yes/ })).toBeDisabled();
		});

		if (narrow) {
			it("a phone gets the same line and button", async () => {
				render(
					<Host>
						<AskDetail ask={question()} />
					</Host>,
				);
				expect(await screen.findByPlaceholderText("Ask Priya's agent a question")).toBeVisible();
				expect(moves(ALL)).toEqual(["Ask back"]);
				cleanup();
				render(
					<Host>
						<AskDetail ask={permission()} />
					</Host>,
				);
				expect(await screen.findByText("Only Priya can answer this.")).toBeVisible();
			});
		}
	});
}
