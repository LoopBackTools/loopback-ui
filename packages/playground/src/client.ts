import {
	ApiError,
	askKey,
	cursorOf,
	foldNotes,
	isNewer,
	PAGE_SIZE,
	positionOf,
	problem,
} from "@loopbacktools/client";
import type {
	Actor,
	Ask,
	AskPage,
	AskRef,
	Audience,
	Change,
	ClientFrame,
	Edited,
	Entry,
	Group,
	InboxState,
	List,
	Peer,
	PersonSettings,
	Position,
	ReplyBody,
	RoomConnection,
	RoomOptions,
	RoomState,
	ServerFrame,
	SourceAt,
} from "@loopbacktools/client";
import { askPosition } from "@loopbacktools/contract";
import { needsMe } from "@loopbacktools/inbox";
import type { InboxClient } from "@loopbacktools/inbox";
import { Effect, Stream, SubscriptionRef } from "effect";
import type { Types } from "effect";
import { changeOf, ME, OWN, fixtures as teamFixtures } from "./fixtures.ts";
import type { Fixtures, RoomScript } from "./fixtures.ts";

/** How long a sign-in counts as recent, for a change that needs one: changing who may answer an ask. */
const FRESH = 10 * 60_000;

/** Until when Sam's sign-in counts as recent: the playground opens signed in long before. */
let freshUntil = 0;

/**
 * Signs Sam in again, as a deployment's way in would once the app's prompt to sign in again is
 * answered: their sign-in counts as recent for ten minutes, in every workspace.
 */
export const signInAgain = (): void => {
	freshUntil = Date.now() + FRESH;
};

/** Whether a hook opened an ask, as the store that holds it knows: a permission prompt, or a plan. */
const hookOpened = (ask: Ask): boolean =>
	(ask.kind === "question" && ask.permission !== undefined) || (ask.kind === "review" && ask.plan);

/** Who may give an ask a final answer under an audience, as the server reads it. */
const decidersOf = (audience: Audience): ReadonlySet<string> =>
	new Set(audience.canDecide ? [...(audience.workspace ? ["w"] : []), ...audience.groups] : []);

/** Whether two audiences let the same people give an ask a final answer. */
const sameDeciders = (before: Audience, after: Audience): boolean => {
	const [was, is] = [decidersOf(before), decidersOf(after)];

	return was.size === is.size && [...was].every((principal) => is.has(principal));
};

/** How long the playground's agent takes to take its turn. */
const AGENT_THINKS = 4000;

/** What the agent says when it hands an ask back, by what the person's reply asked of it. */
const AGENT_SAYS: Readonly<Record<"follow_up" | "changes_requested" | "cant_do", string>> = {
	follow_up: "Two clients still do: the mobile app's 4.2 release, and the nightly export.",
	changes_requested: "Done. The changes you asked for are in; have another look.",
	cant_do: "Understood. I've found another way: this one needs nothing from you but a check.",
};

/**
 * What the agent replies on a comment it leaves as it is, when it hands an ask back with the first
 * comment it owes a move on done and a reply on each of the others.
 */
const AGENT_REPLIES = "I've left this one as it is for now. Say if you still want it changed.";

/** A move the agent makes on one of a review's comments. */
type NoteMove = NonNullable<Extract<Entry, { readonly author: "agent" }>["notes"]>[number];

/**
 * The agent's moves on the comments of `ask` it owes a move on, as the server has it make one on each
 * when it hands back a review, an update or a question: the first done, and a reply on each of the
 * others. None on an action, which takes no comments, or where it owes none.
 */
const movesOn = (ask: Ask): ReadonlyArray<NoteMove> =>
	ask.kind === "review" || ask.kind === "update" || ask.kind === "question"
		? foldNotes(ask.thread).owed.map((id, index) =>
				index === 0 ? { id, done: true } : { id, reply: AGENT_REPLIES },
			)
		: [];

