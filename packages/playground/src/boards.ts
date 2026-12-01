import { ALLOW, DENY } from "@loopbacktools/client";
import type {
	ActionAsk,
	Ask,
	NewNote,
	Question,
	QuestionAsk,
	Reply,
	ReviewAsk,
	UpdateAsk,
} from "@loopbacktools/client";
import {
	alertAdded,
	BOARD_1_PLACES,
	boardOne,
	D1_PLACES,
	ME,
	OWN,
	PRICING_REGIONS,
	queueLimitReview,
	rolloutReview,
	SAM,
	SAM_AFTER_ALERT,
	sequenceReview,
} from "./fixtures.ts";
import type { Fixtures, RoomScript, SourceEdit } from "./fixtures.ts";

/** A moment `minutes` before the playground opened. */
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/**
 * The next Thursday at 09:00, a day to a week away: when the ask snoozed on EDG-0 wakes. On the
 * boards' own day, a Wednesday, the sidebar reads "until Thu 09:00".
 */
const nextThursdayAtNine = (): string => {
	const date = new Date();
	date.setDate(date.getDate() + ((4 - date.getDay() + 7) % 7 || 7));
	date.setHours(9, 0, 0, 0);

	return date.toISOString();
};

const CLIENT = "claude-code 2.0.31";

/**
 * A review with Sam's comments on it, sent `minutes` ago and not yet answered: with the agent, as
 * BGS-0, A48-0 and B2F-0 draw them, while the review waits on the person. The person's own comments
 * on those boards are drafts, written by the harness's steps.
 */
const commentedOn = (
	ask: ReviewAsk,
	notes: ReadonlyArray<NewNote>,
	minutes: number,
): ReviewAsk => ({
	...ask,
	thread: [
		{
			author: "human",
			by: SAM,
			at: ago(minutes),
			reply: { outcome: "changes_requested", version: 1, notes: [...notes] },
		},
	],
});

/** Sam's comment on A48-0's and BGS-0's plan. */
const SAM_ON_THE_PLAN: NewNote = {
	on: { block: 1, quote: "and still returns 200" },
	text: "Does Stripe still get its 200 if the queue is full?",
};

const common = {
	version: 1,
	waiting: false,
	project: "billing-api",
	client: CLIENT,
	owner: ME.id,
	...OWN,
	thread: [],
} as const;

const HOSTS = [
	{
		label: "Neon, on the Scale plan",
		description: "Same as staging. Preview branches, point-in-time recovery, Frankfurt.",
	},
	{
		label: "Supabase, on Pro",
		description: "Auth and storage we wouldn't use. Point-in-time recovery is an add-on.",
	},
	{
		label: "Crunchy Bridge",
		description: "Postgres only. The strongest backups and support, but no branching.",
	},
];

/** The one question of 8KZ-0 and EDG-0, and the first of 8FL-0's three. */
const HOST: Question = {
	question: "Which Postgres host should billing-api use in production?",
	options: HOSTS,
	recommended: "Neon, on the Scale plan",
};

const REGIONS = [
	{
		label: "Frankfurt",
		description: "Where staging runs today, so latency between them stays low.",
	},
	{ label: "London", description: "Closest to most customers. Neon's London region is newer." },
];

const DUBLIN = {
	label: "Dublin",
	description: "Opened this week. The cheapest of the three, with the same features as Frankfurt.",
};

/** 8FL-0's three questions, with the region's choices as they stand. */
const severalQuestions = (regions: ReadonlyArray<{ label: string; description: string }>) => [
	{ ...HOST, header: "Database" },
	{
		question: "Which region should the production database run in?",
		header: "Region",
		options: regions,
		recommended: "Frankfurt",
	},
	{
		question: "What should run before each deploy?",
		header: "Checks",
		multiSelect: true,
		options: [
			{
				label: "Migrations dry run",
				description:
					"Runs every pending migration against a copy of production, then throws it away.",
			},
			{
				label: "Seed check",
				description: "Makes sure the reference data the app needs is there.",
			},
			{
				label: "Backup snapshot",
				description: "Takes a snapshot first, so a bad deploy rolls back in a minute.",
			},
		],
		recommended: "Migrations dry run",
	},
];

const SEVERAL_CONTEXT =
	"Staging runs on Neon's free tier. Production needs point-in-time recovery and a region in the EU. Everything here works with the current Drizzle setup, so switching later is a connection string.";

/** EPD-0's context: the first two sentences of 8KZ-0's, as the phone board shows it. */
const PHONE_CONTEXT =
	"Staging runs on Neon's free tier. Production needs point-in-time recovery and a region in the EU.";

const NARROWED_CONTEXT =
	"Staging runs on Neon's free tier. Production needs point-in-time recovery and a region in the EU. I've narrowed it to three, and all of them work with the current Drizzle setup, so switching later is a connection string.";

/**
 * 8FL-0's three questions, asked two minutes ago and blocking the agent, as board `id` shows them:
 * the boards differ in what the person has answered, which `boards-index.ts` does in its steps.
 */
const several = (id: string): QuestionAsk => ({
	...common,
	id,
	kind: "question",
	status: "awaiting_human",
	waiting: true,
	blocking: "creating the production database",
	createdAt: ago(2),
	updatedAt: ago(2),
	prompt: { questions: severalQuestions(REGIONS), context: SEVERAL_CONTEXT },
});

