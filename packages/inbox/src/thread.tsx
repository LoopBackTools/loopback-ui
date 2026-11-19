import { type Entry, hasWords, type QuestionAnswer, type Reply } from "@loopbacktools/client";
import { cantBefore, type KnownAsk, lastChange } from "./asks.ts";
import { Prose } from "./content.tsx";
import { WaitingDot } from "./frame.tsx";
import { age, useNow } from "./hooks.ts";
import { useMe, whoIs } from "./people.tsx";

const SAID = "text-[17px] text-kumo-default [--prose-leading:27px]";

/** A turn the agent took in a thread: what it said. */
export function AgentSaid({
	message,
	at,
	now,
}: {
	readonly message: string;
	readonly at: string;
	readonly now: number;
}) {
	return (
		<div className="flex flex-col gap-2 rounded-lg border border-(--loopback-edge) bg-kumo-elevated px-[18px] py-4">
			<p className="text-[15px] leading-[22px] font-semibold text-kumo-default">
				The agent answered <span className="font-normal text-kumo-subtle">· {age(at, now)}</span>
			</p>
			<Prose text={message} className={SAID} />
		</div>
	);
}

/** A turn the person took in a thread: what they did, and their words when they gave any. */
export function PersonSaid({
	title,
	body,
	at,
	now,
}: {
	readonly title: string;
	readonly body?: string | undefined;
	readonly at: string;
	readonly now: number;
}) {
	return (
		<div className="ml-auto flex max-w-[85%] flex-col gap-1.5 rounded-lg bg-kumo-tint px-[18px] py-4">
			<p className="text-[15px] leading-[22px] font-semibold text-kumo-default">
				{title} <span className="font-normal text-kumo-subtle">· {age(at, now)}</span>
			</p>
			{body === undefined ? null : <Prose text={body} className={SAID} />}
		</div>
	);
}

/** One answer to one question, as a line: the question's key, then what was picked and written. */
const answerLine = (answer: QuestionAnswer): string =>
	`${answer.question}: ${[answer.selected.join(", "), answer.text ?? ""].filter(hasWords).join(". ")}`;

/** Words the person wrote, when they wrote any: what follows a turn's title. */
const withBody = (title: string, ...bodies: readonly (string | undefined)[]) => {
	const body = bodies.filter(hasWords).join("\n\n");
	return body === "" ? { title } : { title, body };
};

/** A reply in the words of the person who gave it. */
const said = (reply: Reply, who: string): { readonly title: string; readonly body?: string } => {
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
			return { title: `${who} read this` };
		case "follow_up":
			return withBody(`${who} asked`, reply.question);
		case "dismissed":
			return { title: `${who} dismissed this` };
		case "unknown":
			return { title: `${who} replied in a way this page can't show` };
	}
};

/**
 * What an agent's turn says in the thread: its message, and why it closed the ask. A turn that only
 * changed the ask, or moved its notes, says nothing.
 */
const agentSaid = (entry: Extract<Entry, { readonly author: "agent" }>): string =>
	[entry.message, entry.closed === undefined ? undefined : `Closed: ${entry.closed}`]
		.filter(hasWords)
		.join("\n\n");

function Turn({ entry, now }: { readonly entry: Entry; readonly now: number }) {
	const me = useMe();
	if (entry.author === "agent") {
		const message = agentSaid(entry);
		return message === "" ? null : <AgentSaid message={message} at={entry.at} now={now} />;
	}
	const { title, body } = said(entry.reply, whoIs(entry.by, me));
	return <PersonSaid title={title} body={body} at={entry.at} now={now} />;
}

/** Whether a turn is a request for changes that said nothing beyond its comments. */
const onlyComments = (entry: Entry): boolean =>
	entry.author === "human" &&
	entry.reply.outcome === "changes_requested" &&
	!hasWords(entry.reply.comment);

/**
 * What the person and the agent have said on an ask so far, then, while the agent owes the next move,
 * that it will answer here. Where the ask's `ChangedLine` already carries what the agent said as it
 * last changed the ask, and the person's "can't" that the change answered, `changeShown` leaves those
 * turns out, so neither is said twice. Where a review's comments are drawn on it, `notesShown` leaves
 * out a request for changes made of comments alone.
 */
export function Thread({
	ask,
	changeShown = false,
	notesShown = false,
}: {
	readonly ask: KnownAsk;
	readonly changeShown?: boolean;
	readonly notesShown?: boolean;
}) {
	const now = useNow();
	const change = changeShown ? lastChange(ask) : undefined;
	const cant = changeShown ? cantBefore(ask) : undefined;
	const turns = ask.thread.filter(
		(entry) =>
			(entry.author === "human" || agentSaid(entry) !== "") &&
			!(notesShown && onlyComments(entry)) &&
			!(cant !== undefined && entry.author === "human" && entry.at === cant.at) &&
			(change === undefined ||
				entry.author !== "agent" ||
				entry.replaced === undefined ||
				entry.at !== change.at),
	);
	return (
		<>
			{turns.length === 0 ? null : (
				<div className="flex flex-col gap-4 pt-8">
					{turns.map((entry) => (
						<Turn key={`${entry.author}:${entry.at}`} entry={entry} now={now} />
					))}
				</div>
			)}
			{ask.status === "awaiting_agent" ? (
				<p className="flex items-start gap-2.5 pt-6 text-[17px] leading-[26px] text-kumo-subtle">
					<span className="flex h-[26px] items-center">
						<WaitingDot tone="quiet" />
					</span>
					<span>The agent has your question and will answer here.</span>
				</p>
			) : null}
		</>
	);
}
