import { RegistryProvider } from "@effect/atom-react";
import {
	EVERYONE,
	groupPrincipal,
	make,
	permissionsOf,
	problem,
	UNSHARED,
} from "@loopbacktools/client";
import type {
	ApiError,
	Audience,
	Group,
	LoopbackApi,
	ProblemCode,
	QuestionAsk,
} from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Cause, Effect, Exit, Option } from "effect";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLoopbackApp, safeNext, useSignInAgain } from "../src/index.ts";
import type { LoopbackAppOptions } from "../src/index.ts";

/** One of Ada's own asks, shared with no one yet. */
const ASK: QuestionAsk = {
	kind: "question",
	prompt: { questions: [{ question: "Ship it?", options: [{ label: "Yes" }, { label: "No" }] }] },
	id: "ask-1",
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
	createdAt: "2026-11-22T10:00:00.000Z",
	updatedAt: "2026-11-22T10:00:00.000Z",
};

const BILLING: Group = { id: "billing", name: "Billing", members: ["ada", "tom"] };

/** Who may give an ask a final answer beside its owner, as the core reads an audience. */
const decidersOf = (audience: Audience) =>
	new Set(
		audience.canDecide
			? [...(audience.workspace ? [EVERYONE] : []), ...audience.groups.map(groupPrincipal)]
			: [],
	);

const sameDeciders = (before: Audience, after: Audience) => {
	const was = decidersOf(before);
	const is = decidersOf(after);

	return was.size === is.size && [...was].every((principal) => is.has(principal));
};

/** A refusal as the edge writes it: the contract's Problem, as JSON. */
const refusal = (status: number, code: ProblemCode, message: string) =>
	Response.json(problem(code, message), { status });

/** The three operations that need a recent sign-in, by the contract's names. */
type Operation = "Groups_remove" | "Groups_setMembers" | "Asks_setAudience";

/** What a space holds, and what it was asked: what it took, in order, and whether the sign-in is fresh. */
interface Held {
	fresh: boolean;
	groups: Map<string, Group>;
	ask: QuestionAsk;
	readonly accepted: Array<Operation>;
	refuseWith?: { readonly status: number; readonly code: ProblemCode };
}

/**
 * A space behind Loopback's HTTP API, answering the three calls that need a recent sign-in as the
 * core does: on a stale sign-in, 403 `auth.reauthenticate` with the core's own words, changing
 * nothing. Removing a group and setting who is in one are refused whatever they change; an ask's
 * audience only when it changes who may decide. `refuseWith` answers every call with another refusal.
 */
const space = () => {
	const state: Held = {
		fresh: false,
		groups: new Map<string, Group>([[BILLING.id, BILLING]]),
		ask: ASK,
		accepted: [],
	};

	const answer = async (request: Request): Promise<Response> => {
		const { pathname } = new URL(request.url);

		if (state.refuseWith !== undefined) {
			return refusal(state.refuseWith.status, state.refuseWith.code, "Not for you.");
		}

		const group = /^\/api\/v1\/groups\/([^/]+)(\/members)?$/.exec(pathname);

		if (group !== null && request.method === "DELETE" && group[2] === undefined) {
			if (!state.fresh) {
				return refusal(
					403,
					"auth.reauthenticate",
					"Sign in again to remove a group: it needs a recent sign-in.",
				);
			}

			state.groups.delete(group[1] ?? "");
			state.accepted.push("Groups_remove");

			return new Response(null, { status: 204 });
		}

		if (group !== null && request.method === "PUT" && group[2] === "/members") {
			if (!state.fresh) {
				return refusal(
					403,
					"auth.reauthenticate",
					"Sign in again to change who is in a group: it needs a recent sign-in.",
				);
			}

			const { members }: { readonly members: ReadonlyArray<string> } = await request.json();
			const id = group[1] ?? "";
			const set = { id, name: state.groups.get(id)?.name ?? id, members: [...members] };
			state.groups.set(id, set);
			state.accepted.push("Groups_setMembers");

			return Response.json(set);
		}

		if (pathname === `/api/v1/asks/${ASK.id}/audience` && request.method === "PUT") {
			const audience: Audience = await request.json();

			if (!state.fresh && !sameDeciders(state.ask.audience, audience)) {
				return refusal(
					403,
					"auth.reauthenticate",
					"Sign in again to change who may decide this thread: it needs a recent sign-in.",
				);
			}

			state.ask = { ...state.ask, audience };
			state.accepted.push("Asks_setAudience");

			return Response.json(state.ask);
		}

		return refusal(404, "not_found", "No such route.");
	};

	const fetch = vi.fn<typeof globalThis.fetch>((input, init) => answer(new Request(input, init)));

	return { state, client: make({ baseUrl: window.location.origin, fetch }), fetch };
};

/**
 * A deployment's page that makes the three changes through the real client, as a groups page and a
 * share dialog would: it says what went, and shows any other refusal as it shows its errors.
 */
