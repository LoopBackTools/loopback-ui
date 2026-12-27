import { contentAt, diagramEdits, hasWords } from "@loopbacktools/client";
import type { Block, DiagramHunk, Entry, QuestionAnswer, Reply } from "@loopbacktools/client";
import { useId, useState } from "react";
import type { ReactNode } from "react";
import { diagramsOf, editsWords, isPlan } from "./asks.ts";
import type { KnownAsk } from "./asks.ts";
import { Prose } from "./content.tsx";
import type { BlockHooks } from "./content.tsx";
import { EditLines } from "./diff-view.tsx";
import { OURS } from "./marks.ts";
import { Characters } from "./unseen.tsx";
import { WaitingDot } from "./waiting.tsx";
import { age, ago, useNow } from "./hooks.ts";
import { useMe, whoIs } from "./people.tsx";

/** Draws what is around a message, given what draws its words with the comments on them marked. */
export type Around = (
	words: (hooks: Pick<BlockHooks, "marks" | "under">) => ReactNode,
) => ReactNode;

const SAID = "text-[17px] text-kumo-default [--prose-leading:27px]";

/**
 * A turn the agent took in a thread: what it said, headed as an answer; where the turn sent a review's
 * next round, as that round, as B6C-0's header counts it ("The agent sent round 2"); or where it
 * changed any other ask, as the change `ChangedLine` words it ("Changed 3 min ago"). Under its words,
 * what it brought back (`children`): on a review, the comments it moved.
 */
function AgentSaid({
	message,
	at,
	now,
	changed,
	round,
	draw,
	children,
}: {
	readonly message: string;
	readonly at: string;
	readonly now: number;
	readonly changed: boolean;
	/** The round of a review the turn sent, if it sent one. */
	readonly round: number | undefined;
	/** Draws the message, where something is drawn around it (`Thread`'s `around`). */
	readonly draw: Around | undefined;
	readonly children?: ReactNode;
}) {
	const when = <span className="font-normal text-kumo-subtle">· {age(at, now)}</span>;

	return (
		<div
			data-turn=""
			className="flex flex-col gap-2 rounded-lg border border-(--loopback-edge) bg-kumo-elevated px-[18px] py-4"
		>
			<p {...{ [OURS]: "" }} className="text-[15px] leading-[22px] font-semibold text-kumo-default">
				{round !== undefined ? (
					<>
						The agent sent round {round} {when}
					</>
				) : changed ? (
					`Changed ${ago(at, now)}`
				) : (
					<>The agent answered {when}</>
				)}
			</p>
			{message === "" ? null : draw === undefined ? (
				<Prose text={message} className={SAID} copyQuotes />
			) : (
				draw((hooks) => <Prose text={message} className={SAID} copyQuotes {...hooks} />)
			)}
			{children === null || children === undefined ? null : (
				<div {...{ [OURS]: "" }} className="contents">
					{children}
				</div>
			)}
		</div>
	);
}

/** A diagram a reply edited, by its block, and the hunks of its edits. */
interface DiagramChanged {
	readonly block: number;
	readonly hunks: ReadonlyArray<DiagramHunk>;
}

/**
 * What a reply's edited diagrams changed, as the agent is told it (`diagramEdits`): the edits in them
 * all, one for each changed statement, and each diagram's hunks; `named` where the version shows more
 * than one diagram, so each is said by its number.
 */
interface DiagramsChanged {
	readonly count: number;
	readonly diagrams: ReadonlyArray<DiagramChanged>;
	readonly named: boolean;
}

/** A hunk's lines, as an edit draws them: what it took out, then what it put in. */
const hunkLines = ({ removed, added }: DiagramHunk) => [
	...removed.map((text) => ({ kind: "removed" as const, text })),
	...added.map((text) => ({ kind: "added" as const, text })),
];

/**
 * The edits a reply carried to a review's diagrams, against the version it is on: `undefined` where it
 * carried none, or only boxes moved, which are no edit.
 */
const diagramsChanged = (ask: KnownAsk, reply: Reply): DiagramsChanged | undefined => {
	const diagrams = diagramsOf(reply);
	const version = "version" in reply ? reply.version : undefined;

	if (diagrams.length === 0 || ask.kind !== "review" || version === undefined) {
		return undefined;
	}

	const content: ReadonlyArray<Block> = contentAt(ask, version) ?? [];

	const changed = diagrams.flatMap(({ block, source }) => {
		const was = content[block - 1];

		return was?.type === "diagram" ? [{ block, edits: diagramEdits(was.source, source) }] : [];
	});

	const count = changed.reduce((sum, { edits }) => sum + edits.count, 0);

	return count === 0
		? undefined
		: {
				count,
				diagrams: changed.flatMap(({ block, edits }) =>
					edits.hunks.length === 0 ? [] : [{ block, hunks: edits.hunks }],
				),
				named: content.filter((block) => block.type === "diagram").length > 1,
			};
};