/** What the agent says to a question back on an update: about the boards' webhook retries. */
const AGENT_SAYS_ON_AN_UPDATE =
	"No: three customers, one retry each, and each landed on its second attempt.";

/** Questions an agent raises in the playground when told to, in turn. */
const ARRIVALS = [
	"Ship the retry queue behind a flag first?",
	"Keep dead letters for 30 days or for good?",
	"Rename RETRIES to WEBHOOK_RETRIES while we're here?",
] as const;

/** A refusal, as the server words it, with a code the contract declares. */
const refuse = (status: number, code: Parameters<typeof problem>[0], message: string) =>
	Effect.fail(new ApiError({ status, ...problem(code, message) }));

/** One of the inbox's lists in its order, as the server orders it: newest first by position. */
const inOrder = (asks: ReadonlyArray<Ask>, list: List): Array<Ask> =>
	asks.toSorted((a, b) => {
		const [pa, pb] = [askPosition(a, list), askPosition(b, list)];

		return isNewer(pa, pb) ? -1 : isNewer(pb, pa) ? 1 : 0;
	});

/** How many of the words an ask's text has anywhere in it, matched case-insensitively. */
const matches = (ask: Ask, words: ReadonlyArray<string>): number => {
	const text = JSON.stringify(ask).toLowerCase();

	return words.filter((word) => text.includes(word)).length;
};

/** An ask's words, as a rough index holds them: every run of letters and digits in it. */
const indexed = (ask: Ask): ReadonlyArray<string> =>
	JSON.stringify(ask)
		.toLowerCase()
		.match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * How well each ask matches the words, as FTS5's bm25 ranks what the server's index finds (k1 1.2,
 * b 0.75, every word weighted alike): a word met more often scores higher, in a longer ask lower. So
 * EJ6-0's results come in the board's order.
 */
const ranked = (
	asks: ReadonlyArray<Ask>,
	words: ReadonlyArray<string>,
): ReadonlyMap<Ask, number> => {
	const held = asks.map((ask) => [ask, indexed(ask)] as const);
	const average = held.reduce((sum, [, all]) => sum + all.length, 0) / Math.max(held.length, 1);

	return new Map(
		held.map(([ask, all]) => {
			const score = words.reduce((sum, word) => {
				const often = all.filter((each) => each.startsWith(word)).length;

				return sum + (often * 2.2) / (often + 1.2 * (0.25 + (0.75 * all.length) / average));
			}, 0);

			return [ask, score] as const;
		}),
	);
};

/** How long the playground's room takes to admit the tab, as a socket's round trip would. */
const ROOM_ADMITS = 150;

/** A diagram's document as the room holds it: its source, its rev, and every edit it ordered. */
interface RoomDocument {
	source: string;
	rev: number;
	readonly log: Array<Edited>;
}

/** Applies the room's changes to a source: offsets into the source before them, last first. */
const applied = (source: string, changes: ReadonlyArray<Change>): string =>
	changes
		.toSorted((a, b) => b.from - a.from)
		.reduce((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), source);

/** Where a document is, as the room keys it: a block of a version. */
const keyOf = (at: Pick<SourceAt, "block" | "version">): string => `${at.version}:${at.block}`;

/** The agent in every diagram's room: waiting on the person, with no tone of its own and no edits. */
const AGENT: Peer = {
	id: "agent-claude-code",
	name: "Claude Code",
	kind: "agent",
	tone: 0,
	canEdit: false,
	clients: [],
};

/**
 * A thread's room as the playground holds it, for every ask: it admits the person, orders their
 * edits as the room would (refusing one made on an earlier rev, which the tab makes again), and keeps
 * every edit it ordered, so a tab that joins later, or again, is caught up from where it is. Where the
 * fixtures give the ask a `RoomScript`, the room has those people in it, plays the edits made before
 * the person came the first time a diagram of it is opened, and has them point where the script says.
 */
