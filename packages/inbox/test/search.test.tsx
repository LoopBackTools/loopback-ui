import type { Ask, AskPage, AskRef, InboxState, ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect, SubscriptionRef } from "effect";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FoldButton, Inbox, SearchButton } from "../src/index.ts";
import { Host } from "./host.tsx";
import {
	answeredHost,
	answeredMany,
	before,
	ME,
	neonAction,
	neonPlan,
	neonQuestion,
	previewReview,
	WEDNESDAY,
} from "./neon.ts";

/** What a search for "neon" finds, as EJ6-0 lists it. */
const FOUND: ReadonlyArray<Ask> = [answeredHost, answeredMany, neonAction, previewReview];

/** A closed ask of Recent's, `days` before WEDNESDAY. */
const recentAsk = (index: number, project = "billing-api"): Ask => ({
	...neonAction,
	id: `a-recent-${index}`,
	project,
	createdAt: before(index + 1),
	updatedAt: before(index),
	closedAt: before(index),
	prompt: { title: `Rotate secret number ${index + 1}` },
});

/** Recent's twelve, as the boards count them, one of them in another project. */
const RECENT: ReadonlyArray<Ask> = Array.from({ length: 12 }, (_, index) =>
	recentAsk(index, index === 3 ? "marketing-site" : "billing-api"),
);

/** What a search by words finds: EJ6-0's four, unless a test says. */
let found: ReadonlyArray<Ask> = FOUND;

/** Each list request the client made, by its path and query, in order. */
let lists: Array<string> = [];

/** Every request but `whoami`, by its path. */
let requested: Array<string> = [];

/** How Loopback answers a list request: a search by words in one page, a list page by page. */
const answer = (params: URLSearchParams): AskPage => {
	if (params.has("query")) {
		return { items: [...found] };
	}

	if (params.get("before") === "1763000000000_q7") {
		return { items: [recentAsk(40)] };
	}

	return { items: [...RECENT], nextBefore: "1763000000000_q7" };
};

const notFound = () =>
	Response.json({ code: "ask.not_found", message: "No such ask." }, { status: 404 });

const stubFetch = () =>
	vi.stubGlobal("fetch", async (href: string) => {
		const url = new URL(href);
		const path = url.pathname.replace(/^\/api\/v1/, "");

		if (path === "/whoami") {
			return Response.json({ space: "acme", actor: ME, credential: "person" });
		}

		requested.push(path);

		if (path === "/asks") {
			lists.push(`${url.pathname}${url.search}`);

			return Response.json(answer(url.searchParams));
		}

		return notFound();
	});

const fetched = () => lists;

/** A screen too narrow for the list and an ask side by side, as a phone's is. */
const phone = () =>
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));

/**
 * The browser seeing whatever is observed, at once, as it does an element already on screen: the
 * end of a list the person has scrolled to.
 */
class OnScreen implements IntersectionObserver {
	readonly root = null;
	readonly rootMargin = "";
	readonly scrollMargin = "";
	readonly thresholds = [];
	constructor(private readonly seen: IntersectionObserverCallback) {}
	observe(target: Element) {
		queueMicrotask(() =>
			this.seen(
				[
					{
						isIntersecting: true,
						target,
						boundingClientRect: new DOMRect(0, 0, 0, 0),
						intersectionRatio: 1,
						intersectionRect: new DOMRect(0, 0, 0, 0),
						rootBounds: null,
						time: 0,
					},
				],
				this,
			),
		);
	}
	unobserve() {}
	disconnect() {}
	takeRecords() {
		return [];
	}
}

beforeEach(() => {
	found = FOUND;
	lists = [];
	requested = [];
	stubFetch();
	// The boards' own day, so dates read as EJ6-0's; every timer runs in real time.
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(WEDNESDAY);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	localStorage.clear();
});

