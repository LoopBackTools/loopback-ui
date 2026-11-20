import {
	ApiError,
	type Ask,
	type AskPage,
	type Entry,
	type InboxState,
	type LoopbackApi,
	type ReplyBody,
} from "@loopbacktools/client";
import { needsYou } from "@loopbacktools/inbox";
import { Effect, Stream, SubscriptionRef } from "effect";
import { fixtures as teamFixtures } from "./fixtures.ts";

/** The person signed in to the playground. */
export const ME = { id: "person-1", name: "Sam Rivera" } as const;

/** How long the playground's agent takes to take its turn. */
const AGENT_THINKS = 4_000;

/** What the agent says when it hands an ask back, by what the person's reply asked of it. */
const AGENT_SAYS: Readonly<Record<"follow_up" | "changes_requested" | "cant_do", string>> = {
	follow_up: "Two clients still do: the mobile app's 4.2 release, and the nightly export.",
	changes_requested: "Done. The changes you asked for are in; have another look.",
	cant_do: "Understood. I've found another way: this one needs nothing from you but a check.",
};

/** What the agent says to a question back on an update: about the boards' webhook retries. */
const AGENT_SAYS_ON_AN_UPDATE =
	"No: three customers, one retry each, and each landed on its second attempt.";

/** Questions an agent raises in the playground when told to, in turn. */
const ARRIVALS = [
	"Ship the retry queue behind a flag first?",
	"Keep dead letters for 30 days or for good?",
	"Rename RETRIES to WEBHOOK_RETRIES while we're here?",
] as const;

/** A refusal, as the server words it. */
const refuse = (status: number, code: string, message: string) =>
	Effect.fail(new ApiError({ status, code, message }));

const newestFirst = (a: Ask, b: Ask) => b.createdAt.localeCompare(a.createdAt);
const lastClosedFirst = (a: Ask, b: Ask) => (b.closedAt ?? "").localeCompare(a.closedAt ?? "");

/** How many of the words an ask's text has anywhere in it, matched case-insensitively. */
const matches = (ask: Ask, words: readonly string[]): number => {
	const text = JSON.stringify(ask).toLowerCase();
	return words.filter((word) => text.includes(word)).length;
};

/**
 * A Loopback client held in memory: the inbox starts with the fixtures, and replies move asks along
 * as a server would. An answer, an approval, a done, a read or a dismissal closes its ask; asking
 * back, asking for changes or saying it can't be done hands it to the agent, which takes its turn a
 * few seconds later and hands it back, with a message: on an update as on any other kind. Snoozing,
 * archiving and search work on what it holds. `raise` has an agent ask something new, as one would
 * while the person is elsewhere: what the tab's count and notifications are for. `files` are the
 * uploads it holds, each the path the playground serves it at, by its upload id.
 */