const playgroundRoom = (
	askOf: (ref: AskRef) => Ask | undefined,
	script: RoomScript | undefined,
) => {
	const documents = new Map<string, RoomDocument>();
	let played = false;
	let connections = 0;

	/** The room's document for a block of a version of the ask, as the agent sent it at first. */
	const documentOf = (ref: AskRef, at: Pick<SourceAt, "block" | "version">) => {
		const held = documents.get(keyOf(at));

		if (held !== undefined) {
			return held;
		}

		const ask = askOf(ref);

		const block =
			ask?.kind === "review" && ask.version === at.version
				? ask.prompt.content[at.block - 1]
				: undefined;

		if (block?.type !== "diagram" || block.syntax !== "mermaid") {
			return undefined;
		}

		const made: RoomDocument = { source: block.source, rev: 0, log: [] };

		documents.set(keyOf(at), made);

		return made;
	};

	/** An edit the room orders: applied to its document, kept, and given to every connection. */
	const order = (
		document: RoomDocument,
		at: Pick<SourceAt, "block" | "version">,
		edit: {
			readonly changes: ReadonlyArray<Change>;
			readonly says: string;
			readonly by: string;
			readonly client: string;
		},
	): Edited => {
		document.source = applied(document.source, edit.changes);
		document.rev += 1;

		const frame: Edited = {
			v: 1,
			t: "edited",
			at: { block: at.block, version: at.version, rev: document.rev },
			changes: [...edit.changes],
			says: edit.says,
			by: edit.by,
			client: edit.client,
		};

		document.log.push(frame);

		return frame;
	};

	/** The script's edits, played once, the first time a tab names a document of the version shown. */
	const play = (ref: AskRef, version: number) => {
		if (played || script === undefined) {
			return;
		}

		played = true;

		for (const edit of script.edits) {
			const at = { block: edit.block ?? 1, version };
			const document = documentOf(ref, at);

			if (document === undefined) {
				continue;
			}

			const changes = edit.changes.flatMap((each) => {
				const change = changeOf(document.source, each);

				return change === undefined ? [] : [change];
			});

			order(document, at, {
				changes,
				says: edit.says,
				by: edit.by.id,
				// The person's own edits were made in another of their tabs.
				client: edit.by.id === ME.id ? "playground-earlier-tab" : `playground-${edit.by.id}`,
			});
		}
	};

	/** Who is in the room: the person on `client`, the script's people, and the agent. */
	const peersOn = (client: string): ReadonlyArray<Peer> => [
		{ id: ME.id, name: ME.name, kind: "person", tone: 1, canEdit: true, clients: [client] },
		...(script?.people ?? []).map((person: Actor, index): Peer => ({
			id: person.id,
			name: person.name ?? person.id,
			kind: "person",
			// Sam is blue, as the boards draw him: the first slot no one else holds.
			tone: index === 0 ? 0 : index + 1,
			canEdit: true,
			clients: [`playground-${person.id}`],
		})),
		AGENT,
	];

	/** Where the script's people point, and what they have selected, at the document's rev now. */
	const pointing = (ref: AskRef, version: number): ReadonlyArray<ServerFrame> =>
		(script?.pointers ?? []).flatMap((pointer): Array<ServerFrame> => {
			const at = { block: pointer.block ?? 1, version };
			const document = documentOf(ref, at);

			if (document === undefined) {
				return [];
			}

			const where = { ...at, rev: document.rev };
			const from = { by: pointer.by.id, client: `playground-${pointer.by.id}` };
			const place = pointer.at;

			return [
				"over" in place
					? {
							v: 1,
							t: "pointer",
							at: where,
							over: { target: place.over, x: place.x, y: place.y },
							...from,
						}
					: { v: 1, t: "pointer", at: where, x: place.x, y: place.y, ...from },
				...(pointer.selected === undefined
					? []
					: [
							{
								v: 1 as const,
								t: "select" as const,
								at: where,
								targets: [...pointer.selected],
								...from,
							},
						]),
			];
		});

	return (thread: AskRef, { revs }: RoomOptions): RoomConnection => {
		const hearing = new Set<(frame: ServerFrame) => void>();
		const watching = new Set<(state: RoomState) => void>();
		let state: RoomState = { status: "connecting" };
		let admitted: string | undefined;
		connections += 1;
		const client = `playground-tab-${connections}`;

		const become = (next: RoomState) => {
			if (state.status === "ended") {
				return;
			}

			state = next;

			for (const watch of watching) {
				watch(next);
			}
		};

		const hear = (frame: ServerFrame) => {
			for (const each of hearing) {
				each(frame);
			}
		};

		/**
		 * Catches each document a hello names up to the room: the script's edits played first, the
		 * first time; then every edit the room ordered past the rev the tab holds; then where the
		 * script's people point.
		 */
		const catchUp = (docs: ReadonlyArray<{ readonly at: SourceAt }>) => {
			for (const { at } of docs) {
				play(thread, at.version);
				const document = documentOf(thread, at);

				for (const frame of document?.log ?? []) {
					if (frame.at.rev > at.rev) {
						hear(frame);
					}
				}
			}

			for (const version of new Set(docs.map(({ at }) => at.version))) {
				for (const frame of pointing(thread, version)) {
					hear(frame);
				}
			}
		};

		const admit = () => {
			if (state.status === "ended") {
				return;
			}

			admitted = client;
			const docs = revs();
			become({ status: "open" });
			hear({ v: 1, t: "admitted", client, you: ME.id, peers: peersOn(client) });
			catchUp(docs);
		};

		const take = (frame: ClientFrame) => {
			switch (frame.t) {
				case "hello":
					catchUp(frame.docs);
					break;
				case "edit": {
					const document = documentOf(thread, frame.at);

					if (document === undefined) {
						hear({ v: 1, t: "refused", at: frame.at, reason: "invalid" });
					} else if (frame.at.rev === document.rev) {
						hear(order(document, frame.at, { ...frame, by: ME.id, client }));
					} else {
						hear({ v: 1, t: "refused", at: frame.at, reason: "behind", rev: document.rev });
					}

					break;
				}

				// The person's pointer and selection reach no one else here.
				case "pointer":
				case "select":
					break;
			}
		};

		setTimeout(admit, ROOM_ADMITS);

		return {
			client: () => admitted,
			you: () => (admitted === undefined ? undefined : ME.id),
			peers: () => (admitted === undefined ? [] : peersOn(client)),
			state: () => state,
			on: (t, fn) => {
				const each = (frame: ServerFrame) => {
					if (frame.t === t) {
						// SAFETY: a frame of type `t` is the frame `fn` takes, as the client's own `on` hands it on.
						// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the union narrows by `t` only where `t` is a literal, which it isn't here
						fn(frame as Extract<ServerFrame, { t: typeof t }>);
					}
				};

				hearing.add(each);

				return () => {
					hearing.delete(each);
				};
			},
			onState: (fn) => {
				watching.add(fn);

				return () => {
					watching.delete(fn);
				};
			},
			send: (frame) => {
				// Taken a moment later, as a socket would carry it: never inside the sender's own call.
				if (admitted !== undefined) {
					queueMicrotask(() => {
						if (state.status === "open") {
							take(frame);
						}
					});
				}
			},
			close: () => {
				admitted = undefined;
				become({ status: "ended", reason: "closed" });
			},
		};
	};
};