/** The inbox in a host that keeps which ask is open, with Search in its header, as the app's is. */
function Navigated({ initial }: { readonly initial: string | null }) {
	const [selected, setSelected] = useState<AskRef | null>(
		initial === null ? null : { id: initial, owner: ME.id },
	);

	return (
		<div style={{ height: 600 }}>
			<Inbox
				selected={selected}
				onSelect={setSelected}
				hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
				header={
					<>
						<SearchButton />
						<FoldButton />
					</>
				}
			/>
		</div>
	);
}

const draw = (state: InboxState, selected: string | null) =>
	render(
		<Host inbox={SubscriptionRef.changes(Effect.runSync(SubscriptionRef.make(state)))}>
			<Navigated initial={selected} />
		</Host>,
	);

/** An inbox's state, live, holding `open` and the asks closed recently. */
const holding = (open: Array<Ask>): InboxState => ({
	status: "live",
	open,
	recent: [...RECENT],
	heard: new Map(),
	paused: new Map(),
});

const showInbox = async (state: InboxState = holding([]), selected: string | null = null) => {
	const user = userEvent.setup();
	draw(state, selected);
	await screen.findByRole("button", { name: "Search" });

	return user;
};

/** The heading of Waiting on the agent, which opens and closes it. */
const heading = () => screen.getByRole("button", { name: /^Waiting on the agent/ });

/** Opens search from the header and searches for `words`, once the person stops typing. */
const searchFor = async (user: ReturnType<typeof userEvent.setup>, words: string) => {
	await user.click(screen.getByRole("button", { name: "Search" }));
	await user.type(screen.getByRole("searchbox"), words);
	await screen.findByRole("list", { name: "Results" });
};

/** The `n`th result, counting from 1. */
const result = (n: number): HTMLElement => {
	const found = within(screen.getByRole("list", { name: "Results" })).getAllByRole("listitem")[
		n - 1
	];

	if (found === undefined) {
		throw new Error(`There is no result ${n}.`);
	}

	return found;
};

/** Opens Recent, folded by default, and presses its Show all. */
const showAll = async (user: ReturnType<typeof userEvent.setup>) => {
	await user.click(screen.getByRole("button", { name: /^Recent/ }));
	await user.click(screen.getByRole("button", { name: "Show all 12" }));
	await screen.findByRole("list", { name: "Results" });
};