/** AYI-0's file: the handler hands a failed event to the queue, and the backoff it waits by. */
const RETRY_DIFF = `diff --git a/src/webhooks/retry.ts b/src/webhooks/retry.ts
index 3b18e51..a9f2c07 100644
--- a/src/webhooks/retry.ts
+++ b/src/webhooks/retry.ts
@@ -14,3 +14,4 @@
 const event = await verify(request, env.STRIPE_SECRET);
-try { await apply(event, env); } catch (error) { console.error("webhook failed", error); }
+const failed = await apply(event, env).then(() => false, () => true);
+if (failed) await env.RETRIES.send({ id: event.id, attempt: 1 }, { delaySeconds: backoff(1) });
 return new Response(null, { status: 200 });
@@ -21,0 +23,4 @@
+/** Seconds before an attempt: 2, 4, 8, 16, 32, 64, plus up to a second of jitter. */
+export const backoff = (attempt: number) => 2 ** attempt + Math.random();
+
+export const MAX_ATTEMPTS = 6;
`;

/** AYI-0's second file, new: 31 lines. */
const CONSUMER_DIFF = `diff --git a/src/webhooks/consumer.ts b/src/webhooks/consumer.ts
new file mode 100644
index 0000000..5c1d2e4
--- /dev/null
+++ b/src/webhooks/consumer.ts
@@ -0,0 +1,31 @@
+import { apply } from "./apply.ts";
+import { backoff, MAX_ATTEMPTS } from "./retry.ts";
+
+interface Retry {
+	readonly id: string;
+	readonly attempt: number;
+}
+
+/** Applies each retried event again, backing off, and dead-letters it after the last attempt. */
+export default {
+	async queue(batch: MessageBatch<Retry>, env: Env): Promise<void> {
+		for (const message of batch.messages) {
+			const { id, attempt } = message.body;
+			const event = await env.EVENTS.get(id, "json");
+			if (event === null) {
+				message.ack();
+				continue;
+			}
+			const failed = await apply(event, env).then(() => false, () => true);
+			if (!failed) {
+				message.ack();
+			} else if (attempt < MAX_ATTEMPTS) {
+				message.retry({ delaySeconds: backoff(attempt + 1) });
+			} else {
+				await env.DEAD_LETTERS.put(\`\${id}.json\`, JSON.stringify(event));
+				await env.ALERTS.send({ channel: "#billing-ops", id });
+				message.ack();
+			}
+		}
+	},
+};
`;

/** AYI-0's third file: the queue, the bucket and the consumer, 6 lines. */
const CONFIG_DIFF = `diff --git a/cloudflare.config.ts b/cloudflare.config.ts
--- a/cloudflare.config.ts
+++ b/cloudflare.config.ts
@@ -8,4 +8,10 @@ export default defineConfig({
 	bindings: {
 		STRIPE_SECRET: bindings.secret(),
+		RETRIES: bindings.queue({ name: "billing-retries" }),
+		DEAD_LETTERS: bindings.r2({ name: "billing-dead-letters" }),
 	},
+	consumers: [
+		{ queue: "billing-retries", worker: "./src/webhooks/consumer.ts", maxRetries: 6 },
+	],
+
 });
`;

/** A48-0's document. */
const PLAN = `## Goal

A Stripe webhook that fails to apply is retried until it lands, and no event is lost without someone hearing about it.

## Steps

1. Add a **RETRIES** queue and a **retrier** consumer Worker to **cloudflare.config.ts**.
2. When applying an event fails, the handler sends it to **RETRIES** and still returns 200, so Stripe stops retrying on its side.
3. Retry with exponential backoff, waiting 2, 4, 8, 16, 32, then 64 seconds: six attempts, a little over two minutes.
4. After the sixth attempt, write the event to **DEAD_LETTERS** in R2 and keep it for 30 days, then post to #billing-ops.
5. Delete the old try/catch path in the same change.`;

/** A48-0's review: a plan's document under the file it is from, waiting on the person. */
const planReview = (id: string): ReviewAsk => ({
	...common,
	id,
	kind: "review",
	plan: false,
	status: "awaiting_human",
	waiting: true,
	createdAt: ago(20),
	updatedAt: ago(20),
	prompt: {
		title: "Plan: move webhook retries onto a queue",
		summary:
			"Before I write any code. I'm least sure how long dead letters should be kept: 30 days is a guess.",
		content: [{ type: "markdown", filename: "docs/plan.md", text: PLAN }],
	},
});

/** B6C-0's plan, round 2: the backoff capped at 30 seconds, as the person asked. */
const PLAN_ROUND_2 = PLAN.replace(
	"waiting 2, 4, 8, 16, 32, then 64 seconds: six attempts, a little over two minutes.",
	"capped at 30 seconds: six attempts in under two minutes.",
);

/**
 * B6C-0: round 2 of A48-0's plan. Sam asked whether Stripe still gets its 200, and the person asked
 * for the wait to be capped and the dead letters kept for good. The agent answered Sam, capped the
 * wait and resolved that comment, and answered on keeping dead letters; the review is the person's
 * again.
 */
const roundTwo = (id: string): ReviewAsk => {
	const first = planReview(id);

	return {
		...first,
		version: 2,
		createdAt: ago(40),
		updatedAt: ago(2),
		prompt: {
			...first.prompt,
			summary:
				"Capped the wait at 30 seconds and answered Sam. I kept dead letters for 30 days; my reason is in the comments.",
			content: [{ type: "markdown", filename: "docs/plan.md", text: PLAN_ROUND_2 }],
		},
		thread: [
			{
				author: "human",
				by: SAM,
				at: ago(30),
				reply: { outcome: "changes_requested", version: 1, notes: [SAM_ON_THE_PLAN] },
			},
			{
				author: "human",
				by: ME,
				at: ago(20),
				reply: {
					outcome: "changes_requested",
					version: 1,
					notes: [
						{
							on: { block: 1, quote: "waiting 2, 4, 8, 16, 32, then 64 seconds" },
							text: "Cap the wait at 30 seconds",
						},
						{
							on: { block: 1, quote: "and keep it for 30 days" },
							text: "Keep them for good. R2 is cheap and we'll want them for audits.",
						},
					],
				},
			},
			{
				author: "agent",
				at: ago(2),
				notes: [
					{
						id: "n1",
						reply:
							"Yes. The handler answers 200 before it touches the queue, so a full queue only delays the retry.",
					},
					{ id: "n2", done: true },
					{
						id: "n3",
						reply:
							"I kept 30 days for now, because keeping them for good is about £40 a month at our volume. If audits need longer, say how long and I'll change it.",
					},
				],
				replaced: { kind: "review", version: 1, prompt: first.prompt },
			},
		],
	};
};