function Changes({ client }: { readonly client: LoopbackApi }) {
	const signInAgain = useSignInAgain();
	const [said, setSaid] = useState<string | null>(null);
	const [failed, setFailed] = useState<string | null>(null);

	const run = async <A,>(change: Effect.Effect<A, ApiError>, done: string) => {
		setSaid(null);
		setFailed(null);
		const exit = await Effect.runPromiseExit(signInAgain(change));

		if (Exit.isFailure(exit)) {
			const failure = Cause.squash(exit.cause);
			setFailed(failure instanceof Error ? failure.message : "no reason given");

			return;
		}

		if (Option.isSome(exit.value)) {
			setSaid(done);
		}
	};

	return (
		<main>
			<button type="button" onClick={() => void run(client.removeGroup(BILLING.id), "Removed")}>
				Remove Billing
			</button>
			<button
				type="button"
				onClick={() => void run(client.setMembers(BILLING.id, BILLING.members), "Saved")}
			>
				Save Billing members
			</button>
			<button
				type="button"
				onClick={() =>
					void run(
						client.setAudience(ASK, { workspace: false, groups: [BILLING.id], canDecide: true }),
						"Shared",
					)
				}
			>
				Let Billing decide
			</button>
			<button
				type="button"
				onClick={() =>
					void run(
						client.setAudience(ASK, { workspace: false, groups: [BILLING.id], canDecide: false }),
						"Shared",
					)
				}
			>
				Let Billing see
			</button>
			{said === null ? null : <output>{said}</output>}
			{failed === null ? null : <p role="alert">{failed}</p>}
		</main>
	);
}

/** Where the person is when they make the change, which signing in again brings them back to. */
const AT = "/groups?tab=billing#members";

/** The app, at `at`, with the page that makes the changes, and the host's way to sign in again. */
const open = (reauthenticate: LoopbackAppOptions["session"]["reauthenticate"], at = AT) => {
	const { state, client, fetch } = space();

	const App = createLoopbackApp({
		session: {
			useSignedIn: () => ({ name: "Ada" }),
			SignIn: () => null,
			reauthenticate,
		},
		workspaces: { useList: () => [], useClient: () => client },
		extensions: {
			pages: [{ path: "/groups", Page: () => <Changes client={client} />, signedIn: true }],
		},
	});

	window.history.replaceState(null, "", at);

	render(
		<RegistryProvider>
			<App />
		</RegistryProvider>,
	);

	return { state, fetch };
};

/** The prompt to sign in again, once it shows. */
const prompt = () => screen.findByRole("alertdialog", { name: "Sign in again to do this" });

afterEach(cleanup);

/** Each change that needs a recent sign-in, and the button on the page that makes it. */
const CHANGES = [
	{ operation: "Groups_remove", button: "Remove Billing", done: "Removed" },
	// Refused on a stale sign-in even when it changes nothing, as this one doesn't.
	{ operation: "Groups_setMembers", button: "Save Billing members", done: "Saved" },
	// Giving decide rights; a share only to see is the test after these.
	{ operation: "Asks_setAudience", button: "Let Billing decide", done: "Shared" },
] as const;