describe("search", () => {
	it("searches as the person types, waiting for them to stop", async () => {
		// Every timer under the test's hand, so the wait is measured, not raced.
		vi.useFakeTimers();
		vi.setSystemTime(WEDNESDAY);
		draw(holding([]), null);
		await act(() => vi.advanceTimersByTimeAsync(0));
		fireEvent.click(screen.getByRole("button", { name: "Search" }));

		// A key every 50 ms: each one starts the wait again.
		for (const typed of ["n", "ne", "neo", "neon"]) {
			fireEvent.change(screen.getByRole("searchbox"), { target: { value: typed } });
			await act(() => vi.advanceTimersByTimeAsync(50));
		}

		await act(() => vi.advanceTimersByTimeAsync(149));
		expect(fetched()).toEqual([]);
		await act(() => vi.advanceTimersByTimeAsync(1));

		for (let turn = 0; turn < 5; turn++) {
			await act(() => vi.advanceTimersByTimeAsync(0));
		}

		expect(fetched()).toEqual(["/api/v1/asks?query=neon&limit=50"]);
		expect(screen.getByText("4 results")).toBeVisible();
	});

	it("narrows to closed asks of one project", async () => {
		const user = await showInbox();
		await searchFor(user, "neon");
		await user.click(screen.getByRole("button", { name: "All projects" }));
		await user.click(await screen.findByRole("menuitemradio", { name: "billing-api" }));
		await waitFor(() =>
			expect(fetched().at(-1)).toBe("/api/v1/asks?query=neon&project=billing-api&limit=50"),
		);
		await user.click(screen.getByRole("radio", { name: "Closed" }));
		await waitFor(() =>
			expect(fetched().at(-1)).toBe(
				"/api/v1/asks?query=neon&project=billing-api&open=false&limit=50",
			),
		);
		await user.click(screen.getByRole("radio", { name: "Open" }));
		await waitFor(() =>
			expect(fetched().at(-1)).toBe(
				"/api/v1/asks?query=neon&project=billing-api&open=true&limit=50",
			),
		);
	});

	it("draws each character of a project's name that draws nothing as its code point, in the project menu", async () => {
		const user = await showInbox(holding([recentAsk(40, "billing-\u202Eipa")]));
		await searchFor(user, "neon");
		await user.click(screen.getByRole("button", { name: "All projects" }));
		await screen.findByRole("menu");
		expect(screen.getAllByRole("menuitemradio").map((item) => item.textContent)).toContain(
			"billing-U+202Eipa",
		);
		expect(document.body.textContent).not.toMatch(/\p{Bidi_Control}/u);
	});

	it("offers every project the inbox and the results know", async () => {
		const user = await showInbox();
		await searchFor(user, "neon");
		await user.click(screen.getByRole("button", { name: "All projects" }));
		await screen.findByRole("menu");
		expect(screen.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual([
			"All projects",
			"billing-api",
			"marketing-site",
		]);
	});

	it("shows each result's line, place, date and outcome, or Archived", async () => {
		const user = await showInbox();
		await searchFor(user, "neon");
		expect(within(result(1)).getByText("Neon", { selector: "strong" })).toBeVisible();
		expect(result(1)).toHaveTextContent("You chose Neon, on the Scale plan");
		expect(result(1)).toHaveTextContent("billing-api · 12 Nov");
		expect(within(result(1)).getByText("billing-api")).toHaveClass(
			"text-(--loopback-body,#d4d4d8)",
		);
		expect(within(result(1)).getByText("Archived")).toBeVisible();
		// Named by its title, the rest its description.
		expect(within(result(1)).getByRole("link")).toHaveAccessibleName(
			"Which Postgres host should billing-api use in production?",
		);
		// jsdom joins the description's inline parts without their spaces, as a browser doesn't.
		expect(within(result(1)).getByRole("link")).toHaveAccessibleDescription(
			/^You chose ?Neon, on the Scale plan ?billing-api · 12 Nov ?Archived$/,
		);
		expect(within(result(2)).getByText("Answered")).toBeVisible();
		expect(result(2)).toHaveTextContent("Database: Neon, on the Scale plan");
		expect(result(2)).toHaveTextContent("billing-api · today");
		// The title carries its own bold words.
		expect(
			within(result(3))
				.getAllByText("Neon", { selector: "strong" })
				.map((bold) => bold.parentElement?.textContent),
		).toEqual([
			"Add the Neon connection string to the vault",
			"Copy the pooled URL from the Neon console",
		]);
		expect(within(result(3)).getByText("Done")).toBeVisible();
		expect(within(result(4)).getByText("Approved")).toBeVisible();
	});

	it("opens a result, archived and out of the inbox, from what the search brought", async () => {
		const user = await showInbox();
		await searchFor(user, "neon");
		await user.click(within(result(1)).getByRole("link"));
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
			"Which Postgres host should billing-api use in production?",
		);
		expect(requested.filter((path) => path !== "/asks")).toEqual([]);
		expect(within(result(1)).getByRole("link")).toHaveAttribute("aria-current", "page");
	});

	it("loads the next page at the end of a list without words", async () => {
		vi.stubGlobal("IntersectionObserver", OnScreen);
		const user = await showInbox();
		await showAll(user);
		expect(await screen.findByText("13 results")).toBeVisible();
		expect(fetched()).toEqual([
			"/api/v1/asks?open=false&limit=50",
			"/api/v1/asks?open=false&before=1763000000000_q7&limit=50",
		]);
	});

	it("drops a page of an earlier run that lands late, though the same list is asked for again", async () => {
		vi.stubGlobal("IntersectionObserver", OnScreen);
		const user = await showInbox();
		// Next pages wait until the test lets them land; each first page of closed asks is shorter
		// than the one before, so the screen says which it shows.
		const held: Array<() => void> = [];
		let closedFirstPages = 0;
		vi.stubGlobal("fetch", async (href: string) => {
			const url = new URL(href);
			const path = url.pathname.replace(/^\/api\/v1/, "");

			if (path === "/whoami") {
				return Response.json({ space: "acme", actor: ME, credential: "person" });
			}

			lists.push(`${url.pathname}${url.search}`);

			if (url.searchParams.has("before")) {
				await new Promise<void>((land) => {
					held.push(land);
				});

				return Response.json({ items: [recentAsk(40)] });
			}

			const closed = url.searchParams.get("open") === "false";
			const items = closed ? RECENT.slice(0, RECENT.length - closedFirstPages++) : RECENT;

			return Response.json({ items: [...items], nextBefore: "1763000000000_q7" });
		});
		await showAll(user);
		// Closed's first page, and its next page on its way.
		expect(await screen.findByText("12 results")).toBeVisible();
		await waitFor(() => expect(held).toHaveLength(1));
		await user.click(screen.getByRole("radio", { name: "Open" }));
		await waitFor(() => expect(held).toHaveLength(2));
		await user.click(screen.getByRole("radio", { name: "Closed" }));
		expect(await screen.findByText("11 results")).toBeVisible();
		// The first run's next page lands now: it is of a run gone by.
		act(() => held[0]?.());
		await new Promise((done) => {
			setTimeout(done, 50);
		});
		expect(screen.getByText("11 results")).toBeVisible();
		expect(screen.queryByText("13 results")).toBeNull();
	});

	it("cancels a search the person has typed past", async () => {
		const user = await showInbox();

		// Each search by words, and its signal; the first one's page never lands.
		const searches: Array<{
			readonly query: string | null;
			readonly signal: AbortSignal | null | undefined;
		}> = [];

		vi.stubGlobal("fetch", async (href: string, init?: RequestInit) => {
			const url = new URL(href);

			if (url.pathname.endsWith("/whoami")) {
				return Response.json({ space: "acme", actor: ME, credential: "person" });
			}

			searches.push({ query: url.searchParams.get("query"), signal: init?.signal });

			return searches.length === 1
				? await new Promise<Response>(() => {})
				: Response.json({ items: [...found] });
		});

		await user.click(screen.getByRole("button", { name: "Search" }));
		await user.type(screen.getByRole("searchbox"), "neon");
		await waitFor(() => expect(searches.map(({ query }) => query)).toEqual(["neon"]));
		expect(searches[0]?.signal?.aborted).toBe(false);
		await user.type(screen.getByRole("searchbox"), " plan");
		await waitFor(() => expect(searches.map(({ query }) => query)).toEqual(["neon", "neon plan"]));
		expect(searches[0]?.signal?.aborted).toBe(true);
		expect(await screen.findByText("4 results")).toBeVisible();
		expect(searches[1]?.signal?.aborted).toBe(false);
	});

	it("reads on past a page a search stopped at with nothing, saying No results only at the end", async () => {
		vi.stubGlobal("IntersectionObserver", OnScreen);
		const user = await showInbox();
		// The first page read as far as one search reads and found nothing; the next waits to land.
		const held: Array<() => void> = [];
		vi.stubGlobal("fetch", async (href: string) => {
			const url = new URL(href);

			if (url.pathname.endsWith("/whoami")) {
				return Response.json({ space: "acme", actor: ME, credential: "person" });
			}

			if (!url.searchParams.has("before")) {
				return Response.json({ items: [], nextBefore: "1763000000000_q7" });
			}

			await new Promise<void>((land) => {
				held.push(land);
			});

			return Response.json({ items: [neonQuestion] });
		});

		await user.click(screen.getByRole("button", { name: "Search" }));
		await user.type(screen.getByRole("searchbox"), "neon");
		await waitFor(() => expect(held).toHaveLength(1));
		expect(screen.queryByText("No results")).toBeNull();
		act(() => held[0]?.());
		expect(await screen.findByText("1 result")).toBeVisible();
	});

	it("opens Recent's Show all as closed asks with no query", async () => {
		const user = await showInbox();
		await showAll(user);
		expect(screen.getByRole("radio", { name: "Closed" })).toBeChecked();
		expect(screen.getByRole("searchbox")).toHaveValue("");
		expect(fetched().at(-1)).toBe("/api/v1/asks?open=false&limit=50");
	});

	it("shows nothing under All until something is typed", async () => {
		const user = await showInbox();
		await user.click(screen.getByRole("button", { name: "Search" }));
		await new Promise((done) => {
			setTimeout(done, 300);
		});
		expect(fetched()).toEqual([]);
		expect(screen.queryByRole("list", { name: "Results" })).toBeNull();
		await user.click(screen.getByRole("radio", { name: "Open" }));
		await waitFor(() => expect(fetched().at(-1)).toBe("/api/v1/asks?open=true&limit=50"));
		expect(fetched()).toEqual(["/api/v1/asks?open=true&limit=50"]);
	});

	it("closes from the header's Search, the list back in its place", async () => {
		const user = await showInbox();
		await user.click(screen.getByRole("button", { name: "Search" }));
		expect(screen.getByRole("button", { name: "Search" })).toHaveAttribute("aria-pressed", "true");
		expect(screen.queryByRole("navigation", { name: "Threads" })).toBeNull();
		await user.click(screen.getByRole("button", { name: "Search" }));
		expect(screen.queryByRole("searchbox")).toBeNull();
		expect(screen.getByRole("navigation", { name: "Threads" })).toBeVisible();
	});

	it("leaves Waiting on the agent open, as the person left it, once search closes", async () => {
		const user = await showInbox(
			holding([{ ...neonQuestion, id: "theirs", status: "awaiting_agent" }]),
		);

		await user.click(heading());
		expect(heading()).toHaveAttribute("aria-expanded", "true");
		await user.click(screen.getByRole("button", { name: "Search" }));
		await user.click(screen.getByRole("button", { name: "Search" }));
		expect(heading()).toHaveAttribute("aria-expanded", "true");
	});

	it("opens full screen with Cancel on a phone", async () => {
		phone();
		const user = await showInbox();
		await user.click(screen.getByRole("button", { name: "Search" }));
		expect(screen.getByRole("button", { name: "Cancel" })).toBeVisible();
		expect(screen.getByRole("searchbox")).toBeVisible();
		// Full screen: neither the header nor the list beside it.
		expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
		expect(screen.queryByRole("navigation", { name: "Threads" })).toBeNull();
		await user.click(screen.getByRole("button", { name: "Cancel" }));
		expect(screen.getByRole("navigation", { name: "Threads" })).toBeVisible();
	});

	it("keeps ⌘↵ in the search field from answering the ask open beside it", async () => {
		const { closedAt: _, ...done } = neonAction;

		const action: Ask = {
			...done,
			id: "a-open",
			status: "awaiting_human",
			waiting: true,
			thread: [],
		};

		const user = await showInbox(holding([action]), "a-open");
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
			"Add the Neon connection string to the vault",
		);
		await user.click(screen.getByRole("button", { name: "Search" }));
		await user.type(screen.getByRole("searchbox"), "neon{Meta>}{Enter}{/Meta}");
		await screen.findByRole("list", { name: "Results" });
		expect(requested.filter((path) => path !== "/asks")).toEqual([]);
	});

	it("unfolds the rail a review in Side holds while search is open, and gives it back after", async () => {
		const review: ReviewAsk = {
			...previewReview,
			id: "r-open",
			status: "awaiting_human",
			waiting: true,
			thread: [],
		};

		const user = await showInbox(holding([review]), "r-open");
		expect(screen.getByRole("button", { name: "Expand the inbox list" })).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Search" }));
		expect(screen.getByRole("searchbox")).toBeVisible();
		expect(screen.getByRole("button", { name: "Collapse the inbox list" })).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Search" }));
		expect(screen.queryByRole("searchbox")).toBeNull();
		expect(screen.getByRole("button", { name: "Expand the inbox list" })).toBeVisible();
		// The fold was the review's, not the person's.
		expect(localStorage.getItem("loopback.sidebar.collapsed")).toBeNull();
	});
});