/**
 * What a reply's edited diagrams changed, folded open: each diagram's hunks, each under the line it
 * starts at in the source the person left, with the lines it took out and put in, as an edit is drawn.
 */
function DiagramsDiff({ changed, id }: { readonly changed: DiagramsChanged; readonly id: string }) {
	return (
		<div id={id} className="flex flex-col gap-3 pt-1">
			{changed.diagrams.map(({ block, hunks }) => (
				<section
					key={block}
					aria-label={changed.named ? `Diagram ${block}` : "The diagram"}
					className="flex flex-col gap-2"
				>
					{changed.named ? (
						<h3 className="text-[15px] leading-[22px] font-semibold text-kumo-default">
							Diagram {block}
						</h3>
					) : null}
					{hunks.map((hunk) => (
						<div key={hunk.line} className="flex flex-col gap-1">
							<p className="text-[14px] leading-5 text-kumo-subtle">Line {hunk.line}</p>
							<EditLines parts={[{ language: undefined, lines: hunkLines(hunk) }]} />
						</div>
					))}
				</section>
			))}
		</div>
	);
}

/**
 * A turn the person took in a thread: what they did, and their words when they gave any. A verdict
 * or a question back that edited a review's diagrams says how many edits went with it ("You asked
 * for changes · 2 edits"), which folds open to what they changed.
 */
function PersonSaid({
	title,
	body,
	changed,
	at,
	now,
}: {
	readonly title: string;
	readonly body?: string | undefined;
	readonly changed?: DiagramsChanged | undefined;
	readonly at: string;
	readonly now: number;
}) {
	const [open, setOpen] = useState(false);
	const diff = useId();

	return (
		<div
			data-turn=""
			{...{ [OURS]: "" }}
			className="ml-auto flex max-w-[85%] flex-col gap-1.5 rounded-lg bg-kumo-tint px-[18px] py-4"
		>
			<p className="text-[15px] leading-[22px] font-semibold text-kumo-default">
				<Characters words={title} />{" "}
				{changed === undefined ? null : (
					<>
						<span className="font-normal text-kumo-subtle">· </span>
						<button
							type="button"
							aria-expanded={open}
							aria-controls={open ? diff : undefined}
							onClick={() => setOpen(!open)}
							className="rounded-sm font-normal text-kumo-subtle hover:text-kumo-default"
						>
							{editsWords(changed.count)}
						</button>{" "}
					</>
				)}
				<span className="font-normal text-kumo-subtle">· {age(at, now)}</span>
			</p>
			{changed !== undefined && open ? <DiagramsDiff changed={changed} id={diff} /> : null}
			{body === undefined ? null : <Prose text={body} className={SAID} copyQuotes />}
		</div>
	);
}

/** One answer to one question, as a line: the question's key, then what was picked and written. */
const answerLine = (answer: QuestionAnswer): string =>
	`${answer.question}: ${[answer.selected.join(", "), answer.text ?? ""].filter(hasWords).join(". ")}`;

/** Words the person wrote, when they wrote any: what follows a turn's title. */
const withBody = (title: string, ...bodies: ReadonlyArray<string | undefined>) => {
	const body = bodies.filter(hasWords).join("\n\n");

	return body === "" ? { title } : { title, body };
};

/** A reply in words: its line, and what was written with it. */
interface Said {
	readonly title: string;
	readonly body?: string;
}

/** A reply in the words of the person who gave it. */
const said = (reply: Reply, who: string): Said => {
	switch (reply.outcome) {
		case "answered": {
			const [only, ...more] = reply.answers;

			if (only === undefined || more.length > 0) {
				return withBody(`${who} answered`, ...reply.answers.map(answerLine), reply.comment);
			}

			return withBody(
				only.selected.length === 0 ? `${who} answered` : `${who} chose ${only.selected.join(", ")}`,
				only.text,
				reply.comment,
			);
		}

		case "approved":
			return withBody(`${who} approved`, reply.comment);
		case "changes_requested":
			return withBody(`${who} asked for changes`, reply.comment);
		case "done":
			return withBody(`${who} marked this done`, reply.note);
		case "cant_do":
			return withBody(`${who} couldn't do this`, reply.reason);
		case "read":
			return withBody(`${who} read this`, reply.comment);
		case "follow_up":
			return hasWords(reply.question)
				? withBody(`${who} asked`, reply.question)
				: { title: `${who} asked back` };
		case "dismissed":
			return { title: `${who} dismissed this` };
		case "unknown":
			return { title: `${who} replied in a way this page can't show` };
	}
};

/** A turn the agent took. */
type AgentEntry = Extract<Entry, { readonly author: "agent" }>;

/**
 * What an agent's turn says in the thread: its message. A turn that only changed the ask, or moved
 * its notes, says nothing of its own. Why it closed an ask is `ClosedView`'s to say, first.
 */