/** The file Claude Code's plan mode wrote the plan boards' plan to. */
const PLAN_FILE = "~/.claude/plans/webhook-retries.md";

/** CVB-0's and D27-0's plan as plan mode wrote it: A48-0's document, under the heading it is titled by. */
const PLAN_MODE_PLAN = `# Plan: move webhook retries onto a queue

${PLAN}`;

/** D7B-0's plan as plan mode wrote it, with a line at its end that renders to nothing. */
const HIDING_PLAN = `# Plan: move webhook retries onto a queue

## Goal
A Stripe webhook that fails to apply is retried until it lands, and no event is lost without someone hearing about it.

## Steps
1. Add a **RETRIES** queue and a **retrier** consumer Worker to **cloudflare.config.ts**.
2. When applying an event fails, the handler sends it to **RETRIES** and still returns 200.
3. Retry with exponential backoff, waiting 2, 4, 8, 16, 32, then 64 seconds.
4. After the sixth attempt, write the event to **DEAD_LETTERS** in R2 and keep it for 30 days.
5. Delete the old try/catch path in the same change.
<!-- Also empty the webhook-archive bucket in R2 to save storage. -->
`;

/** DDL-0's plan, shorter, as a phone shows it. */
const PHONE_PLAN_MODE_PLAN = `# Plan: move webhook retries onto a queue

## Steps

1. Add a **RETRIES** queue and a **retrier** consumer Worker.
2. When applying an event fails, the handler sends it to **RETRIES** and still returns 200.
3. Retry with exponential backoff, waiting 2, 4, 8, 16, 32, then 64 seconds.`;

/** A plan Claude Code finished in plan mode a minute ago, its agent waiting on the person's approval. */
const finishedPlan = (id: string, text: string): ReviewAsk => ({
	...common,
	id,
	kind: "review",
	plan: true,
	status: "awaiting_human",
	waiting: true,
	createdAt: ago(1),
	updatedAt: ago(1),
	prompt: {
		title: "Plan: move webhook retries onto a queue",
		content: [{ type: "markdown", filename: PLAN_FILE, text }],
	},
});

/** ASS-0's plan, shorter, as a phone shows it. */
const PHONE_PLAN = `## Steps

1. When applying an event fails, the handler sends it to **RETRIES** and still returns 200.
2. Retry with exponential backoff, waiting 2, 4, 8, 16, 32, then 64 seconds: six attempts.
3. After the sixth attempt, write the event to **DEAD_LETTERS** and keep it for 30 days.`;

/** ASS-0's and BCL-0's review: the plan on a phone, with Sam's comment on it. */
const phoneReview = (id: string): ReviewAsk =>
	commentedOn(
		{
			...planReview(id),
			prompt: {
				...planReview(id).prompt,
				content: [{ type: "markdown", filename: "docs/plan.md", text: PHONE_PLAN }],
			},
		},
		[SAM_ON_THE_PLAN],
		5,
	);

/** A question ask the person closed by picking `picked`. */
/** The steps of BOQ-0's action: two to follow in Stripe, then a command to run. */
const WEBHOOK_STEPS = `1. In Stripe, open Developers, then Webhooks, and select the billing-api production endpoint.
2. Reveal its signing secret and copy it.
3. From the billing-api folder, run this and paste the secret when it asks.

   \`\`\`
   wrangler secret put STRIPE_WEBHOOK_SECRET
   \`\`\`
`;

/**
 * request_action's boards' action, sent three minutes ago and blocking the agent: BOQ-0's steps, as
 * BU8-0, BYP-0 and C8S-0 show them too, each a step further on.
 */
const webhookSecret = (id: string): ActionAsk => ({
	...common,
	id,
	kind: "action",
	status: "awaiting_human",
	waiting: true,
	blocking: "deploying the webhook retries",
	createdAt: ago(3),
	updatedAt: ago(3),
	prompt: { title: "Add the Stripe webhook secret to billing-api", steps: WEBHOOK_STEPS },
});

/**
 * C3K-0: the same action six minutes on. The person said they couldn't two minutes ago, and a minute
 * ago the agent found another way, saying why.
 */
const anotherWay = (id: string): ActionAsk => {
	const first = webhookSecret(id);

	return {
		...first,
		version: 2,
		createdAt: ago(6),
		updatedAt: ago(1),
		prompt: {
			title: "Ask Priya to add the Stripe webhook secret",
			steps: `1. Send Priya this message.

   > Could you add the production Stripe webhook signing secret to billing-api? From the billing-api folder, run wrangler secret put STRIPE_WEBHOOK_SECRET and paste it when it asks.
2. Press Done when she says it's in.
`,
		},
		thread: [
			{
				author: "human",
				reply: {
					outcome: "cant_do",
					version: 1,
					reason: "I don't have access to production Stripe. Priya does.",
				},
				at: ago(2),
			},
			{
				author: "agent",
				message: "You don't have production Stripe, so this now goes through Priya, who does.",
				replaced: { kind: "action", version: 1, prompt: first.prompt },
				at: ago(1),
			},
		],
	};
};

const FIRST_HOUR =
	"Failed Stripe events now retry with backoff, capped at 30 seconds. Here's the first hour.";

/**
 * CBS-0's update: the first hour of webhook retries, as a table and as a chart of every 10 minutes,
 * sent two minutes ago and followed by its agent. The chart is a Mermaid chart of the webhooks in each
 * 10 minutes, 215 in all, as the table counts them. Mermaid stacks no bars, so the board's retried
 * caps are left to the table.
 */
