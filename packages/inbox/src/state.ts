import { initialInbox, PAGE_SIZE } from "@loopbacktools/client";
import type { ApiError, AskRef, InboxState, LoopbackApi } from "@loopbacktools/client";
import { Duration, Effect, Option, Schedule, Stream } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";

/** The client the inbox reads and answers through: revision 6's, with the pages of its lists. */
export type InboxClient = LoopbackApi;

/**
 * Everything here is kept per client, so a host that switches the inbox to another space, by
 * handing over another client, starts afresh, and what the last one held is released.
 */

/** How many asks a list's first page holds: fewer, with more to come, and the list came back short. */
const PAGE = PAGE_SIZE;

/** One of the inbox's lists, as the client's `more` names it. */
export type List = "open" | "recent";

/** How a page that fails is tried again before the list says so: twice more, half a second apart. */
const AGAIN = { schedule: Schedule.spaced("500 millis"), times: 2 };

/**
 * Which of a client's lists have a page that didn't load, after its tries: what the list says, with
 * Try again. Kept while anything is in the inbox, as the inbox's own pages are.
 */
export const unloadedAtom = Atom.family((_client: InboxClient) =>
	Atom.keepAlive(Atom.make<Unloaded>({ open: false, recent: false })),
);

/** Whether each list has a page that didn't load. */
export type Unloaded = { readonly [list in List]: boolean };

/**
 * Loads the next page of the inbox's lists wherever the inbox carries on from a place no page is
 * loading from. The open list is followed to its end, whatever the length of its first page: every
 * open ask counts, in "Needs you", the tab's title and what wakes from a snooze. Recent loads its next
 * page only while it came back short, as a page the server cut short, past asks the person archived
 * or a scan's bound, or a merge of the two feeds that stopped early, would leave it; Show all
 * searches the rest. The client's `more` carries on until a page's worth has come or the list ends,
 * and the inbox then carries on from further along.
 *
 * A snapshot, which the server sends first on every socket it opens (a reconnect, a deploy), lets go
 * of every page loaded before it, so the inbox carries on from its first page's place again: that
 * place is loaded again, as nothing is loading from it any more. A place is never asked for twice at
 * once (`loading`), nor again until the list has carried on from somewhere else (`asked`): a page
 * whose cursor doesn't advance, a server's fault, leaves the list carrying on from where it was, and
 * would otherwise be asked for without end. A page that fails is tried again (`AGAIN`); one that
 * still fails is `told`, and left for the inbox's next change, or the person's Try again, to ask for
 * afresh.
 */
const fillShort = (
	client: InboxClient,
	state: InboxState,
	{ loading, asked }: Places,
	told: (list: List, unloaded: boolean) => void,
): Effect.Effect<void> =>
	Effect.forEach(
		["open", "recent"] as const,
		(list) => {
			const before = state.more?.[list];
			const place = `${list} ${before}`;
			const wanted = list === "open" || state[list].length < PAGE;

			// The list carries on from elsewhere now, as after a page that advanced it: the place it was
			// asked from may be asked from again, as after a snapshot that lets the pages go.
			if (asked.get(list) !== place) {
				asked.delete(list);
			}

			if (before === undefined || !wanted || loading.has(place) || asked.has(list)) {
				return Effect.void;
			}

			loading.add(place);
			asked.set(list, place);

			return Effect.asVoid(
				Effect.forkChild(
					client.more(list).pipe(
						Effect.retry(AGAIN),
						Effect.match({
							onSuccess: () => told(list, false),
							onFailure: () => {
								// Asked for again on the inbox's next change.
								if (asked.get(list) === place) {
									asked.delete(list);
								}

								told(list, true);
							},
						}),
						Effect.ensuring(Effect.sync(() => loading.delete(place))),
					),
				),
			);
		},
		{ discard: true },
	);

/**
 * The places of the inbox's lists a page is loading from, and the place each list was last asked to
 * carry on from, while it still carries on from there.
 */
