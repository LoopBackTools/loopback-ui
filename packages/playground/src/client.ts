import {
	ApiError,
	type Ask,
	type Entry,
	type InboxState,
	type LoopbackApi,
	type ReplyBody,
} from "@loopbacktools/client";
import { Effect, Stream, SubscriptionRef } from "effect";
import { fixtures } from "./fixtures.ts";

/** The person signed in to the playground. */
export const ME = { id: "person-1", name: "Sam Rivera" } as const;

/** How long the playground's agent takes to answer a question asked back. */
const AGENT_THINKS = 4_000;

/**
 * A Loopback client held in memory: the inbox starts with the fixtures, and replies move asks along
 * as a server would. An ask answered closes; one asked back waits on the agent, which answers a
 * few seconds later and hands it back.
 */
export const playgroundClient = (): LoopbackApi => {
	const { open, recent } = fixtures();
	const state = Effect.runSync(SubscriptionRef.make<InboxState>({ status: "live", open, recent }));

	const change = (update: (current: InboxState) => InboxState) =>
		Effect.runSync(SubscriptionRef.update(state, update));

	const replace = (current: InboxState, ask: Ask): InboxState =>
		ask.status === "closed"
			? {
					...current,
					open: current.open.filter((each) => each.id !== ask.id),
					recent: [ask, ...current.recent.filter((each) => each.id !== ask.id)],
				}
			: { ...current, open: current.open.map((each) => (each.id === ask.id ? ask : each)) };

	const agentAnswers = (id: string) =>
		setTimeout(() => {
			change((current) => {
				const ask = current.open.find((each) => each.id === id);
				if (ask === undefined || ask.kind === "unknown" || ask.status !== "awaiting_agent") {
					return current;
				}
				const at = new Date().toISOString();
				const entry: Entry = {
					author: "agent",
					answer: "Two clients still do: the mobile app's 4.2 release, and the nightly export.",
					at,
				};
				return replace(current, {
					...ask,
					status: "awaiting_human",
					waiting: true,
					updatedAt: at,
					thread: [...ask.thread, entry],
				} as Ask);
			});
		}, AGENT_THINKS);

	const reply = (id: string, body: ReplyBody) =>
		Effect.suspend(() => {
			const current = Effect.runSync(SubscriptionRef.get(state));
			const ask = current.open.find((each) => each.id === id);
			if (ask === undefined || ask.kind === "unknown") {
				return Effect.fail(
					new ApiError({ status: 404, code: "not_found", message: "No such open ask" }),
				);
			}
			const at = new Date().toISOString();
			const entry: Entry = { author: "human", reply: body, at, by: ME };
			const waitsOnAgent = body.outcome === "follow_up" || body.outcome === "responded";
			const next = {
				...ask,
				status: waitsOnAgent ? "awaiting_agent" : "closed",
				waiting: false,
				updatedAt: at,
				thread: [...ask.thread, entry],
				...(waitsOnAgent ? {} : { closedAt: at }),
			} as Ask;
			change((now) => replace(now, next));
			if (body.outcome === "follow_up") agentAnswers(id);
			return Effect.succeed(next);
		});

	return {
		whoami: Effect.succeed({ space: "playground", actor: ME }),
		snapshot: Effect.map(SubscriptionRef.get(state), ({ open: o, recent: r }) => ({
			open: o,
			recent: r,
		})) as LoopbackApi["snapshot"],
		ask: (id) =>
			Effect.flatMap(SubscriptionRef.get(state), (current) => {
				const found = [...current.open, ...current.recent].find((each) => each.id === id);
				return found === undefined
					? Effect.fail(new ApiError({ status: 404, code: "not_found", message: "No such ask" }))
					: Effect.succeed(found);
			}),
		history: () => Effect.succeed({ asks: [] }) as unknown as ReturnType<LoopbackApi["history"]>,
		reply,
		file: () =>
			Effect.fail(
				new ApiError({ status: 404, code: "not_found", message: "The playground has no files" }),
			),
		agentSignIn: Effect.succeed("token"),
		events: Stream.empty,
		inbox: SubscriptionRef.changes(state),
		update: Stream.make("none" as const).pipe(Stream.concat(Stream.never)),
	};
};