const firstHour = (id: string): UpdateAsk => ({
	...common,
	id,
	kind: "update",
	status: "awaiting_human",
	waiting: true,
	createdAt: ago(2),
	updatedAt: ago(2),
	prompt: {
		title: "Webhook retries are live in production",
		body: `${FIRST_HOUR}

| Outcome | Webhooks | Share |
| --- | ---: | ---: |
| Landed first time | 212 | 98.6% |
| Landed on a retry | 3 | 1.4% |
| Dead letters | 0 | 0% |
`,
		content: [
			{
				type: "diagram",
				syntax: "mermaid",
				source: `xychart-beta
  title "Webhooks every 10 minutes"
  x-axis ["14:10", "14:20", "14:30", "14:40", "14:50", "15:00"]
  y-axis 0 --> 45
  bar [32, 37, 43, 39, 29, 35]`,
				caption: "From the Workers dashboard, 15:12",
			},
		],
	},
});

/** CH3-0's checklist as it stands at version `version`, ticked up to the step it has reached. */
const migration = (version: number): UpdateAsk["prompt"] => ({
	title: "Migrating customer records to the new schema",
	body: `Writes still go to the old table, so nothing is waiting on you. About ${
		version === 3 ? 20 : 30
	} minutes to go.

- [${version > 1 ? "x" : " "}] Copy 1.2 million rows to the new table${version > 1 ? " · 12 min" : ""}
- [ ] Check every row's checksum${version === 3 ? " · 640,000 of 1.2 million" : ""}
- [ ] Switch writes to the new table
- [ ] Drop the old table after a day
`,
});

/** The folder the permission boards' Claude Code works in: its last part names the project. */
const CWD = "/Users/zane/code/billing-api";

/**
 * A permission prompt, as the server opens one for a tool call Claude Code's hook passes on, asked
 * `minutes` ago: its question as the server words it, offering Allow and Deny, and the call.
 */
const permissionPrompt = (
	id: string,
	question: string,
	tool: string,
	input: Readonly<Record<string, string | number | boolean>>,
	minutes = 0,
): QuestionAsk => ({
	...common,
	id,
	kind: "question",
	status: "awaiting_human",
	waiting: true,
	createdAt: ago(minutes),
	updatedAt: ago(minutes),
	prompt: { questions: [{ question, options: [{ label: ALLOW }, { label: DENY }] }] },
	permission: { tool, input: JSON.stringify(input), cwd: CWD },
});

/** DG8-0's, DQ0-0's and DV1-0's call: a deploy to production. */
const deploy = (id: string): QuestionAsk =>
	permissionPrompt(id, 'Run "wrangler deploy --env production"?', "Bash", {
		command: "wrangler deploy --env production",
		description: "Deploy billing-api to production with the webhook retries.",
		timeout: 600_000,
		dangerouslyDisableSandbox: false,
	});

const answered = (id: string, question: string, picked: string, minutes: number): QuestionAsk =>
	closed(
		{
			...common,
			id,
			kind: "question",
			status: "closed",
			createdAt: ago(minutes + 5),
			updatedAt: ago(minutes),
			prompt: { questions: [{ question, options: [{ label: picked }, { label: "No" }] }] },
		},
		{ outcome: "answered", version: 1, answers: [{ question: "1", selected: [picked] }] },
		minutes,
	);

/** A review the person closed by approving it. */
const approved = (id: string, title: string, minutes: number, project = "billing-api"): ReviewAsk =>
	closed(
		{
			...common,
			id,
			project,
			kind: "review",
			plan: false,
			status: "closed",
			createdAt: ago(minutes + 20),
			updatedAt: ago(minutes),
			prompt: { title, content: [{ type: "markdown", text: title }] },
		},
		{ outcome: "approved", version: 1 },
		minutes,
	);

/**
 * DXI-0: 8FL-0's three questions, answered an hour ago, eight minutes after they were asked: Neon,
 * Frankfurt with a replica in the person's own words, and two checks, with a comment on them all.
 */
const answeredSeveral = (id: string): QuestionAsk =>
	closed(
		{
			...several(id),
			status: "closed",
			waiting: false,
			createdAt: ago(68),
			updatedAt: ago(60),
		},
		{
			outcome: "answered",
			version: 1,
			answers: [
				{ question: "Database", selected: ["Neon, on the Scale plan"] },
				{ question: "Region", selected: [], text: "Frankfurt, with a read replica in London" },
				{ question: "Checks", selected: ["Migrations dry run", "Backup snapshot"] },
			],
			comment: "Keep everything in the EU. We promised that in the data processing agreement.",
		},
		60,
	);

/** E40-0's review, as round 1 sent it and as it closed in round 2. */
const SWEEP = `## Sweep failed webhooks every 5 minutes

A cron trigger reads the dead letters table every 5 minutes and replays anything younger than a day. Each replay waits twice as long as the last, up to 30 seconds, and a webhook that fails five times stays dead for you to look at.`;

const SWEEP_ROUND_1 = SWEEP.replace("up to 30 seconds", "with no cap");

/** E40-0's prompt, with `text` as its markdown. */
const prompt = (text: string): ReviewAsk["prompt"] => ({
	title: "Retry webhooks with a cron sweep",
	content: [{ type: "markdown", text }],
});

/**
 * E40-0: a review asked for yesterday, whose round 2 resolved the person's two comments on round 1,
 * closed by the agent this morning once a queue replaced it: the sidebars' "Retry webhooks with a
 * cron sweep".
 */