interface Places {
	readonly loading: Set<string>;
	readonly asked: Map<List, string>;
}

/** How an inbox is followed. */
interface Followed {
	/**
	 * Whether the page follows it again by itself (`useFollowAgainOnReturn`), where nobody pressed for
	 * it: one that had stopped goes on saying so until it is live.
	 */
	readonly quietly: boolean;
}

/** How a client's inbox is followed now: each one set follows it again, from nothing. */
export const followedAtom = Atom.family((_: InboxClient) =>
	Atom.make<Followed>({ quietly: false }),
);

/**
 * An inbox followed again after it stopped, as it shows until news comes: what it held then, for the
 * client follows it from nothing. It reads as reconnecting until it is live, or as stopped still where
 * it is followed `quietly`, and stopped where it is refused again. One that held nothing starts as any
 * inbox does, unless it is followed quietly.
 */
const carriedOn = (
	was: InboxState | undefined,
	{ quietly }: Followed,
): ((state: InboxState) => InboxState) => {
	let held =
		was?.status === "stopped" && (quietly || was.open.length + was.recent.length > 0)
			? was
			: undefined;

	return (state) => {
		if (held === undefined || state.status === "live") {
			held = undefined;

			return state;
		}

		const { refusal: _, ...kept } = held;

		if (state.status === "stopped") {
			return { ...state, ...kept, status: "stopped" };
		}

		return quietly ? held : { ...kept, status: "reconnecting" };
	};
};

/** The inbox a client opens, followed live while anything renders it, its lists filled. */
export const inboxAtom = Atom.family((client: InboxClient) =>
	Atom.make(
		(get) => {
			const how = get(followedAtom(client));

			const was = get
				.self<AsyncResult.AsyncResult<InboxState, ApiError>>()
				.pipe(Option.flatMap(AsyncResult.value), Option.getOrUndefined);

			const places: Places = { loading: new Set(), asked: new Map() };

			const told = (list: List, unloaded: boolean) => {
				const was = get.once(unloadedAtom(client));

				if (was[list] !== unloaded) {
					get.set(unloadedAtom(client), { ...was, [list]: unloaded });
				}
			};

			return client.inbox.pipe(
				Stream.tap((state) => fillShort(client, state, places, told)),
				Stream.map(carriedOn(was, how)),
			);
		},
		{ initialValue: initialInbox },
	),
);

/** Whether Loopback has been updated under the page a client is in. */
export const updateAtom = Atom.family((client: InboxClient) =>
	Atom.make(() => client.update, { initialValue: "none" as const }),
);

/** How a whoami is asked again: from half a second, doubling, give or take a little each time. */
const AGAIN_WHOAMI = Schedule.exponential("500 millis").pipe(Schedule.jittered);

/**
 * The longest a whoami backs off to while Loopback says its core is on its way and sends no
 * `Retry-After`.
 */
const LATER_AT_MOST = Duration.seconds(10);

/**
 * The soonest a whoami is asked again as a `Retry-After` says: half a second, the backoff's first
 * step, so one asking for no wait at all, as a date already past does, never has it asked at once,
 * over and over. The client takes a `Retry-After` to ask for a minute at most.
 */
const RETRY_AFTER_AT_LEAST = Duration.millis(500);

/** Loopback is making or updating the core that answers, and asks to be asked again soon. */
const later = (error: ApiError): boolean => error.code === "core.retry_later";

/**
 * How a whoami is asked again while Loopback says its core is on its way: after as long as the
 * refusal's `Retry-After` asks (`retryAfter`), at least half a second, and where it sends none, as
 * any whoami backs off, to at most 10 seconds apart.
 */
const AGAIN_LATER = AGAIN_WHOAMI.pipe(
	Schedule.modifyDelay(({ input, duration }: Schedule.Metadata<Duration.Duration, ApiError>) =>
		Effect.succeed(
			input.retryAfter === undefined
				? Duration.min(duration, LATER_AT_MOST)
				: Duration.max(Duration.millis(input.retryAfter), RETRY_AFTER_AT_LEAST),
		),
	),
);