const agentSaid = (entry: AgentEntry): string =>
	entry.message !== undefined && hasWords(entry.message) ? entry.message : "";

/** The round of a review an agent's turn sent: the one after the version it replaced. */
const roundSent = (ask: KnownAsk, entry: AgentEntry): number | undefined =>
	ask.kind === "review" && !isPlan(ask) && entry.replaced?.kind === "review"
		? entry.replaced.version + 1
		: undefined;

function Turn({
	ask,
	entry,
	now,
	brought,
	draw,
}: {
	readonly ask: KnownAsk;
	readonly entry: Entry;
	readonly now: number;
	readonly draw: Around | undefined;
	/** What the agent's turn brought back, beside what it said. */
	readonly brought: ReactNode;
}) {
	const me = useMe();

	if (entry.author === "agent") {
		const message = agentSaid(entry);

		return message === "" && brought === null ? null : (
			<AgentSaid
				message={message}
				at={entry.at}
				now={now}
				changed={entry.replaced !== undefined}
				round={roundSent(ask, entry)}
				draw={draw}
			>
				{brought}
			</AgentSaid>
		);
	}

	const { title, body } = said(entry.reply, whoIs(entry.by, me));

	return (
		<PersonSaid
			title={title}
			body={body}
			changed={diagramsChanged(ask, entry.reply)}
			at={entry.at}
			now={now}
		/>
	);
}

/**
 * Whether a turn is a request for changes, or a question back, that said nothing beyond its comments:
 * no words, and no diagram edited.
 */
const onlyComments = (entry: Entry): boolean =>
	entry.author === "human" &&
	diagramsOf(entry.reply).length === 0 &&
	((entry.reply.outcome === "changes_requested" && !hasWords(entry.reply.comment)) ||
		(entry.reply.outcome === "follow_up" && !hasWords(entry.reply.question)));

/**
 * Whether the person's last turn asked the agent a question back: the one turn after which a board
 * (the waiting-on-the-agent inbox) says the agent will answer. After a request for changes or a
 * "can't", the agent owes a new version, and the header's "Waiting on the agent" says enough.
 */
const askedBack = (ask: KnownAsk): boolean =>
	ask.thread.findLast((entry) => entry.author === "human")?.reply.outcome === "follow_up";

/**
 * What the person and the agent have said on an ask so far, in the order they said it, the newest
 * last: a question asked back, then the agent's answer under it, though the answer came with a
 * change to the ask. Then, while the agent owes an answer to a question the person asked back, that
 * it will answer here. Each turn is marked `data-turn`, the latest last, for the ask to open at.
 * Where a review's comments are drawn on it, `notesShown` leaves out a request for changes, or a
 * question back, made of comments alone. `cameBack` says what the agent's latest turn brought back beside its words, a
 * review's comments it moved, in that turn: a turn that only moved them is drawn while it is the
 * latest, and an earlier one says only what it said.
 */
export function Thread({
	ask,
	notesShown = false,
	cameBack,
	around,
}: {
	readonly ask: KnownAsk;
	readonly notesShown?: boolean;
	/** Draws what is around the agent's message at a turn, counting from 1: a review's comments on it. */
	readonly around?: (turn: number) => Around;
	/** What an agent's turn brought back, beside what it said: `null` where nothing did. */
	readonly cameBack?: (entry: AgentEntry) => ReactNode;
}) {
	const now = useNow();

	const latest = ask.thread.findLast(
		(entry): entry is AgentEntry => entry.author === "agent" && entry.closed === undefined,
	);

	const brought = latest === undefined || cameBack === undefined ? null : cameBack(latest);
	const broughtBy = (entry: Entry): ReactNode => (entry === latest ? brought : null);

	const turns = ask.thread.filter(
		(entry) =>
			(entry.author === "human" || agentSaid(entry) !== "" || broughtBy(entry) !== null) &&
			!(notesShown && onlyComments(entry)),
	);

	return (
		<>
			{turns.length === 0 ? null : (
				<div className="flex flex-col gap-4 pt-8">
					{turns.map((entry) => {
						// Its turn in the thread, counting from 1: the thread only grows, so this is the
						// entry's own, where two from the same moment would share an author and a time.
						const turn = ask.thread.indexOf(entry) + 1;

						return (
							<Turn
								key={turn}
								ask={ask}
								entry={entry}
								now={now}
								brought={broughtBy(entry)}
								draw={around?.(turn)}
							/>
						);
					})}
				</div>
			)}
			{ask.status === "awaiting_agent" && askedBack(ask) ? (
				<p
					data-turn=""
					className="flex items-start gap-2.5 pt-6 text-[17px] leading-[26px] text-kumo-subtle"
				>
					<span className="flex h-[26px] items-center">
						<WaitingDot tone="quiet" />
					</span>
					<span>The agent has your question and will answer here.</span>
				</p>
			) : null}
		</>
	);
}