describe("a change the server needs a recent sign-in for", () => {
	it.each(CHANGES)(
		"asks the person to sign in again, by the host's way in, back to where they were: $operation",
		async ({ button, done }) => {
			const user = userEvent.setup();
			const reauthenticate = vi.fn<(next: string) => void>();
			open(reauthenticate);

			await user.click(await screen.findByRole("button", { name: button }));
			const dialog = await prompt();

			// A title and the choice, and nothing else: no body copy, no small print.
			const choices = within(dialog).getAllByRole("button");
			expect(choices.map((choice) => choice.textContent)).toEqual(["Sign in", "Cancel"]);
			expect(dialog.textContent).toBe("Sign in again to do thisSign inorCancel");

			await user.click(within(dialog).getByRole("button", { name: "Sign in" }));
			expect(reauthenticate).toHaveBeenCalledExactlyOnceWith(AT);

			// Never a raw error, and never as if it went.
			expect(screen.queryByRole("alert")).toBeNull();
			expect(screen.queryByText(/it needs a recent sign-in/)).toBeNull();
			expect(screen.queryByText(done)).toBeNull();
		},
	);

	it.each(CHANGES)(
		"leaves everything as it was on Cancel: $operation",
		async ({ button, done }) => {
			const user = userEvent.setup();
			const reauthenticate = vi.fn<(next: string) => void>();
			const { state, fetch } = open(reauthenticate);

			await user.click(await screen.findByRole("button", { name: button }));
			await user.click(within(await prompt()).getByRole("button", { name: "Cancel" }));

			await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
			expect(reauthenticate).not.toHaveBeenCalled();
			// The request went, and was refused: nothing changed, and nothing says it did.
			expect(fetch).toHaveBeenCalledOnce();
			expect(state.accepted).toEqual([]);
			expect(state.groups.get(BILLING.id)).toEqual(BILLING);
			expect(state.ask.audience).toEqual(UNSHARED);
			expect(screen.queryByText(done)).toBeNull();
			expect(screen.queryByRole("alert")).toBeNull();
		},
	);

	it.each(CHANGES)(
		"goes through when the person makes it again once signed in: $operation",
		async ({ operation, button, done }) => {
			const user = userEvent.setup();
			const reauthenticate = vi.fn<(next: string) => void>();
			const { state } = open(reauthenticate);

			// The host's way in: the person signs in afresh, and the server sees it.
			reauthenticate.mockImplementation(() => {
				state.fresh = true;
			});

			await user.click(await screen.findByRole("button", { name: button }));
			await user.click(within(await prompt()).getByRole("button", { name: "Sign in" }));
			await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
			expect(state.accepted).toEqual([]);

			// Nothing resumes by itself: the person makes the change again.
			await user.click(screen.getByRole("button", { name: button }));
			expect(await screen.findByText(done)).toBeInTheDocument();
			expect(state.accepted).toEqual([operation]);
			expect(screen.queryByRole("alertdialog")).toBeNull();
		},
	);

	it("shares an ask for viewing in one click on a stale sign-in, with no prompt", async () => {
		const user = userEvent.setup();
		const reauthenticate = vi.fn<(next: string) => void>();
		const { state } = open(reauthenticate);

		await user.click(await screen.findByRole("button", { name: "Let Billing see" }));
		expect(await screen.findByText("Shared")).toBeInTheDocument();
		expect(state.accepted).toEqual(["Asks_setAudience"]);
		expect(state.ask.audience).toEqual({
			workspace: false,
			groups: [BILLING.id],
			canDecide: false,
		});
		expect(screen.queryByRole("alertdialog")).toBeNull();
		expect(reauthenticate).not.toHaveBeenCalled();
	});

	it.each([
		{ status: 403, code: "groups.not_allowed" },
		{ status: 401, code: "auth.reauthenticate" },
		{ status: 403, code: "auth.unauthorized" },
	] as const)(
		"leaves any other refusal to the page's own handling: $status $code",
		async (refused) => {
			const user = userEvent.setup();
			const reauthenticate = vi.fn<(next: string) => void>();
			const { state } = open(reauthenticate);
			state.refuseWith = refused;

			await user.click(await screen.findByRole("button", { name: "Remove Billing" }));
			expect(await screen.findByRole("alert")).toHaveTextContent("Not for you.");
			expect(screen.queryByRole("alertdialog")).toBeNull();
			expect(state.accepted).toEqual([]);
		},
	);

	it("hands the way in only a path the sign-in page would go on to: the inbox for one it refuses", async () => {
		const user = userEvent.setup();
		const reauthenticate = vi.fn<(next: string) => void>();
		// A backslash the URL keeps in a query, which a browser can read as a "/" elsewhere.
		const refused = String.raw`/groups?tab=a\b`;
		open(reauthenticate, refused);
		expect(safeNext(`${window.location.pathname}${window.location.search}`)).toBe("/");

		await user.click(await screen.findByRole("button", { name: "Remove Billing" }));
		await user.click(within(await prompt()).getByRole("button", { name: "Sign in" }));
		expect(reauthenticate).toHaveBeenCalledExactlyOnceWith("/");
	});

	it.each([
		[
			"throws",
			(failure: Error) => () => {
				throw failure;
			},
		],
		[
			"rejects",
			(failure: Error) => async () => {
				throw failure;
			},
		],
	] as const)(
		"can always be closed after a way in that %s, and stays to be pressed again",
		async (_, failing) => {
			const user = userEvent.setup();
			// The app hands the failure on as an error, unshown: the host's way in says so itself.
			const logged = vi.spyOn(console, "error").mockImplementation(() => {});
			const failure = new Error("The sign-in page is down.");
			open(vi.fn<(next: string) => void | Promise<void>>(failing(failure)));

			await user.click(await screen.findByRole("button", { name: "Remove Billing" }));
			const dialog = await prompt();
			await user.click(within(dialog).getByRole("button", { name: "Sign in" }));

			await waitFor(() =>
				expect(within(dialog).getByRole("button", { name: "Sign in" })).toBeEnabled(),
			);
			expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeEnabled();
			expect(logged).toHaveBeenCalledWith("Signing in again failed:", failure);
			expect(screen.queryByRole("alert")).toBeNull();

			await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
			await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
			logged.mockRestore();
		},
	);

	it("keeps the prompt up while the host's way in runs, and closes it once the person is back", async () => {
		const user = userEvent.setup();
		const signedIn = Promise.withResolvers<void>();
		const reauthenticate = vi.fn<(next: string) => Promise<void>>(() => signedIn.promise);
		open(reauthenticate);

		await user.click(await screen.findByRole("button", { name: "Remove Billing" }));
		const dialog = await prompt();
		await user.click(within(dialog).getByRole("button", { name: "Sign in" }));
		expect(within(dialog).getByRole("button", { name: "Sign in" })).toHaveAttribute(
			"aria-busy",
			"true",
		);
		expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();

		await act(async () => signedIn.resolve());
		await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
	});
});