export const playgroundClient = (
	fixtures: () => { readonly open: Ask[]; readonly recent: Ask[] } = teamFixtures,
	files: Readonly<Record<string, string>> = {},
): {
	readonly client: LoopbackApi;
	readonly raise: (afterSeconds?: number) => void;
	/** How many asks need the person now, as Your turn counts them, and each time that changes. */
	readonly waiting: () => number;
	readonly onChange: (listener: () => void) => () => void;
} => {
	const { open, recent } = fixtures();
	/** Every ask, archived ones too: what `ask` and search read. */
	const asks = new Map<string, Ask>([...open, ...recent].map((ask) => [ask.id, ask]));

	/** The inbox as the person sees it: open asks, and closed ones they haven't archived. */
	const inboxOf = (): InboxState => {
		const all = [...asks.values()];
		return {
			status: "live",
			open: all.filter((ask) => ask.status !== "closed").toSorted(newestFirst),
			recent: all
				.filter((ask) => ask.status === "closed" && ask.archivedAt === undefined)
				.toSorted(lastClosedFirst),
		};
	};
	const state = Effect.runSync(SubscriptionRef.make(inboxOf()));

	const put = (ask: Ask): Ask => {
		asks.set(ask.id, ask);
		Effect.runSync(SubscriptionRef.set(state, inboxOf()));
		return ask;
	};

	const found = (id: string) =>
		Effect.suspend(() => {
			const ask = asks.get(id);
			return ask === undefined ? refuse(404, "not_found", `No ask ${id}.`) : Effect.succeed(ask);
		});

	/** The agent takes its turn on an ask it holds, and hands it back with a message. */
	const agentAnswers = (id: string, message: string) =>
		setTimeout(() => {
			const ask = asks.get(id);
			if (ask === undefined || ask.kind === "unknown" || ask.status !== "awaiting_agent") return;
			const at = new Date().toISOString();
			const entry: Entry = { author: "agent", message, at };
			put({
				...ask,
				status: "awaiting_human",
				waiting: true,
				updatedAt: at,
				thread: [...ask.thread, entry],
			});
		}, AGENT_THINKS);

	const reply = (id: string, body: ReplyBody) =>
		Effect.flatMap(found(id), (ask) => {
			if (ask.kind === "unknown") {
				return refuse(422, "reply.invalid", "This ask can't be answered.");
			}
			if (ask.status === "closed") {
				return refuse(409, "ask.closed", "This ask has already been answered.");
			}
			if (ask.status === "awaiting_agent") {
				return refuse(409, "ask.agent_turn", "The agent owes an answer before you can reply.");
			}
			if ("version" in body && body.version !== ask.version) {
				return refuse(
					409,
					"ask.changed",
					"This ask changed while you were answering. Read it again and answer what it asks now.",
				);
			}
			const at = new Date().toISOString();
			const entry: Entry = { author: "human", reply: body, at, by: ME };
			const handed =
				body.outcome === "follow_up" ||
				body.outcome === "changes_requested" ||
				body.outcome === "cant_do";
			const next = put({
				...ask,
				status: handed ? "awaiting_agent" : "closed",
				waiting: false,
				updatedAt: at,
				thread: [...ask.thread, entry],
				...(handed ? {} : { closedAt: at }),
			});
			if (handed) {
				agentAnswers(
					id,
					ask.kind === "update" && body.outcome === "follow_up"
						? AGENT_SAYS_ON_AN_UPDATE
						: AGENT_SAYS[body.outcome],
				);
			}
			return Effect.succeed(next);
		});

	/**
	 * A page of `items` after the cursor `before`, the id of the last ask of the page before, and
	 * where the next carries on while more are left.
	 */
	const pageOf = (items: readonly Ask[], before: string | undefined, limit = 50): AskPage => {
		const from = before === undefined ? 0 : items.findIndex((ask) => ask.id === before) + 1;
		const page = items.slice(from, from + limit);
		const last = page.at(-1);
		return from + limit < items.length && last !== undefined
			? { items: page, nextBefore: last.id }
			: { items: page };
	};

	const list: LoopbackApi["list"] = (page = {}) =>
		Effect.sync((): AskPage => {
			const all = [...asks.values()];
			const { query, project, open: wantOpen, before, limit } = page;
			const words = (query ?? "")
				.toLowerCase()
				.split(/\s+/)
				.filter((word) => word !== "");
			if (words.length === 0 && project === undefined) {
				// Without words or a project, one of the inbox's lists, a page at a time.
				return pageOf(wantOpen === true ? inboxOf().open : inboxOf().recent, before, limit);
			}
			const items = all
				.filter(
					(ask) =>
						(project === undefined || ask.project === project) &&
						(wantOpen === undefined || (ask.status !== "closed") === wantOpen) &&
						(words.length === 0 || matches(ask, words) > 0),
				)
				.toSorted(
					(a, b) => matches(b, words) - matches(a, words) || b.updatedAt.localeCompare(a.updatedAt),
				);
			// A search by words comes in one page, as the server's does; a project's asks without words
			// come a page at a time.
			return words.length > 0 ? { items } : pageOf(items, before, limit);
		});

	const snooze = (id: string, until: string) =>
		Effect.flatMap(found(id), (ask) => {
			if (ask.status === "closed") {
				return refuse(409, "ask.closed", "Only an open ask can be snoozed.");
			}
			if (!(Date.parse(until) > Date.now())) {
				return refuse(422, "snooze.invalid", "Snooze it until a time in the future.");
			}
			return Effect.succeed(put({ ...ask, snoozedUntil: new Date(until).toISOString() }));
		});

	const wake = (id: string) =>
		Effect.map(found(id), (ask) => {
			if (ask.snoozedUntil === undefined) return ask;
			const { snoozedUntil: _, ...awake } = ask;
			return put(awake as Ask);
		});

	const archive = (id: string) =>
		Effect.flatMap(found(id), (ask) => {
			if (ask.status !== "closed") {
				return refuse(409, "ask.open", "Only a closed ask can be archived.");
			}
			if (ask.archivedAt !== undefined) return Effect.succeed(ask);
			return Effect.succeed(put({ ...ask, archivedAt: new Date().toISOString() }));
		});

	const unarchive = (id: string) =>
		Effect.map(found(id), (ask) => {
			if (ask.archivedAt === undefined) return ask;
			const { archivedAt: _, ...kept } = ask;
			return put(kept as Ask);
		});

	let raised = 0;
	const raise = (afterSeconds = 0) =>
		void setTimeout(() => {
			const at = new Date().toISOString();
			const question = ARRIVALS[raised % ARRIVALS.length] ?? ARRIVALS[0];
			raised++;
			put({
				id: `q-arrival-${raised}`,
				kind: "question",
				status: "awaiting_human",
				version: 1,
				waiting: true,
				project: "billing-api",
				client: "claude-code 2.0.31",
				thread: [],
				createdAt: at,
				updatedAt: at,
				prompt: { questions: [{ question, options: [{ label: "Yes" }, { label: "No" }] }] },
			});
		}, afterSeconds * 1000);

	const client: LoopbackApi = {
		whoami: Effect.succeed({ space: "playground", actor: ME }),
		snapshot: Effect.sync(() => {
			const { open: o, recent: r } = inboxOf();
			return { open: [...o], recent: [...r] };
		}),
		ask: (id) => found(id),
		list,
		reply,
		snooze,
		wake,
		archive,
		unarchive,
		file: (uploadId) => {
			const path = files[uploadId];
			if (path === undefined) return refuse(404, "not_found", `No upload ${uploadId}.`);
			return Effect.tryPromise({
				try: async () => (await fetch(path)).blob(),
				catch: () =>
					new ApiError({ status: 0, code: "unreachable", message: `${path} didn't load.` }),
			});
		},
		agentSignIn: Effect.succeed("token"),
		events: Stream.empty,
		inbox: SubscriptionRef.changes(state),
		update: Stream.make("none" as const).pipe(Stream.concat(Stream.never)),
	};
	const waiting = () => inboxOf().open.filter((ask) => needsYou(ask, Date.now())).length;
	const listeners = new Set<() => void>();
	const onChange = (listener: () => void) => {
		listeners.add(listener);
		return () => listeners.delete(listener);
	};
	Effect.runFork(
		Stream.runForEach(SubscriptionRef.changes(state), () =>
			Effect.sync(() => {
				for (const listener of listeners) listener();
			}),
		),
	);
	return { client, raise, waiting, onChange };
};