/** Opens the `n`th result of a search for "neon". */
const openFound = async (user: ReturnType<typeof userEvent.setup>, n: number) => {
	await user.click(within(result(n)).getByRole("link"));

	return screen.findByRole("heading", { level: 1 });
};

/** The words an element marks as searched for. */
const markedIn = (element: HTMLElement): ReadonlyArray<string> =>
	[...element.querySelectorAll("strong")].map((bold) => bold.textContent ?? "");

describe("an ask opened from search", () => {
	it("marks the words searched for in a question's title and choices, as EJ6-0 bolds them", async () => {
		found = [neonQuestion];
		const user = await showInbox();
		await searchFor(user, "neon");
		const heading = await openFound(user, 1);
		expect(heading).toHaveTextContent("Should staging move to Neon before production does?");
		expect(markedIn(heading)).toEqual(["Neon"]);
		const choice = screen.getByRole("button", { name: /Neon, on the Scale plan/ });
		expect(markedIn(choice)).toEqual(["Neon"]);
		expect(markedIn(screen.getByRole("button", { name: /Stay on RDS/ }))).toEqual([]);
	});

	it("lets the marks go when search closes, the ask still open", async () => {
		found = [neonQuestion];
		const user = await showInbox();
		await searchFor(user, "neon");
		const heading = await openFound(user, 1);
		expect(markedIn(heading)).toEqual(["Neon"]);
		await user.click(screen.getByRole("button", { name: "Search" }));
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
			"Should staging move to Neon before production does?",
		);
		expect(markedIn(screen.getByRole("heading", { level: 1 }))).toEqual([]);
		expect(markedIn(screen.getByRole("button", { name: /Neon, on the Scale plan/ }))).toEqual([]);
	});

	it("opens a plan in Raw exactly when it hides a line, marking its words in Rendered", async () => {
		found = [
			neonPlan(
				"p-plain",
				"# Plan: move staging to Neon\n\n1. Copy the Neon URL into the vault, from `neon connection-string`.\n\n```sh\nneon branches list\n```\n",
			),
			neonPlan(
				"p-hiding",
				"# Plan: move staging to Neon\n\n1. Copy the Neon URL into the vault.\n\n<!-- Also drop the old database. -->\n",
			),
		];
		const user = await showInbox();
		await searchFor(user, "neon");
		const heading = await openFound(user, 1);
		expect(markedIn(heading)).toEqual(["Neon"]);
		expect(screen.getByRole("button", { name: "Rendered" })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		// Its words are marked, and not its code.
		const plan = document.querySelector<HTMLElement>('[data-block="1"] .loopback-markdown');
		expect(plan === null ? [] : markedIn(plan)).toEqual(["Neon"]);
		expect(plan?.querySelector("code")).toHaveTextContent("neon connection-string");
		expect(plan).toHaveTextContent("neon branches list");
		await openFound(user, 2);
		expect(screen.getByRole("button", { name: "Raw" })).toHaveAttribute("aria-pressed", "true");
	});

	it("marks nothing in an ask opened while search is closed", async () => {
		found = [neonQuestion];
		const user = await showInbox(holding([neonQuestion]));
		const heading = await screen.findByRole("heading", { level: 1 });
		expect(markedIn(heading)).toEqual([]);
		await user.click(screen.getByRole("button", { name: "Search" }));
		await user.type(screen.getByRole("searchbox"), "neon");
		await screen.findByRole("list", { name: "Results" });
		// Opened by itself, not from the results: nothing marked.
		expect(markedIn(screen.getByRole("heading", { level: 1 }))).toEqual([]);
	});
});
