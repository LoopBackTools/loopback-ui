import type { Audience, InboxState, QuestionAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { Stream } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Inbox } from "../src/index.ts";
import { Host, stamped } from "./host.tsx";

/** Who is reading: Ada, a colleague of the asker's. */
const ADA = { id: "ada", name: "Ada Lovelace" };

/** Shared with the workspace, and saying anyone it is shared with may decide. */
const DECIDING: Audience = { workspace: true, groups: [], canDecide: true };

/** Bea's question, shared with the workspace, with what the server stamps on it for Ada. */
const beas = (permissions: QuestionAsk["permissions"]): QuestionAsk => ({
	id: "q1",
	kind: "question",
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	owner: "bea",
	...stamped("bea", DECIDING, ADA.id),
	permissions,
	thread: [],
	createdAt: "2026-11-22T10:00:00.000Z",
	updatedAt: "2026-11-22T10:00:00.000Z",
	prompt: {
		questions: [
			{ question: "Keep dead letters for good?", options: [{ label: "Yes" }, { label: "No" }] },
		],
	},
});

/** How Loopback answers `/whoami`, for each test to set. */
let whoami: () => Promise<Response>;

beforeEach(() => {
	whoami = async () => Response.json({ space: "acme", actor: ADA, credential: "person" });
	vi.stubGlobal("fetch", async (url: string) =>
		new URL(url).pathname.endsWith("/whoami") ? whoami() : new Response(null, { status: 404 }),
	);
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

/** The moves the ask's dock offers, by their buttons' names, enabled. */
const offered = () =>
	["Send", "Ask back", "Dismiss"].filter((move) =>
		screen
			.queryAllByRole("button", { name: new RegExp(`^${move}`) })
			.some((button) => !button.hasAttribute("disabled")),
	);

describe("the moves an ask offers its reader", () => {
	it("offers no final answer on an ask whose permissions say its reader may not decide", async () => {
		render(
			<Host>
				<AskDetail
					ask={beas({ see: true, askBack: true, decide: false, dismiss: false, share: false })}
				/>
			</Host>,
		);
		await waitFor(() => expect(offered()).toEqual(["Ask back"]));
		// Picking a choice would send an answer the server refuses.
		expect(screen.getByRole("button", { name: /Yes/ })).toBeDisabled();
	});

	it("offers no move at all while Loopback hasn't said who is reading", async () => {
		whoami = async () => await new Promise<Response>(() => {});
		render(
			<Host>
				<AskDetail
					ask={beas({ see: true, askBack: true, decide: true, dismiss: true, share: true })}
				/>
			</Host>,
		);
		expect(await screen.findByText("Keep dead letters for good?")).toBeVisible();
		expect(offered()).toEqual([]);
		expect(screen.getByRole("button", { name: /Yes/ })).toBeDisabled();
	});

	it("says so when Loopback couldn't say who is reading, and offers no move", async () => {
		whoami = async () =>
			Response.json({ code: "auth.unauthorized", message: "Sign in again." }, { status: 403 });
		const ask = beas({ see: true, askBack: true, decide: true, dismiss: true, share: true });

		const live: InboxState = {
			status: "live",
			open: [ask],
			recent: [],
			heard: new Map(),
			paused: new Map(),
		};

		render(
			<Host inbox={Stream.make(live).pipe(Stream.concat(Stream.never))}>
				<div style={{ height: 600 }}>
					<Inbox selected={{ id: "q1", owner: "bea" }} onSelect={() => {}} hrefFor={() => "/"} />
				</div>
			</Host>,
		);
		expect(await screen.findByText("Loopback couldn't say who you are")).toBeVisible();
		expect(screen.getByText(/Sign in again\./)).toBeVisible();
		expect(offered()).toEqual([]);
	});

	it("opens the inbox once a core that was on its way answers, after the network's retries", async () => {
		vi.useFakeTimers();
		let asked = 0;

		whoami = async () => {
			asked += 1;

			return asked <= 8
				? Response.json(
						{ code: "core.retry_later", message: "Loopback is starting. Try again shortly." },
						{ status: 503, headers: { "Retry-After": "5" } },
					)
				: Response.json({ space: "acme", actor: ADA, credential: "person" });
		};

		const ask = beas({ see: true, askBack: true, decide: true, dismiss: false, share: false });

		const live: InboxState = {
			status: "live",
			open: [ask],
			recent: [],
			heard: new Map(),
			paused: new Map(),
		};

		render(
			<Host inbox={Stream.make(live).pipe(Stream.concat(Stream.never))}>
				<div style={{ height: 600 }}>
					<Inbox selected={{ id: "q1", owner: "bea" }} onSelect={() => {}} hrefFor={() => "/"} />
				</div>
			</Host>,
		);

		for (let second = 0; second < 120; second += 1) {
			await act(async () => {
				await vi.advanceTimersByTimeAsync(1000);
			});
			expect(screen.queryByText("Loopback couldn't say who you are")).toBeNull();
		}

		expect(asked).toBe(9);
		// Its moves are offered now: a choice to pick, and Ask back.
		expect(screen.getByRole("button", { name: /Yes/ })).toBeEnabled();
		expect(offered()).toContain("Ask back");
		vi.useRealTimers();
	});
});