/** A playground's client, and what the page asks of it beside a client's own. */
export interface Playground {
	readonly client: InboxClient;
	readonly raise: (afterSeconds?: number) => void;
	/** How many asks need the person now, as "Needs you" counts them, and each time that changes. */
	readonly waiting: () => number;
	readonly onChange: (listener: () => void) => () => void;
	/** Pauses the person's asks until a time, as Loopback does past a plan's limit, or has them carry on. */
	readonly pause: (until: string | null) => void;
	/** Has the agent edit an update in place, its words now `body`, as a live update's change as it is read. */
	readonly edit: (id: string, body: string) => void;
	/** Changes an ask from elsewhere, as its agent does, or somebody it is shared with. */
	readonly change: (id: string, changed: (ask: Ask) => Ask) => void;
}

/**
 * A page of `items`, in their order newest first by where each is `placed`, from past the cursor
 * `before`, and where the next carries on while more are left: the cursor of the last ask it holds,
 * as the server writes one (`cursorOf`). A cursor the server could not have written is refused.
 */
const pageOf = (
	items: ReadonlyArray<Ask>,
	placed: (ask: Ask) => Position,
	before: string | undefined,
	limit = PAGE_SIZE,
) => {
	const stop = before === undefined ? undefined : positionOf(before);

	if (before !== undefined && stop === undefined) {
		return refuse(422, "asks.cursor_invalid", `"${before}" is not a cursor this API wrote.`);
	}

	const past = stop === undefined ? items : items.filter((ask) => isNewer(stop, placed(ask)));
	const page = past.slice(0, limit);
	const last = page.at(-1);

	return Effect.succeed<AskPage>(
		past.length > limit && last !== undefined
			? { items: page, nextBefore: cursorOf(placed(last)) }
			: { items: page },
	);
};