/**
 * Who a client is signed in as, and with what kind of credential, once Loopback says. While Loopback
 * says its core is on its way (`core.retry_later`), it is asked again for as long as the page holds
 * it, as long after each refusal as its `Retry-After` asks, and where it sends none, backing off as
 * any whoami does to at most 10 seconds apart (`AGAIN_LATER`), so the inbox opens as soon as the core
 * answers. A whoami that never reached Loopback, or met it failing otherwise, is asked again a few
 * times, backing off; one refused for any other reason, or still failing after that, stays a
 * failure, which the page shows: it never reads as no one, nor as anyone.
 */
export const whoamiAtom = Atom.family((client: InboxClient) =>
	Atom.make(
		client.whoami.pipe(
			Effect.retry({ while: later, schedule: AGAIN_LATER }),
			Effect.retry({
				while: (error) => !later(error) && (error.status === 0 || error.status >= 500),
				schedule: AGAIN_WHOAMI,
				times: 5,
			}),
		),
	),
);

/**
 * A client's workspace's groups, by name, with the people in each: what the Share control offers and
 * names an ask's groups by, and what the app's Groups pages list. One read for all of them, held
 * while anything shows it, and read again as the Share menu opens and after every change to the
 * groups (`useGroupsAgain`), so nothing shows the list from before a change.
 */
export const groupsAtom = Atom.family((client: InboxClient) => Atom.make(client.groups));

/**
 * Everyone a client's workspace lists: none on a deployment whose gate names no one up front, which
 * therefore has no one to put in a group or share with. One read for the Share control and the app's
 * Groups pages alike, read again as the Share menu opens and as it sends a share, so someone removed
 * since is neither offered nor sent.
 */
export const peopleAtom = Atom.family((client: InboxClient) => Atom.make(client.people));

/** An upload, by its id, and the ask that shows it, whose owner's store holds it. */
type Shown = (
	uploadId: string,
	shownBy: AskRef,
) => Atom.Atom<AsyncResult.AsyncResult<string, ApiError>>;

/** Each client's uploads, held for as long as the client is. */
const uploads = new WeakMap<InboxClient, Shown>();

/**
 * An upload as `fileAtom` keeps it: its id, and the owner and id of the ask that shows it. Compared
 * by what it holds, as `Atom.family` compares its keys, so the same upload shown by the same ask is
 * one atom however often it is asked for.
 */
interface Upload {
	readonly uploadId: string;
	readonly owner: string;
	readonly id: string;
}

/**
 * An uploaded file as an object URL, released when nothing shows it any more, its download called off
 * then if Loopback has yet to answer it: an image, a choice's picture or a video alike. Each is read
 * from the store of the ask that shows it, so it is kept by both: the same upload id in two people's
 * asks is two uploads. A client's uploads are held for as long as the client is, not weakly as
 * `Atom.family` holds what it makes: a family of families would lose its inner one to the next
 * collection, and the next render would load every image again, drawing a new one in its place.
 */
export const fileAtom = (client: InboxClient): Shown => {
	const held = uploads.get(client);

	if (held !== undefined) {
		return held;
	}

	const family = Atom.family(({ uploadId, owner, id }: Upload) => {
		// Only making the URL is held from interruption, as `acquireRelease` holds what it acquires, so a
		// URL made is always revoked; the download is not, and nothing showing the file calls it off.
		return Atom.make(
			Effect.flatMap(client.file(uploadId, { id, owner }), (blob) =>
				Effect.acquireRelease(
					Effect.sync(() => URL.createObjectURL(blob)),
					(url) => Effect.sync(() => URL.revokeObjectURL(url)),
				),
			),
		);
	});

	const shown: Shown = (uploadId, { owner, id }) => family({ uploadId, owner, id });
	uploads.set(client, shown);

	return shown;
};