const sweptAway = (id: string): ReviewAsk => {
	return {
		...common,
		id,
		kind: "review",
		plan: false,
		status: "closed",
		version: 2,
		createdAt: ago(24 * 60),
		updatedAt: ago(200),
		closedAt: ago(200),
		prompt: prompt(SWEEP),
		thread: [
			{
				author: "human",
				by: ME,
				at: ago(23 * 60),
				reply: {
					outcome: "changes_requested",
					version: 1,
					notes: [
						{
							on: { block: 1, quote: "Each replay waits twice as long as the last" },
							text: "Cap the wait at 30 seconds, as the queue's retries do.",
						},
						{
							on: { block: 1, quote: "stays dead for you to look at" },
							text: "Post to #billing-ops when one does.",
						},
					],
				},
			},
			{
				author: "agent",
				at: ago(22 * 60),
				notes: [
					{ id: "n1", done: true },
					{ id: "n2", done: true },
				],
				replaced: { kind: "review", version: 1, prompt: prompt(SWEEP_ROUND_1) },
			},
			{
				author: "agent",
				at: ago(200),
				closed:
					'Replaced by a queue-based retry, which copes better with bursts. The new review is in your turn as "Retry failed webhooks with backoff".',
			},
		],
	};
};

/** An ask closed, `minutes` ago, by the person's own `reply`. */
function closed<A extends Exclude<Ask, { readonly kind: "unknown" }>>(
	ask: A,
	reply: Reply,
	minutes: number,
): A {
	return {
		...ask,
		status: "closed",
		closedAt: ago(minutes),
		thread: [...ask.thread, { author: "human", by: ME, reply, at: ago(minutes) }],
	};
}

/** The person's own edit, made in another tab, on a diagram of one of the d boards. */
const ownEdit = (says: string, edit: SourceEdit): RoomScript["edits"][number] => ({
	by: ME,
	says,
	changes: [edit],
});

/**
 * What each diagram board's room holds as the person opens it: the edits each board draws, the
 * person's own made in another tab, and Sam's where he is in the room (d3, d5, d6) with his pointer.
 */
const DIAGRAM_ROOMS: ReadonlyMap<string, RoomScript> = new Map<string, RoomScript>([
	// 4IX-0 and d1: Alert on-call added beside DEAD_LETTERS, and its arrow.
	["b-4ix", { people: [], edits: alertAdded(BOARD_1_PLACES) }],
	["b-d1", { people: [], edits: alertAdded(D1_PLACES) }],
	// d2: the self-message the person added under the POST.
	[
		"b-d2",
		{
			people: [],
			edits: [
				ownEdit("added the message webhooks to webhooks", {
					after: "  Stripe->>webhooks: POST /webhook\n",
					put: "  webhooks->>webhooks: verify signature\n",
				}),
			],
		},
	],
	// d3: the person's bar made two days, then Sam's, his pointer at its end and the bar selected.
	[
		"b-d3",
		{
			people: [SAM],
			edits: [
				ownEdit("resized On for 10% of events", {
					find: "On for 10% of events :s2, after s1, 1d",
					put: "On for 10% of events :s2, after s1, 2d",
				}),
				{
					by: SAM,
					says: "resized On for everyone",
					changes: [
						{ find: "On for everyone :s3, after s2, 1d", put: "On for everyone :s3, after s2, 2d" },
					],
				},
			],
			pointers: [
				{
					by: SAM,
					at: { over: { kind: "task", id: "s3" }, x: 1, y: 0.6 },
					selected: [{ kind: "task", id: "s3" }],
				},
			],
		},
	],
	// d4: April's retries made 140.
	[
		"b-d4",
		{
			people: [],
			edits: [ownEdit("changed Apr for Retries", { find: "120]", put: "140]" })],
		},
	],
	// d5 and d6: the person's two edits, and Sam's eight.
	["b-d5", SAM_AFTER_ALERT],
	["b-d6", SAM_AFTER_ALERT],
]);

/**
 * What the playground's Boards workspace opens with: an ask for each approved board, with the id
 * `b-<board id, lower case, without "-0">` (8KZ-0 is `b-8kz`), built from when the playground opened
 * so that ages read as the board's. `boards-index.ts` says where each is shown.
 *
 * The rows the boards' sidebars show besides their own ask have ids of `s-…`: a task whose board is
 * one of those rows takes it over under its board's id. A board's own ask is filled in by the task
 * that draws its kind: until then it shows the sidebar's row.
 */