/** Where an ask is in a search's list without words: by the moment it last changed, as the server reads its cursor. */
const changedAt = (ask: Ask): Position => ({ at: Date.parse(ask.updatedAt), id: "" });

/**
 * A Loopback client held in memory: the inbox starts with the fixtures, and replies move asks along
 * as a server would. An answer, an approval, a done, a read or a dismissal closes its ask; asking
 * back, asking for changes or saying it can't be done hands it to the agent, which takes its turn a
 * few seconds later and hands it back, with a message: on an update as on any other kind, and on a
 * review with a move on each comment it owes one on. Snoozing, archiving and search work on what it
 * holds, and so do groups and sharing, Sam being the workspace's owner, its people and groups those
 * the fixtures give. Sharing is refused as the server refuses it: a group the workspace doesn't have,
 * a hook's ask for others to answer, and a change of who may answer while Sam's sign-in isn't recent
 * (`signInAgain`). `raise` has an agent ask something new, as one would while the person is
 * elsewhere: what the tab's count and notifications are for. `files` are the uploads it holds, each
 * the path the playground serves it at, by its upload id.
 */
export const playgroundClient = (
	fixtures: () => Fixtures = teamFixtures,
	files: Readonly<Record<string, string>> = {},
): Playground => {
	const {
		open,
		recent,
		people = [ME],
		groups: listed = [],
		rooms: scripts = new Map<string, RoomScript>(),
	} = fixtures();

	/** Every ask, archived ones too, by its owner and id: what `ask` and search read. */
	const asks = new Map<string, Ask>([...open, ...recent].map((ask) => [askKey(ask), ask]));
	/** Each thread's room, by its ask's key, made as its first part opens it. */
	const rooms = new Map<string, ReturnType<typeof playgroundRoom>>();

	/** Whose asks are paused, and until when, as `pause` last said. */
	let paused: InboxState["paused"] = new Map();

	/** The inbox as the person sees it: open asks, and closed ones they haven't archived. */
	const inboxOf = (): InboxState => {
		const all = [...asks.values()];

		// The lists hold every ask the playground has, so its feed hears of none past where they stop.
		return {
			status: "live",
			open: inOrder(
				all.filter((ask) => ask.status !== "closed"),
				"open",
			),
			recent: inOrder(
				all.filter((ask) => ask.status === "closed" && ask.archivedAt === undefined),
				"recent",
			),
			heard: new Map(),
			paused,
		};
	};

	const state = Effect.runSync(SubscriptionRef.make(inboxOf()));

	const put = (ask: Ask): Ask => {
		asks.set(askKey(ask), ask);
		Effect.runSync(SubscriptionRef.set(state, inboxOf()));

		return ask;
	};

	const found = (ref: AskRef) =>
		Effect.suspend(() => {
			const ask = asks.get(askKey(ref));

			return ask === undefined
				? refuse(404, "not_found", `No ask ${ref.id}.`)
				: Effect.succeed(ask);
		});

	/**
	 * The agent takes its turn on an ask it holds, and hands it back with a message, and on a review
	 * with its moves on the comments it owes one on.
	 */
	const agentAnswers = (ref: AskRef, message: string) =>
		setTimeout(() => {
			const ask = asks.get(askKey(ref));

			if (ask === undefined || ask.kind === "unknown" || ask.status !== "awaiting_agent") {
				return;
			}

			const at = new Date().toISOString();

			const entry: Types.Mutable<Extract<Entry, { readonly author: "agent" }>> = {
				author: "agent",
				message,
				at,
			};

			const notes = movesOn(ask);

			if (notes.length > 0) {
				entry.notes = [...notes];
			}

			put({
				...ask,
				status: "awaiting_human",
				waiting: true,
				updatedAt: at,
				thread: [...ask.thread, entry],
			});
		}, AGENT_THINKS);

	const reply = (ref: AskRef, body: ReplyBody) =>
		Effect.flatMap(found(ref), (ask) => {
			if (ask.kind === "unknown") {
				return refuse(422, "reply.invalid", "This ask can't be answered.");
			}

			if (ask.status === "closed") {
				return refuse(409, "ask.closed", "This ask has already been answered.");
			}

			// As the server has it, the owner may dismiss an ask, and read an update, even while the agent
			// owes a move.
			const anyMove =
				body.outcome === "dismissed" || (body.outcome === "read" && ask.kind === "update");

			if (ask.status === "awaiting_agent" && !anyMove) {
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

			const moved: Types.Mutable<Ask> = {
				...ask,
				status: handed ? "awaiting_agent" : "closed",
				waiting: false,
				updatedAt: at,
				thread: [...ask.thread, entry],
			};

			if (!handed) {
				moved.closedAt = at;
			}

			const next = put(moved);

			if (handed) {
				agentAnswers(
					ref,
					ask.kind === "update" && body.outcome === "follow_up"
						? AGENT_SAYS_ON_AN_UPDATE
						: AGENT_SAYS[body.outcome],
				);
			}

			return Effect.succeed(next);
		});

	const list: InboxClient["list"] = (page = {}) =>
		Effect.suspend(() => {
			const all = [...asks.values()];
			const { query, project, open: wantOpen, before, limit } = page;

			const words = (query ?? "")
				.toLowerCase()
				.split(/\s+/)
				.filter((word) => word !== "");

			if (words.length === 0 && project === undefined) {
				// Without words or a project, one of the inbox's lists, a page at a time.
				const listed: List = wantOpen === true ? "open" : "recent";

				return pageOf(inboxOf()[listed], (ask) => askPosition(ask, listed), before, limit);
			}

			const kept = all.filter(
				(ask) =>
					(project === undefined || ask.project === project) &&
					(wantOpen === undefined || (ask.status !== "closed") === wantOpen) &&
					(words.length === 0 || matches(ask, words) > 0),
			);

			const scores = ranked(kept, words);

			const items = kept.toSorted(
				(a, b) =>
					(scores.get(b) ?? 0) - (scores.get(a) ?? 0) || b.updatedAt.localeCompare(a.updatedAt),
			);

			// A search by words comes in one page, as the server's does; a project's asks without words
			// come a page at a time, the last changed first.
			return words.length > 0
				? Effect.succeed<AskPage>({ items })
				: pageOf(items, changedAt, before, limit);
		});

	const snooze = (ref: AskRef, until: string) =>
		Effect.flatMap(found(ref), (ask) => {
			if (ask.status === "closed") {
				return refuse(409, "ask.closed", "Only an open ask can be snoozed.");
			}

			if (!(Date.parse(until) > Date.now())) {
				return refuse(422, "snooze.invalid", "Snooze it until a time in the future.");
			}

			return Effect.succeed(put({ ...ask, snoozedUntil: new Date(until).toISOString() }));
		});

	const wake = (ref: AskRef) =>
		Effect.map(found(ref), (ask) => {
			if (ask.snoozedUntil === undefined) {
				return ask;
			}

			const { snoozedUntil: _, ...awake } = ask;

			return put(awake);
		});

	const archive = (ref: AskRef) =>
		Effect.flatMap(found(ref), (ask) => {
			if (ask.status !== "closed") {
				return refuse(409, "ask.open", "Only a closed ask can be archived.");
			}

			if (ask.archivedAt !== undefined) {
				return Effect.succeed(ask);
			}

			return Effect.succeed(put({ ...ask, archivedAt: new Date().toISOString() }));
		});

	const unarchive = (ref: AskRef) =>
		Effect.map(found(ref), (ask) => {
			if (ask.archivedAt === undefined) {
				return ask;
			}

			const { archivedAt: _, ...kept } = ask;

			return put(kept);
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
				owner: ME.id,
				...OWN,
				thread: [],
				createdAt: at,
				updatedAt: at,
				prompt: { questions: [{ question, options: [{ label: "Yes" }, { label: "No" }] }] },
			});
		}, afterSeconds * 1000);

	const edit = (id: string, body: string) => {
		const ask = [...asks.values()].find((each) => each.id === id);

		if (ask?.kind !== "update") {
			return;
		}

		const at = new Date().toISOString();

		put({
			...ask,
			version: ask.version + 1,
			updatedAt: at,
			prompt: { ...ask.prompt, body },
			thread: [
				...ask.thread,
				{
					author: "agent",
					at,
					replaced: { kind: "update", version: ask.version, prompt: ask.prompt },
				},
			],
		});
	};

	const change = (id: string, changed: (ask: Ask) => Ask) => {
		const ask = [...asks.values()].find((each) => each.id === id);

		if (ask !== undefined) {
			put(changed(ask));
		}
	};

	/** The workspace's groups, by id, made, renamed and filled as an owner would. */
	const groups = new Map<string, Group>(listed.map((group) => [group.id, group]));
	let made = 0;

	const groupOf = (id: string) =>
		Effect.suspend(() => {
			const group = groups.get(id);

			return group === undefined
				? refuse(404, "not_found", `No group ${id}.`)
				: Effect.succeed(group);
		});

	const keep = (group: Group): Group => {
		groups.set(group.id, group);

		return group;
	};

	/**
	 * Shares one of Sam's own asks, as only its owner may, keeping each group once, in order, as the
	 * server keeps them.
	 */
	const setAudience = (ref: AskRef, audience: Audience) =>
		Effect.flatMap(found(ref), (ask) => {
			if (ask.kind === "unknown" || ask.owner !== ME.id) {
				return refuse(404, "not_found", `No ask ${ref.id} of yours.`);
			}

			const unknown = audience.groups.filter((id) => !groups.has(id));

			if (unknown.length > 0) {
				return refuse(
					422,
					"audience.unknown_group",
					`This workspace has no group ${unknown.join(", ")}.`,
				);
			}

			if (audience.canDecide && hookOpened(ask)) {
				return refuse(
					422,
					"audience.hook_undecidable",
					"Only you can decide a permission prompt or a plan: share it for others to see, without canDecide.",
				);
			}

			if (!sameDeciders(ask.audience, audience) && Date.now() >= freshUntil) {
				return refuse(
					403,
					"auth.reauthenticate",
					"Sign in again to change who may decide this thread: it needs a recent sign-in.",
				);
			}

			const kept: Audience = {
				workspace: audience.workspace,
				groups: [...new Set(audience.groups)].toSorted(),
				canDecide: audience.canDecide,
			};

			return Effect.succeed(put({ ...ask, audience: kept, updatedAt: new Date().toISOString() }));
		});

	/** The person's settings: each agent's approvals, as they set them. */
	let settings: PersonSettings = { approvals: {} };

	const client: InboxClient = {
		// The playground's Loopback is the page itself, so it is served where the page is.
		baseUrl: window.location.origin,
		whoami: Effect.succeed({
			space: "playground",
			actor: ME,
			role: "owner",
			credential: "person",
		}),
		snapshot: Effect.sync(() => {
			const { open: o, recent: r } = inboxOf();

			return { open: [...o], recent: [...r] };
		}),
		ask: found,
		list,
		reply,
		snooze,
		wake,
		archive,
		unarchive,
		// Every upload is the playground's own, whichever ask shows it.
		file: (uploadId) => {
			const path = files[uploadId];

			if (path === undefined) {
				// As the server answers a download of a file no ask holds.
				return refuse(404, "not_found", `No file ${uploadId}.`);
			}

			return Effect.tryPromise({
				try: async () => (await fetch(path)).blob(),
				catch: () =>
					new ApiError({ status: 0, code: "unreachable", message: `${path} didn't load.` }),
			});
		},
		agentSignIn: Effect.succeed("token"),
		// Each thread's room, held in memory: the person's edits ordered, and the script's people in it.
		room: (thread, options) => {
			const key = askKey(thread);
			let held = rooms.get(key);

			if (held === undefined) {
				held = playgroundRoom((ref) => asks.get(askKey(ref)), scripts.get(thread.id));
				rooms.set(key, held);
			}

			return held(thread, options);
		},
		events: Stream.empty,
		inbox: SubscriptionRef.changes(state),
		update: Stream.make("none" as const).pipe(Stream.concat(Stream.never)),
		// The page is its own Loopback, never deployed under itself: asking again hears nothing new.
		recheck: Effect.void,
		// Every list is held whole: there is never a page more to load.
		more: () => Effect.void,
		// By name, as the server lists them.
		groups: Effect.sync(() => ({
			groups: [...groups.values()].toSorted((a, b) => a.name.localeCompare(b.name)),
		})),
		createGroup: (name) =>
			Effect.sync(() => {
				made += 1;

				return keep({ id: `group-${made}`, name, members: [] });
			}),
		renameGroup: (id, name) => Effect.map(groupOf(id), (group) => keep({ ...group, name })),
		removeGroup: (id) =>
			Effect.map(groupOf(id), () => {
				groups.delete(id);
			}),
		setMembers: (id, members) =>
			Effect.map(groupOf(id), (group) => keep({ ...group, members: [...new Set(members)] })),
		people: Effect.succeed({ people: [...people] }),
		setAudience,
		settings: Effect.sync(() => settings),
		changeSettings: (change) =>
			Effect.sync(() => {
				settings = { approvals: { ...settings.approvals, ...change.approvals } };

				return settings;
			}),
	};

	// The rule of "Needs you" (the inbox's `needsMe`): the person's move, an update among them, not snoozed,
	// and theirs to answer, so an ask shared with Sam to see only doesn't count.
	const waiting = () => inboxOf().open.filter((ask) => needsMe(ask, Date.now())).length;

	const listeners = new Set<() => void>();

	const onChange = (listener: () => void) => {
		listeners.add(listener);

		return () => listeners.delete(listener);
	};

	Effect.runFork(
		Stream.runForEach(SubscriptionRef.changes(state), () =>
			Effect.sync(() => {
				for (const listener of listeners) {
					listener();
				}
			}),
		),
	);

	/** Pauses the person's asks until a time, as Loopback does past a plan's limit, or has them carry on. */
	const pause = (until: string | null) => {
		paused = new Map(until === null ? [] : [[ME.id, until]]);
		Effect.runSync(SubscriptionRef.set(state, inboxOf()));
	};

	return { client, raise, waiting, onChange, pause, edit, change };
};