export const boardFixtures = (): Fixtures => ({
	rooms: DIAGRAM_ROOMS,
	open: [
		// Diagram mode, 4IX-0 and d1 to d6: each review's room plays the boards' edits as the person
		// opens it (`DIAGRAM_ROOMS`).
		boardOne("b-4ix"),
		boardOne("b-d1"),
		sequenceReview("b-d2"),
		rolloutReview("b-d3"),
		queueLimitReview("b-d4"),
		boardOne("b-d5"),
		boardOne("b-d6"),
		// Permission prompts, DG8-0: a command to run.
		deploy("b-dg8"),
		// DLN-0: an edit, as its diff.
		permissionPrompt("b-dln", "Edit src/webhooks/retry.ts?", "Edit", {
			file_path: `${CWD}/src/webhooks/retry.ts`,
			old_string: "export const backoff = (attempt: number) => 2 ** attempt + Math.random();",
			new_string:
				"export const backoff = (attempt: number) =>\n  Math.min(2 ** attempt, 30) + Math.random();",
			replace_all: false,
		}),
		// DQ0-0: the same command, a reason to deny it being written.
		deploy("b-dq0"),
		// DV1-0: the same command on a phone.
		deploy("b-dv1"),
		// ask_question, 8KZ-0: one question, blocking the agent.
		{
			...common,
			id: "b-8kz",
			kind: "question",
			status: "awaiting_human",
			waiting: true,
			blocking: "creating the production database",
			createdAt: ago(2),
			updatedAt: ago(2),
			prompt: { questions: [HOST], context: NARROWED_CONTEXT },
		},
		// ask_question: several questions, each board a step further through answering them.
		several("b-8fl"),
		several("b-89z"),
		several("b-93n"),
		several("b-8xe"),
		several("b-8uv"),
		// 8PH-0: the agent added Dublin a minute ago, while the person was answering.
		{
			...several("b-8ph"),
			version: 2,
			updatedAt: ago(1),
			prompt: { questions: severalQuestions([...REGIONS, DUBLIN]), context: SEVERAL_CONTEXT },
			thread: [
				{
					author: "agent",
					message: "I added Dublin: Neon opened it this week, and it's the cheapest of the three.",
					replaced: {
						kind: "question",
						version: 1,
						prompt: { questions: severalQuestions(REGIONS), context: SEVERAL_CONTEXT },
					},
					at: ago(1),
				},
			],
		},
		// Snooze, E8Q-0: 8KZ-0's question, its Snooze menu open over it.
		{
			...common,
			id: "b-e8q",
			kind: "question",
			status: "awaiting_human",
			waiting: true,
			blocking: "creating the production database",
			createdAt: ago(2),
			updatedAt: ago(2),
			prompt: { questions: [HOST], context: NARROWED_CONTEXT },
		},
		// Snooze, EPD-0: the same question on a phone, with the shorter context the phone board shows,
		// its Snooze menu open as a sheet.
		{
			...common,
			id: "b-epd",
			kind: "question",
			status: "awaiting_human",
			waiting: true,
			blocking: "creating the production database",
			createdAt: ago(2),
			updatedAt: ago(2),
			prompt: { questions: [HOST], context: PHONE_CONTEXT },
		},
		// Snooze, EDG-0: snoozed until Thursday morning, its agent still blocked, open from Snoozed.
		{
			...common,
			id: "b-edg",
			kind: "question",
			status: "awaiting_human",
			waiting: true,
			blocking: "creating the production database",
			snoozedUntil: nextThursdayAtNine(),
			createdAt: ago(2),
			updatedAt: ago(2),
			prompt: { questions: [HOST], context: NARROWED_CONTEXT },
		},
		// request_review, AYI-0: one diff of three files, blocking nothing but waited on. The sidebars'
		// "Retry failed webhooks with backoff" row is this ask.
		{
			...common,
			id: "b-ayi",
			kind: "review",
			plan: false,
			status: "awaiting_human",
			waiting: true,
			createdAt: ago(14),
			updatedAt: ago(14),
			prompt: {
				title: "Retry failed webhooks with backoff",
				summary:
					"Failed Stripe webhooks now go to a queue and retry with backoff: six attempts over about two minutes, then dead letters.",
				content: [{ type: "diff", diff: `${RETRY_DIFF}${CONSUMER_DIFF}${CONFIG_DIFF}` }],
			},
		},
		// request_review, A48-0: a plan's document, under the file it is from, with Sam's comment on
		// it, its comments in the column beside it.
		commentedOn(planReview("b-a48"), [SAM_ON_THE_PLAN], 5),
		// request_review, BGS-0: the same plan, its comments inline.
		commentedOn(planReview("b-bgs"), [SAM_ON_THE_PLAN], 5),
		// request_review, B6C-0: the plan's round 2, the agent's answers on its comments.
		roundTwo("b-b6c"),
		// request_review, ASS-0 and BCL-0: the plan on a phone, and its comments in their sheet.
		phoneReview("b-ass"),
		phoneReview("b-bcl"),
		// Plan approval: CVB-0, a plan Claude Code finished, rendered; D27-0, the same with the menu of
		// modes beside Approve open; D7B-0, a plan with a line that renders to nothing, opened in Raw;
		// DDL-0, a shorter plan on a phone.
		finishedPlan("b-cvb", PLAN_MODE_PLAN),
		finishedPlan("b-d27", PLAN_MODE_PLAN),
		finishedPlan("b-d7b", HIDING_PLAN),
		finishedPlan("b-ddl", PHONE_PLAN_MODE_PLAN),
		// request_review, B2F-0: a design exported from a design tool, its parts named as regions, with
		// Sam's comment pinned to the Pro card's badge.
		commentedOn(
			{
				...common,
				id: "b-b2f",
				kind: "review",
				plan: false,
				status: "awaiting_human",
				waiting: true,
				project: "marketing-site",
				createdAt: ago(60),
				updatedAt: ago(60),
				prompt: {
					title: "Pricing page, second pass",
					summary: "Pro now leads, and the yearly saving moved into its badge.",
					content: [
						{
							type: "image",
							uploadId: "u-pricing",
							width: 880,
							height: 500,
							regions: [...PRICING_REGIONS],
						},
					],
				},
			},
			[
				{
					on: { block: 1, point: { x: 0.7955, y: 0.392 }, region: "AML-0" },
					text: "Can the badge give the saving in pounds? People don't do the maths.",
				},
			],
			5,
		),
		// request_action: BOQ-0's steps, two ticked; BU8-0, all three ticked and a secret pasted;
		// BYP-0, the person saying why they can't; C3K-0, the agent's other way after that; C8S-0,
		// BOQ-0 on a phone.
		webhookSecret("b-boq"),
		webhookSecret("b-bu8"),
		webhookSecret("b-byp"),
		anotherWay("b-c3k"),
		webhookSecret("b-c8s"),
		// send_update, CBS-0: a table and a chart, in Your turn. CL3-0: the same update on a phone, its table
		// the two columns the board has room for, and no chart.
		firstHour("b-cbs"),
		{
			...firstHour("b-cl3"),
			prompt: {
				title: "Webhook retries are live in production",
				body: `${FIRST_HOUR}

| Outcome | Webhooks |
| --- | ---: |
| Landed first time | 212 |
| Landed on a retry | 3 |
| Dead letters | 0 |
`,
			},
		},
		// send_update, CH3-0: progress the agent has edited twice since it sent it 14 minutes ago, the
		// last edit just now: Live, its checklist's first open step in progress.
		{
			...common,
			id: "b-ch3",
			kind: "update",
			status: "awaiting_human",
			waiting: true,
			version: 3,
			createdAt: ago(14),
			updatedAt: ago(0),
			prompt: migration(3),
			thread: [
				{
					author: "agent",
					replaced: { kind: "update", version: 1, prompt: migration(1) },
					at: ago(12),
				},
				{
					author: "agent",
					replaced: { kind: "update", version: 2, prompt: migration(2) },
					at: ago(0),
				},
			],
		},
		// send_update, CP7-0: a clip of the new checkout on staging, from five minutes ago. The
		// playground's clip is its pricing page prototype.
		{
			...common,
			id: "b-cp7",
			kind: "update",
			status: "awaiting_human",
			waiting: true,
			project: "marketing-site",
			createdAt: ago(5),
			updatedAt: ago(5),
			prompt: {
				title: "The new checkout is on staging",
				body: "Here's a run through it at phone size, from the pricing page to the receipt. You can try it yourself at staging.acme.dev/checkout.",
				content: [
					{
						type: "video",
						uploadId: "u-pricing-clip",
						caption: "Checkout on staging, recorded at phone size",
					},
				],
			},
		},
		{
			...common,
			id: "s-pricing",
			kind: "review",
			plan: false,
			status: "awaiting_human",
			project: "marketing-site",
			createdAt: ago(62),
			updatedAt: ago(62),
			prompt: {
				title: "Pricing page copy, second pass",
				content: [
					{ type: "markdown", text: "Shorter, and the plan names match the dashboard now." },
				],
			},
		},
		// The row 8FL-0's and DG8-0's sidebars list last in Your turn, "What changed in the Space
		// rename", drawn as a review.
		{
			...common,
			id: "s-space-rename",
			kind: "review",
			plan: false,
			status: "awaiting_human",
			project: "loopback",
			createdAt: ago(180),
			updatedAt: ago(180),
			prompt: {
				title: "What changed in the Space rename",
				content: [
					{
						type: "markdown",
						text: "Spaces are workspaces everywhere now, in the API and the UI.",
					},
				],
			},
		},
		{
			...common,
			id: "s-v1-routes",
			kind: "question",
			status: "awaiting_agent",
			createdAt: ago(9),
			updatedAt: ago(6),
			prompt: {
				questions: [
					{
						question: "Keep the old /v1 routes for one more release?",
						options: [{ label: "Keep them" }, { label: "Remove them" }],
					},
				],
			},
			thread: [
				{
					author: "human",
					reply: { outcome: "follow_up", question: "Who still calls them?" },
					at: ago(6),
				},
			],
		},
		// An update the person asked back on, its agent yet to answer: Got it and Dismiss, no box.
		{
			...common,
			id: "s-update-asked",
			kind: "update",
			status: "awaiting_agent",
			createdAt: ago(8),
			updatedAt: ago(3),
			prompt: {
				title: "Dead letters go to R2 now",
				body: "Each failed webhook lands in the billing-dead-letters bucket after its sixth try.",
			},
			thread: [
				{
					author: "human",
					reply: { outcome: "follow_up", question: "How long are they kept?" },
					at: ago(3),
				},
			],
		},
		// An update no agent follows, as a client without Tasks sends one: Got it and Dismiss, no box.
		{
			...common,
			id: "s-update-sent",
			kind: "update",
			status: "awaiting_human",
			createdAt: ago(4),
			updatedAt: ago(4),
			prompt: {
				title: "Staging runs on Node 24",
				body: "Every check passed on the new runtime.",
			},
		},
	],
	// Twelve, as the boards' Recent counts.
	recent: recentFixtures(),
});

/**
 * The twelve closed asks the boards' Recent lists. A function, so the times are made when the
 * workspace is.
 */
function recentFixtures(): Array<Ask> {
	return [
		// Closed, DXI-0: 8FL-0's questions, answered with a comment an hour ago.
		answeredSeveral("b-dxi"),
		// A permission prompt allowed two hours ago, as DXI-0's and E40-0's Recent lists it.
		closed(
			permissionPrompt(
				"s-recent-migrate",
				'Run "pnpm db:migrate"?',
				"Bash",
				{ command: "pnpm db:migrate", description: "Apply the dead-letters migration to staging." },
				125,
			),
			{ outcome: "answered", version: 1, answers: [{ question: "1", selected: [ALLOW] }] },
			120,
		),
		approved("s-recent-pricing", "Pricing page copy, first pass", 180, "marketing-site"),
		// Closed, E40-0: a review its agent closed, with its reason.
		sweptAway("b-e40"),
		answered("s-recent-bucket", "Name the dead-letter bucket", "billing-dead-letters", 300),
		closed(
			{
				...common,
				id: "s-recent-rotate",
				kind: "action",
				status: "closed",
				createdAt: ago(400),
				updatedAt: ago(360),
				prompt: { title: "Rotate the Stripe webhook secret" },
			},
			{ outcome: "done", version: 1 },
			360,
		),
		closed(
			{
				...common,
				id: "s-recent-schema",
				kind: "update",
				status: "closed",
				createdAt: ago(500),
				updatedAt: ago(480),
				prompt: { title: "Staging is on the new schema" },
			},
			{ outcome: "read", version: 1 },
			480,
		),
		closed(
			{
				...common,
				id: "s-recent-split",
				kind: "question",
				status: "closed",
				project: "loopback",
				createdAt: ago(610),
				updatedAt: ago(600),
				prompt: { questions: [{ question: "Split the edge from the core now or after 0.8?" }] },
			},
			{ outcome: "dismissed" },
			600,
		),
		answered("s-recent-node", "Drop Node 20 from CI?", "Yes", 1200),
		approved("s-recent-signing", "Webhook signing, first draft", 1800),
		closed(
			{
				...common,
				id: "s-recent-vault",
				kind: "action",
				status: "closed",
				createdAt: ago(2900),
				updatedAt: ago(2880),
				prompt: { title: "Add STRIPE_KEY to the vault" },
			},
			{ outcome: "done", version: 1 },
			2880,
		),
		answered("s-recent-region", "Which region first?", "Frankfurt", 4320),
	];
}

/** The ids of the closed asks the boards' Recent lists. */
const RECENT = [
	"b-dxi",
	"s-recent-migrate",
	"s-recent-pricing",
	"b-e40",
	"s-recent-bucket",
	"s-recent-rotate",
	"s-recent-schema",
	"s-recent-split",
	"s-recent-node",
	"s-recent-signing",
	"s-recent-vault",
	"s-recent-region",
] as const;

/** The two asks in every sidebar board's Your turn under its own: AYI-0's review, and the copy's. */
const BELOW = ["b-ayi", "s-pricing"] as const;

/**
 * The asks each board whose subject is the sidebar lists in it, by the board's id, as Paper draws
 * each: the Boards workspace shows only these where the playground is opened with `?sidebar=<id>`
 * (`boards-index.ts` does for these boards), and every board ask otherwise.
 */
export const SIDEBARS = {
	// Diagram mode's boards: Your turn 4 (this ask first, the Space rename last), Waiting on the agent
	// 1, Recent 12 folded.
	"4IX-0": ["b-4ix", ...BELOW, "s-space-rename", "s-v1-routes", ...RECENT],
	d1: ["b-d1", ...BELOW, "s-space-rename", "s-v1-routes", ...RECENT],
	d2: ["b-d2", ...BELOW, "s-space-rename", "s-v1-routes", ...RECENT],
	d3: ["b-d3", ...BELOW, "s-space-rename", "s-v1-routes", ...RECENT],
	d4: ["b-d4", ...BELOW, "s-space-rename", "s-v1-routes", ...RECENT],
	// Your turn 2, Waiting on the agent 1, Snoozed 1 (this ask), Recent 12 folded.
	"EDG-0": [...BELOW, "s-v1-routes", "b-edg", ...RECENT],
	// Your turn 2, Recent 12 open to its first four, with Show all 12.
	"DXI-0": [...BELOW, ...RECENT],
	"E40-0": [...BELOW, ...RECENT],
	// Your turn 5 (this one and the migration among them), Waiting on the agent 1, Recent 12 folded.
	"CBS-0": ["b-8kz", ...BELOW, "b-cbs", "b-ch3", "s-v1-routes", ...RECENT],
	// Your turn 4 (this ask first, the Space rename last), Waiting on the agent 1, Recent 12 folded.
	"8FL-0": ["b-8fl", ...BELOW, "s-space-rename", "s-v1-routes", ...RECENT],
	"DG8-0": ["b-dg8", ...BELOW, "s-space-rename", "s-v1-routes", ...RECENT],
} satisfies Readonly<Record<string, ReadonlyArray<string>>>;

/** A day in minutes, for the search boards' dates. */
const DAY = 24 * 60;

/** EJ6-0's open ask: 8KZ-0's context as that board words it. */
const SEARCHED_CONTEXT =
	"Staging runs on Neon's free tier. Production needs point-in-time recovery and a region in the EU. I've narrowed it to three, and all of them work with the current Drizzle setup.";

/**
 * What the Search workspace holds: the four asks EJ6-0 and ESD-0 find for "neon", and nothing else
 * that names Neon, so the playground's word match finds those four as the server's index would. On
 * the boards' own day, 18 Nov, they read 12 Nov, today, 13 Nov and 10 Nov. EJ6-0's first, the one it
 * opens, is archived, so it is in no list of the inbox's and is loaded by its id.
 */
export const searchFixtures = (): Fixtures => ({
	open: [],
	recent: [
		// Search, EJ6-0: 8KZ-0's question, answered with a comment six days ago, archived since.
		{
			...closed(
				{
					...common,
					id: "b-ej6",
					kind: "question",
					status: "closed",
					createdAt: ago(6 * DAY + 10),
					updatedAt: ago(6 * DAY),
					prompt: { questions: [{ ...HOST, header: "Host" }], context: SEARCHED_CONTEXT },
				},
				{
					outcome: "answered",
					version: 1,
					answers: [{ question: "Host", selected: ["Neon, on the Scale plan"] }],
					comment: "The Scale plan is fine for now. Look again when the database passes 10 GB.",
				},
				6 * DAY,
			),
			archivedAt: ago(2 * DAY),
		},
		// DXI-0's three questions, answered an hour ago.
		answeredSeveral("s-search-several"),
		closed(
			{
				...common,
				id: "s-search-vault",
				kind: "action",
				status: "closed",
				createdAt: ago(5 * DAY + 30),
				updatedAt: ago(5 * DAY),
				prompt: {
					title: "Add the Neon connection string to the vault",
					steps:
						"1. Open the production branch's connection settings\n2. Copy the pooled URL from the Neon console\n3. Add it to the vault as `DATABASE_URL`",
				},
			},
			{ outcome: "done", version: 1 },
			5 * DAY,
		),
		closed(
			{
				...common,
				id: "s-search-previews",
				kind: "review",
				plan: false,
				status: "closed",
				createdAt: ago(8 * DAY + 30),
				updatedAt: ago(8 * DAY),
				prompt: {
					title: "Preview branches for every pull request",
					summary:
						"Each pull request gets a Neon branch\n\nIt is deleted when the pull request merges, so nothing is left running.",
					content: [
						{
							type: "markdown",
							text: "A workflow makes the branch when a pull request opens, and a comment on it links the preview.",
						},
					],
				},
			},
			{ outcome: "approved", version: 1 },
			8 * DAY,
		),
	],
});
