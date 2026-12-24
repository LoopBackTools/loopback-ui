import { permissionsOf, UNSHARED } from "@loopbacktools/client";
import type {
	Actor,
	Ask,
	Audience,
	Change,
	Entry,
	Group,
	ReviewAsk,
	Target,
} from "@loopbacktools/client";

/** The person signed in to the playground, whose store holds every ask in it. */
export const ME = { id: "person-1", name: "Sam Rivera" } as const;

/** Sam Okafor, the teammate who comments on the review boards and edits beside the person in a diagram's room. */
export const SAM = { id: "person-sam", name: "Sam Okafor" } as const;

/** Priya, a teammate, whose agent asks in the playground's workspace too. */
const PRIYA = { id: "person-priya", name: "Priya Shah" } as const;

/** Tom, another teammate, whose agent works in a project with a long name. */
const TOM = { id: "person-tom", name: "Tom Okafor" } as const;

/** Everyone in the playground's team workspace, as its `/people` lists them: twelve, Sam among them. */
const TEAM: ReadonlyArray<Actor> = [
	ME,
	PRIYA,
	TOM,
	{ id: "person-lena", name: "Lena Fischer" },
	{ id: "person-marcus", name: "Marcus Lee" },
	{ id: "person-dara", name: "Dara O'Neill" },
	{ id: "person-mei", name: "Mei Chen" },
	{ id: "person-arjun", name: "Arjun Nair" },
	{ id: "person-sofia", name: "Sofia Rossi" },
	{ id: "person-kwame", name: "Kwame Mensah" },
	{ id: "person-hana", name: "Hana Sato" },
	{ id: "person-leo", name: "Leo Martin" },
];

/** The people at `places` in `TEAM`, by id, as a group holds them. */
const members = (...places: ReadonlyArray<number>): Array<string> =>
	places.flatMap((place) => {
		const person = TEAM[place];

		return person === undefined ? [] : [person.id];
	});

/**
 * The team workspace's twelve groups, as EXI-0 counts the first three: two of them are called
 * Design, the brand team's and the product team's, which Share offers as two choices.
 */
const GROUPS: ReadonlyArray<Group> = [
	{ id: "g-design", name: "Design", members: members(0, 1, 3, 6) },
	{ id: "g-backend", name: "Backend", members: members(0, 1, 2, 4, 7, 9) },
	{ id: "g-release", name: "Release", members: members(0, 2, 5) },
	{ id: "g-design-brand", name: "Design", members: members(3, 8) },
	{ id: "g-frontend", name: "Frontend", members: members(1, 3, 6, 10) },
	{ id: "g-infra", name: "Infra", members: members(2, 4, 9) },
	{ id: "g-mobile", name: "Mobile", members: members(6, 10, 11) },
	{ id: "g-data", name: "Data", members: members(5, 7) },
	{ id: "g-security", name: "Security", members: members(2, 9) },
	{ id: "g-support", name: "Support", members: members(5, 8, 11) },
	{ id: "g-growth", name: "Growth", members: members(1, 8, 11) },
	{ id: "g-platform", name: "Platform", members: members(0, 2, 4, 7, 9) },
];

/** What Priya shares with the workspace: everyone sees it, and only she decides. */
const PRIYAS_AUDIENCE = { workspace: true, groups: [], canDecide: false };

/**
 * What the server stamps on one of Sam's own asks as Sam reads it: raised by Sam's agent, shared as
 * `audience` says, and every move Sam's, by the contract's rule for an ask's owner (`permissionsOf`).
 */
const own = (audience: Audience = UNSHARED, hook = false) => {
	const copy = {
		workspace: audience.workspace,
		groups: [...audience.groups],
		canDecide: audience.canDecide,
	};

	return {
		raisedBy: ME,
		audience,
		permissions: permissionsOf(
			{
				owner: ME.id,
				hook,
				audience: audience.people === undefined ? copy : { ...copy, people: [...audience.people] },
			},
			{ id: ME.id, groups: [] },
		),
	};
};

/** Sam's own ask, shared with no one, as every ask is when it opens. */
export const OWN = own();

/** Shared with the Design group, its people able to answer it. */
const DESIGN_ANSWERS: Audience = { workspace: false, groups: ["g-design"], canDecide: true };

/** When the playground opened, read once: asks of the same minute stand in the same order on every load. */
const OPENED = Date.now();

/** A moment `minutes` before the playground opened. */
export const ago = (minutes: number) => new Date(OPENED - minutes * 60_000).toISOString();

const CLIENT = "claude-code 2.0.31";

const RETRY_DIFF = `diff --git a/src/webhooks/retry.ts b/src/webhooks/retry.ts
index 3b18e51..a9f2c07 100644
--- a/src/webhooks/retry.ts
+++ b/src/webhooks/retry.ts
@@ -14,9 +14,13 @@ export default {
 		const event = await verify(request, env.STRIPE_SECRET);
-		try {
-			await apply(event, env);
-		} catch (error) {
-			console.error("webhook failed", error);
-		}
+		const failed = await apply(event, env).then(() => false, () => true);
+		if (failed) {
+			await env.RETRIES.send({ id: event.id, attempt: 1 }, { delaySeconds: backoff(1) });
+		}
 		return new Response(null, { status: 200 });
 	},
 };
+
+/** Seconds before an attempt: 2, 4, 8, 16, 32, 64, plus up to a second of jitter. */
+export const backoff = (attempt: number) => 2 ** attempt + Math.random();
+
+export const MAX_ATTEMPTS = 6;
`;

const CONSUMER_DIFF = `diff --git a/src/webhooks/consumer.ts b/src/webhooks/consumer.ts
new file mode 100644
index 0000000..5c1d2e4
--- /dev/null
+++ b/src/webhooks/consumer.ts
@@ -0,0 +1,30 @@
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
+				message.ack();
+			}
+		}
+	},
+};
`;

const CONFIG_DIFF = `--- a/cloudflare.config.ts
+++ b/cloudflare.config.ts
@@ -8,5 +8,11 @@ export default defineConfig({
 	bindings: {
 		STRIPE_SECRET: bindings.secret(),
 		EVENTS: bindings.kv(),
+		RETRIES: bindings.queue({ name: "billing-retries" }),
+		DEAD_LETTERS: bindings.r2({ name: "billing-dead-letters" }),
 	},
+	consumers: [
+		{ queue: "billing-retries", worker: "./src/webhooks/consumer.ts", maxRetries: 6 },
+	],
+
 });
`;

/**
 * The uploads the playground holds, each the path it serves the file at, by upload id: an exported
 * pricing page (880 by 500, at 2x), and a clip zooming in on its upgrade button.
 */
export const uploads = {
	"u-pricing": "/uploads/pricing.png",
	"u-pricing-clip": "/uploads/pricing.mp4",
} satisfies Readonly<Record<string, string>>;

/** The regions of the pricing page, in its 880 by 500, as a design tool names its parts. */
export const PRICING_REGIONS = [
	{ id: "AMB-0", label: "Starter card", x: 148, y: 164, width: 280, height: 260 },
	{ id: "AMG-0", label: "Starter card › Start free", x: 173, y: 355, width: 230, height: 44 },
	{ id: "AMI-0", label: "Pro card", x: 452, y: 164, width: 280, height: 260 },
	{ id: "AML-0", label: "Pro card › Badge", x: 578, y: 190, width: 128, height: 24 },
	{ id: "AMN-0", label: "Pro card › Price", x: 478, y: 220, width: 228, height: 46 },
	{ id: "AMQ-0", label: "Pricing card › CTA", x: 478, y: 354, width: 228, height: 44 },
] as const;

const FLOW = `flowchart LR
  Stripe([Stripe]) --> Worker[billing-api]
  Worker -->|fails| RETRIES[(RETRIES)]`;

/** Where a dead letter goes once it is kept: a second diagram for the review of words and diagrams. */
const DEAD_LETTER_FLOW = `flowchart LR
  retrier[retrier] -->|after 6 attempts| dead_letters[(DEAD_LETTERS)]
  dead_letters -->|replayed by hand| webhooks[webhooks]`;

/** Board 1's source as the agent sends it (spec §5.3): six boxes and six arrows, no positions. */
export const BOARD_1 = `flowchart LR
  stripe["Stripe<br>Outside"]
  webhooks["webhooks<br>Worker"]
  ledger[("LEDGER<br>D1 database")]
  retries["RETRIES<br>Queue · 2s → 64s"]
  retrier["retrier<br>Worker"]
  dead_letters["DEAD_LETTERS<br>R2 bucket"]
  stripe -->|POST| webhooks
  webhooks -->|apply| ledger
  webhooks -->|on failure| retries
  retries --> retrier
  retrier -.->|retry apply| ledger
  retrier -->|after 6 attempts| dead_letters
`;

/**
 * A release, as an agent sends it for review: a wide left-to-right chart of nine boxes, most named
 * in a sentence long enough to wrap, a rollout group, a decision with both its lines leaving the same
 * side, and the hold and the move joined both ways (a failed move goes back to holding).
 */
export const RELEASE_FLOW = `flowchart LR
  push["Push the release branch"]
  plan["Plan the production change"]
  subgraph rollout["Rollout"]
    canary["Deploy to the canary region first"]
    hold["Hold for sixty seconds and watch errors"]
    move["Move each worker to the new version"]
  end
  check{"Every region on the new version?"}
  stop["Stop and roll the edge back"]
  migrate["Finish the database migration"]
  live["New build live"]
  push --> plan
  plan --> canary
  canary --> hold
  hold --> move
  move -->|errors| hold
  move --> check
  check -->|no| stop
  check -->|yes| migrate
  migrate --> live
`;

/** Where board 1's boxes sit as 4IX-0 draws them, top left in canvas pixels (spec §5.4's golden). */
export const BOARD_1_PLACES = `---
positions:
  stripe: [0, 170]
  webhooks: [250, 170]
  ledger: [500, 0]
  retries: [500, 170]
  retrier: [750, 170]
  dead_letters: [750, 350]
  alert_on_call: [500, 350]
---
`;

/**
 * Where board 1's boxes sit as d1, d5 and d6 draw them: two columns, beside the open source panel,
 * Alert on-call under LEDGER and beside DEAD_LETTERS.
 */
export const D1_PLACES = `---
positions:
  stripe: [0, 0]
  webhooks: [280, 0]
  ledger: [0, 104]
  retries: [280, 104]
  retrier: [280, 208]
  dead_letters: [280, 312]
  alert_on_call: [0, 312]
---
`;

/** The box the person adds to board 1, after DEAD_LETTERS: Alert on-call, which posts to Slack. */
export const ALERT_BOX = `  alert_on_call["Alert on-call<br>Slack #billing-ops"]\n`;

/** The arrow the person adds to it, last. */
export const ALERT_ARROW = `  dead_letters --> alert_on_call\n`;

/** Board 1 as the person left it: every box placed, Alert on-call added and its arrow (spec §5.4). */
export const BOARD_1_EDITED = `${BOARD_1_PLACES}${BOARD_1.replace(
	'  dead_letters["DEAD_LETTERS<br>R2 bucket"]\n',
	`  dead_letters["DEAD_LETTERS<br>R2 bucket"]\n${ALERT_BOX}`,
)}${ALERT_ARROW}`;

/** Board d2's sequence as the agent sends it: four participants, a reply, and an alt band. */
export const D2_SEQUENCE = `sequenceDiagram
  participant Stripe
  participant webhooks
  participant RETRIES
  participant retrier
  Stripe->>webhooks: POST /webhook
  webhooks-->>Stripe: 200
  alt apply failed
    webhooks->>RETRIES: send event
    RETRIES->>retrier: deliver, 2s → 64s
    retrier->>retrier: apply, by event id
  end
`;

/** Board d3's rollout: two weeks in Build and Ship, weekends excluded, done, active, crit and a milestone. */
export const D3_GANTT = `gantt
  title Webhook retries: proposed rollout
  dateFormat YYYY-MM-DD
  excludes weekends
  section Build
  RETRIES queue and retrier :done, b1, 2026-11-30, 3d
  DEAD_LETTERS bucket :active, b2, after b1, 2d
  section Ship
  Alert on-call :crit, s1, after b2, 1d
  On for 10% of events :s2, after s1, 1d
  On for everyone :s3, after s2, 1d
  Old path deleted :milestone, s4, after s3, 0d
`;

/** Board d4's chart: retries a day for the first four months, against the queue's limit. */
export const D4_CHART = `xychart-beta
  title "Retries a day, by month (thousands)"
  x-axis [Jan, Feb, Mar, Apr]
  y-axis 0 --> 200
  bar "Retries" [40, 65, 90, 120]
  line "Queue limit" [100, 100, 150, 150]
`;

/** A pie of where the first week's webhooks ended up. */
const OUTCOMES_PIE = `pie title Where the first week's webhooks ended up
  "Landed first time" : 2112
  "Landed on a retry" : 41
  "Dead letters" : 3
`;

/** The retry queue's branch, merged: a type only its source edits. */
const RETRIES_GIT = `gitGraph
  commit id: "Webhook handler"
  branch retries
  commit id: "RETRIES queue"
  commit id: "retrier and backoff"
  checkout main
  commit id: "Pin the Stripe API version"
  merge retries id: "Retry failed webhooks"
  commit id: "DEAD_LETTERS bucket"
`;

/**
 * A text change to a diagram's source as the room orders it: what replaces the first `find`; what
 * goes right after the first `after`, a line added under it; or what goes at the very top
 * (`at: "start"`). Made against the source as it stands then.
 */
export type SourceEdit =
	| { readonly find: string; readonly put: string }
	| { readonly after: string; readonly put: string }
	| { readonly at: "start"; readonly put: string };

/** The change an edit makes to `source`, or none where its words aren't in it. */
export const changeOf = (source: string, edit: SourceEdit): Change | undefined => {
	if ("at" in edit) {
		return { from: 0, to: 0, insert: edit.put };
	}

	if ("after" in edit) {
		const at = source.indexOf(edit.after);

		return at === -1
			? undefined
			: { from: at + edit.after.length, to: at + edit.after.length, insert: edit.put };
	}

	const from = source.indexOf(edit.find);

	return from === -1 ? undefined : { from, to: from + edit.find.length, insert: edit.put };
};

/**
 * What a diagram's room holds for the playground before the person opens it: who else is in it, the
 * edits made before they came (each one the room's, in order, by the person in another tab or by
 * someone else), and where the others point and what they have selected once the person is in. The
 * agent waiting is in every room. Every diagram's room admits the person and orders their edits.
 */
export interface RoomScript {
	readonly people: ReadonlyArray<Actor>;
	readonly edits: ReadonlyArray<{
		readonly by: Actor;
		readonly block?: number;
		readonly says: string;
		readonly changes: ReadonlyArray<SourceEdit>;
	}>;
	readonly pointers?: ReadonlyArray<{
		readonly by: Actor;
		readonly block?: number;
		/** Canvas pixels, for a box-and-arrow diagram; or a part and a fraction of its box. */
		readonly at:
			| { readonly x: number; readonly y: number }
			| { readonly over: Target; readonly x: number; readonly y: number };
		readonly selected?: ReadonlyArray<Target>;
	}>;
}

/** Board 1's retries made eight, on the arrow's label (d5, d6). */
const EIGHT: SourceEdit = { find: "after 6 attempts", put: "after 8 attempts" };

/** Where Sam points on board 1: just past the label he changed, where 4IX-0's boxes sit. */
const BY_THE_LABEL = { x: 905, y: 300 } as const;

/**
 * Sam in board 1's room, the first to edit it (d5): his tab placed every box where it drew them, as
 * the first edit does (spec §4.6), and made the retries eight; and his pointer, by the label.
 */
export const SAM_ON_BOARD_1: RoomScript = {
	people: [SAM],
	edits: [
		{
			by: SAM,
			says: "relabelled the arrow retrier to dead_letters",
			changes: [
				{ at: "start", put: BOARD_1_PLACES.replace("  alert_on_call: [500, 350]\n", "") },
				EIGHT,
			],
		},
	],
	pointers: [{ by: SAM, at: BY_THE_LABEL }],
};

/**
 * The person's two edits to board 1, made in another tab: every box placed where `places` puts them
 * and Alert on-call added beside DEAD_LETTERS, then its arrow. With 4IX-0's places, spec §5.4's
 * golden source.
 */
export const alertAdded = (places: string): RoomScript["edits"] => [
	{
		by: ME,
		says: "added the box alert_on_call",
		changes: [
			{ at: "start", put: places },
			{ after: '  dead_letters["DEAD_LETTERS<br>R2 bucket"]\n', put: ALERT_BOX },
		],
	},
	{
		by: ME,
		says: "connected dead_letters to alert_on_call",
		changes: [{ after: "  retrier -->|after 6 attempts| dead_letters\n", put: ALERT_ARROW }],
	},
];

/**
 * d5 and d6: the person's two edits from another tab, the boxes where d1 puts them, then Sam's eight,
 * and his pointer by the label, right of the arrow from retrier down to DEAD_LETTERS.
 */
export const SAM_AFTER_ALERT: RoomScript = {
	people: [SAM],
	edits: [
		...alertAdded(D1_PLACES),
		{ by: SAM, says: "relabelled the arrow retrier to dead_letters", changes: [EIGHT] },
	],
	pointers: [{ by: SAM, at: { x: 455, y: 300 } }],
};

/** Sam in the rollout's room (d3): "On for everyone" made two days, and his pointer at its end. */
export const SAM_ON_THE_ROLLOUT: RoomScript = {
	people: [SAM],
	edits: [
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
};

/** A review of one diagram, sent `minutes` ago and waiting on the person. */
const diagramReview = (
	id: string,
	minutes: number,
	title: string,
	summary: string,
	source: string,
): ReviewAsk => ({
	id,
	kind: "review",
	plan: false,
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	client: CLIENT,
	owner: ME.id,
	...OWN,
	thread: [],
	createdAt: ago(minutes),
	updatedAt: ago(minutes),
	prompt: { title, summary, content: [{ type: "diagram", syntax: "mermaid", source }] },
});

/** Board 1, as 4IX-0, d1 and d5 show it: the webhook retries as the agent proposes them, round 1. */
export const boardOne = (id: string, source = BOARD_1): ReviewAsk =>
	diagramReview(
		id,
		5,
		"Webhook retries: proposed architecture",
		"Failed webhooks go to a queue and retry with backoff; after six attempts they're kept in R2. Move, rename or add boxes and I'll read the diagram back with your reply.",
		source,
	);

/** Board d2's sequence. */
export const sequenceReview = (id: string): ReviewAsk =>
	diagramReview(
		id,
		5,
		"Webhook retries: proposed sequence",
		"Stripe gets its 200 before the apply. A failed apply goes to RETRIES, and the retrier applies it again by event id. Move or reword messages and I'll read the sequence back with your reply.",
		D2_SEQUENCE,
	);

/** Board d3's rollout. */
export const rolloutReview = (id: string): ReviewAsk =>
	diagramReview(
		id,
		5,
		"Webhook retries: proposed rollout",
		"Two weeks from the queue to the old path gone, with a day at 10% of events before everyone. Drag bars or rename tasks and I'll read the plan back with your reply.",
		D3_GANTT,
	);

/** Board d4's chart. */
export const queueLimitReview = (id: string): ReviewAsk =>
	diagramReview(
		id,
		5,
		"Webhook retries: proposed queue limit",
		"Failed applies a day for the first four months, against the queue's limit. Change any number and I'll redo the limit from yours.",
		D4_CHART,
	);

/** The person's note on the box they added, sent with round 1's request for changes. */
const NOTE_ON_THE_ALERT = "PagerDuty, not Slack, for this one?";

/**
 * Board 1's round 2: the person asked for changes with their two edits and a note on the box they
 * added; the agent took both, answered the note, and sent the diagram again as they left it.
 */
const boardOneRoundTwo = (id: string): ReviewAsk => {
	const first = boardOne(id);

	return {
		...first,
		version: 2,
		createdAt: ago(40),
		updatedAt: ago(6),
		prompt: {
			...first.prompt,
			summary:
				"Round 2: your Alert on-call box and its arrow are in, where you put them. It posts to Slack first; PagerDuty pages only once dead letters pile up.",
			content: [{ type: "diagram", syntax: "mermaid", source: BOARD_1_EDITED }],
		},
		thread: [
			{
				author: "human",
				by: ME,
				at: ago(20),
				reply: {
					outcome: "changes_requested",
					version: 1,
					notes: [{ on: { block: 1, region: "alert_on_call" }, text: NOTE_ON_THE_ALERT }],
					diagrams: [{ block: 1, source: BOARD_1_EDITED }],
				},
			},
			{
				author: "agent",
				at: ago(6),
				message: "Kept your box and its arrow as you placed them.",
				notes: [
					{
						id: "n1",
						reply:
							"Slack first: billing-ops reads it in hours. A page at 3am for one dead letter is too loud; I'd page past ten an hour.",
					},
				],
				replaced: { kind: "review", version: 1, prompt: first.prompt },
			},
		],
	};
};

/** Board 1 closed: approved with the person's two edits, as they left it. */
const boardOneApproved = (id: string, minutes: number): ReviewAsk => {
	const first = boardOne(id);

	return {
		...first,
		status: "closed",
		waiting: false,
		createdAt: ago(minutes + 20),
		updatedAt: ago(minutes),
		closedAt: ago(minutes),
		thread: [
			{
				author: "human",
				by: ME,
				at: ago(minutes),
				reply: {
					outcome: "approved",
					version: 1,
					diagrams: [{ block: 1, source: BOARD_1_EDITED }],
				},
			},
		],
	};
};

/** The agent's own change to the retry settings, written by hand with its hunk under-counted. */
const HAND_WRITTEN_DIFF = `--- a/src/webhooks/retry.ts
+++ b/src/webhooks/retry.ts
@@ -26,1 +26,2 @@
-export const MAX_ATTEMPTS = 5;
+export const MAX_ATTEMPTS = 6;
+export const BASE_DELAY_SECONDS = 2;
+export const JITTER_SECONDS = 1;
`;

/**
 * A review of each kind of block the playground has no other ask for: code, video, diagrams, and a
 * diff written by hand.
 */
const showcase = (
	id: string,
	minutes: number,
	title: string,
	summary: string,
	content: Extract<Ask, { kind: "review" }>["prompt"]["content"],
): Ask => ({
	id,
	kind: "review",
	plan: false,
	status: "awaiting_human",
	version: 1,
	waiting: false,
	project: "billing-api",
	client: CLIENT,
	owner: ME.id,
	...OWN,
	thread: [],
	createdAt: ago(minutes),
	updatedAt: ago(minutes),
	prompt: { title, summary, content },
});

/**
 * A plan with a table of its phases: two short columns beside a long one, the shape of table whose
 * short columns were once squeezed a letter to a line beside the comments.
 */
const PHASES_PLAN = `# Plan: control planes for the daemon

This replaces the old plan file. Tasks 1–17 keep their shape, with piece 2's domain changes folded in. Tasks 18–31 build the control planes, then move MCP, the CLI and the app onto them.

## The phases

| Phase | Tasks | What it builds |
| --- | --- | --- |
| A · Groundwork | 1–2 | Close-on-exec for daemon descriptors; rename the code to Loopback (keeping \`Vibe2\`, \`.vibe/\`, \`vibe2\`) |
| B · Domain | 3–17 | The ask, its versions and its notes as one model, with piece 2's changes folded in |
| C · Control planes | 18–31 | The control planes, then MCP, the CLI and the app moved onto them |
`;

/** How long dead letters could be kept, the middle way the agent added once asked. */
const RETENTION = [
	{ label: "30 days", description: "Enough to replay a bad deploy's failures, then gone." },
	{ label: "90 days", description: "A quarter: long enough for a monthly audit to find them." },
	{ label: "For good", description: "Every failed event, kept in R2 for audits." },
];

const RETENTION_CONTEXT =
	"Failed webhooks land in the DEAD_LETTERS bucket after their sixth attempt. Nothing reads them yet: they are there for replaying a bad deploy's failures by hand, and for the finance team's audits, which ask for any event that never applied. R2 storage is about a cent a gigabyte a month, and a dead letter is a few kilobytes, so even keeping every one is pennies.\n\nWhat changes is how long someone can come back for one. Thirty days covers a bad deploy found late. Anything longer is for audits, which look back a quarter at a time.";

/**
 * A review's round trip as a real one went: review kholfkhq in bison-post, on 24 Nov, a review of a
 * console's screenshots. Its comments' anchors and outcomes, the agent's message and its shape, and
 * the versions are as they were; the words are made neutral, and every picture is the playground's
 * pricing page. The person pinned three comments on round 1's pictures, and the agent answered with
 * a message, resolving one and replying on the other two (`consoleAnswered`). Then the person replied
 * on both and pinned two more, and the agent sent round 2 with all four resolved and nothing to say
 * beside it (`consoleRoundTwo`).
 */
const CONSOLE_ROUND_1: Extract<Ask, { kind: "review" }>["prompt"] = {
	title: "Console: the last square buttons are now the kit's pills",
	summary:
		"Every button the redesign missed now uses the kit's pill. These are screenshots of the console running on its mock data, one per place.\n\nOn your OK I'll commit and push.",
	content: [
		{ type: "image", uploadId: "u-pricing", caption: "Sign-in: Continue (the page you saw)" },
		{ type: "image", uploadId: "u-pricing", caption: "Add address: no domain yet" },
		{ type: "image", uploadId: "u-pricing", caption: "Add domain: accounts didn't load" },
		{ type: "image", uploadId: "u-pricing", caption: "Settings: delete the workspace" },
		{ type: "image", uploadId: "u-pricing", caption: "Billing: your data" },
	],
};

const CONSOLE_ROUND_2: Extract<Ask, { kind: "review" }>["prompt"] = {
	title: "Console: the old screens replaced with the redesign",
	summary:
		"Round 2. Each picture shows the design on the left and the build on the right.\n\n- **The old onboarding layout is deleted.** Add address and the Add domain failure now use the redesign's flow.\n- **Settings and Billing** are on the kit's rounded cards.\n\nOn your OK I'll commit, push and deploy the console.",
	content: [
		{
			type: "image",
			uploadId: "u-pricing",
			caption: "Add address: no domain yet (design | build)",
		},
		{ type: "image", uploadId: "u-pricing", caption: "Add domain: accounts didn't load" },
		{ type: "image", uploadId: "u-pricing", caption: "Settings: delete the workspace" },
	],
};

/** The person's three comments, pinned on round 1's pictures: the sign-in, no domain, the failed load. */
const consolePinned = (): Entry => ({
	author: "human",
	by: ME,
	at: ago(20),
	reply: {
		outcome: "changes_requested",
		version: 1,
		notes: [
			{ on: { block: 1, point: { x: 0.47, y: 0.52 } }, text: "Looks great!" },
			{
				on: { block: 3, point: { x: 0.44, y: 0.58 } },
				text: "What is this? It should never be shown. Are you telling me this is live?",
			},
			{
				on: { block: 2, point: { x: 0.58, y: 0.65 } },
				text: "This should never be shown either. This isn't live, is it?",
			},
		],
	},
});

/** The agent's answer on them: the first done, a reply on the other two, and its message. */
const consoleAnsweredOn = (): Entry => ({
	author: "agent",
	at: ago(9),
	message:
		"Both screens you flagged are live today, and have been since the redesign shipped. They're the old layout, which the redesign kept for screens no design drew. This button change didn't add them; it only swapped their buttons.\n\nThe fix: I draw each of those screens on the redesigned kit, you pick, I build them, and the old layout is deleted. That covers Add address (no domain, waiting on DNS, choose a domain) and the Add domain load failure.\n\nMeanwhile the button change itself is ready. Should I ship it now and draw the screens next, or hold it and ship it all together?",
	notes: [
		{ id: "n1", done: true },
		{
			id: "n2",
			reply:
				"Yes, it's live, and has been since before this work. It's the old layout, kept for screens no design drew. This one is Add domain when your accounts fail to load, so it's rare, but reachable. My change only swapped its button.",
		},
		{
			id: "n3",
			reply:
				"Yes, this one is live too, and easier to reach. It's Add address for a workspace with no domain set up yet. The same old layout also shows while its domains wait on DNS.",
		},
	],
});

/** The review the console's screenshots asked for, as its agent first sent it. */
const consoleReview = (id: string, minutes: number): Extract<Ask, { kind: "review" }> => ({
	id,
	kind: "review",
	plan: false,
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "console",
	client: CLIENT,
	owner: ME.id,
	...OWN,
	thread: [],
	createdAt: ago(40),
	updatedAt: ago(minutes),
	blocking: "Commit, push and deploy of the button change",
	prompt: CONSOLE_ROUND_1,
});

/** Round 1, after the agent answered: the person's to read. */
const consoleAnswered = (): Ask => ({
	...consoleReview("r-console", 9),
	thread: [consolePinned(), consoleAnsweredOn()],
});

/** Round 2: the person replied on n2 and n3 and pinned n4 and n5; the agent resolved all four. */
const consoleRoundTwo = (): Ask => ({
	...consoleReview("r-console-2", 3),
	version: 2,
	prompt: CONSOLE_ROUND_2,
	thread: [
		consolePinned(),
		consoleAnsweredOn(),
		{
			author: "human",
			by: ME,
			at: ago(6),
			reply: {
				outcome: "changes_requested",
				version: 1,
				notes: [
					{
						on: { block: 4, point: { x: 0.4, y: 0.65 } },
						text: "This isn't in line with the design either: no square boxes.",
					},
					{
						on: { block: 5, point: { x: 0.5, y: 0.33 } },
						text: "Square here too. I thought the paywall was done.",
					},
				],
				replies: [
					{ note: "n2", text: "We need to fix this soon, in line with the designs we have." },
					{ note: "n3", text: "Same here: fix it in line with the designs we have." },
				],
			},
		},
		{
			author: "agent",
			at: ago(3),
			notes: [
				{ id: "n2", done: true },
				{ id: "n3", done: true },
				{ id: "n4", done: true },
				{ id: "n5", done: true },
			],
			replaced: { kind: "review", version: 1, prompt: CONSOLE_ROUND_1 },
		},
	],
});

/**
 * What a playground's workspace opens with: its asks, those open and those closed, and the people and
 * groups its Share control offers; Sam alone, and no groups, where it says none.
 */
export interface Fixtures {
	readonly open: Array<Ask>;
	readonly recent: Array<Ask>;
	readonly people?: ReadonlyArray<Actor>;
	readonly groups?: ReadonlyArray<Group>;
	/** What a diagram's room holds before the person opens it, by the ask's id. */
	readonly rooms?: ReadonlyMap<string, RoomScript>;
}

/**
 * What the playground's team workspace opens with: the asks from the design, and a few already
 * answered; its twelve people and twelve groups. Sam's question on the Postgres host is shared with
 * no one, the webhook retries review with Design, and the staging deploy is his Claude Code's own
 * permission prompt, which Share offers only for others to see.
 */
/** A pipeline Claude Code runs through 1Password's `op run`, as orbit-one's asked. */
const LONG_PIPE =
	"op run --env-file=.env.production -- pnpm --filter @orbit/api exec wrangler d1 execute orbit-prod --remote --command \"SELECT id, email, created_at FROM users WHERE created_at > '2026-11-01' ORDER BY created_at DESC\" | tail -n 40 | cut -d'|' -f2-4";

/** A command past 400 characters. */
const LONG_400 =
	"cd /Users/sam/code/orbit-one && op run --env-file=.env.production -- node scripts/backfill.ts --from 2026-01-01 --to 2026-11-28 --batch-size 500 --concurrency 4 --tables users,sessions,devices,readings,alerts,firmware_versions --dry-run=false --log-level debug --retry-failed 3 --report-to /tmp/orbit-backfill-report.json 2>&1 | tee /tmp/orbit-backfill.log | grep -E 'ERROR|WARN|done' | tail -n 100 | cut -c1-200";

/** Sam's Claude Code in orbit-one asking to run `command`, `minutes` ago, worded as the server words it. */
const longCommandPrompt = (
	id: string,
	minutes: number,
	command: string,
): Fixtures["open"][number] => ({
	id,
	kind: "question",
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "orbit-one",
	client: CLIENT,
	owner: ME.id,
	...own(UNSHARED, true),
	thread: [],
	createdAt: ago(minutes),
	updatedAt: ago(minutes),
	prompt: {
		questions: [
			{ question: `Run "${command}"?`, options: [{ label: "Allow" }, { label: "Deny" }] },
		],
	},
	permission: {
		tool: "Bash",
		input: JSON.stringify({ command, description: "Read the newest sign-ups from production." }),
		cwd: "/Users/sam/code/orbit-one",
	},
});

export const fixtures = (): Fixtures => ({
	people: TEAM,
	groups: GROUPS,
	rooms: new Map([
		["d-architecture", SAM_ON_BOARD_1],
		["d-rollout", SAM_ON_THE_ROLLOUT],
	]),
	open: [
		consoleAnswered(),
		consoleRoundTwo(),
		{
			id: "q-postgres",
			kind: "question",
			status: "awaiting_human",
			version: 1,
			waiting: true,
			blocking: "creating the production database",
			project: "billing-api",
			client: CLIENT,
			owner: ME.id,
			...OWN,
			thread: [],
			createdAt: ago(2),
			updatedAt: ago(2),
			prompt: {
				questions: [
					{
						question: "Which Postgres host should billing-api use in production?",
						options: [
							{
								label: "Neon, on the Scale plan",
								description:
									"Same as staging. Preview branches, point-in-time recovery, Frankfurt.",
							},
							{
								label: "Supabase, on Pro",
								description:
									"Auth and storage we wouldn't use. Point-in-time recovery is an add-on.",
							},
							{
								label: "Crunchy Bridge",
								description: "Postgres only. The strongest backups and support, but no branching.",
							},
						],
					},
				],
				context:
					"Staging runs on Neon's free tier. Production needs point-in-time recovery and a region in the EU. I've narrowed it to three, and all of them work with the current Drizzle setup, so switching later is a connection string.",
			},
		},
		{
			id: "r-webhooks",
			kind: "review",
			plan: false,
			status: "awaiting_human",
			version: 1,
			waiting: true,
			project: "billing-api",
			client: CLIENT,
			owner: ME.id,
			...own(DESIGN_ANSWERS),
			thread: [],
			createdAt: ago(14),
			updatedAt: ago(14),
			prompt: {
				title: "Retry failed webhooks with backoff",
				summary:
					"Failed Stripe webhooks now go to a queue and retry with backoff: six attempts over about two minutes, then dead letters.",
				content: [
					{ type: "diff", diff: RETRY_DIFF },
					{
						type: "markdown",
						text: "The consumer is new. It reads the event back from `EVENTS`, so a retry never depends on Stripe sending it again.",
					},
					{ type: "diff", diff: CONSUMER_DIFF },
					{ type: "diff", diff: CONFIG_DIFF },
				],
			},
		},
		{
			id: "r-pricing",
			kind: "review",
			plan: false,
			status: "awaiting_human",
			version: 1,
			waiting: false,
			project: "marketing-site",
			client: CLIENT,
			owner: ME.id,
			...OWN,
			thread: [],
			createdAt: ago(62),
			updatedAt: ago(62),
			prompt: {
				title: "Pricing page copy, second pass",
				summary: "Shorter, and the plan names match the dashboard now.",
				content: [
					{
						type: "markdown",
						text: "## Start free\n\nEvery workspace gets a generous allowance of asks each month. Bring your own agents: Claude Code, Codex, Cursor, or anything that speaks MCP.\n\n## Team\n\nShared inboxes, members and roles, and a history you can search. Billed per seat, monthly or yearly.\n\n- Unlimited workspaces\n- Sign in with your company's identity provider\n- Priority support",
					},
				],
			},
		},
		// Sam's Claude Code asking permission: a hook's ask, which only Sam may answer, and shares only
		// for others to see.
		{
			id: "q-deploy-staging",
			kind: "question",
			status: "awaiting_human",
			version: 1,
			waiting: true,
			project: "billing-api",
			client: CLIENT,
			owner: ME.id,
			...own(UNSHARED, true),
			thread: [],
			createdAt: ago(5),
			updatedAt: ago(5),
			prompt: {
				questions: [
					{
						question: 'Run "wrangler deploy --env staging"?',
						options: [{ label: "Allow" }, { label: "Deny" }],
					},
				],
			},
			permission: {
				tool: "Bash",
				input: JSON.stringify({ command: "wrangler deploy --env staging" }),
				cwd: "/Users/sam/code/billing-api",
			},
		},
		// Long commands as a title, as an inbox drew them (2026-11-28): a pipeline through 1Password's
		// `op run`, and one past 400 characters.
		longCommandPrompt("q-long-pipe", 3, LONG_PIPE),
		longCommandPrompt("q-long-400", 4, LONG_400),
		// Asked back, and answered with a change: the agent's answer and the new choice it added.
		{
			id: "q-retention",
			kind: "question",
			status: "awaiting_human",
			version: 2,
			waiting: true,
			project: "billing-api",
			client: CLIENT,
			owner: ME.id,
			...OWN,
			createdAt: ago(20),
			updatedAt: ago(8),
			prompt: {
				questions: [{ question: "How long should dead letters be kept?", options: RETENTION }],
				context: RETENTION_CONTEXT,
			},
			thread: [
				{
					author: "human",
					reply: { outcome: "follow_up", question: "Does R2 charge to read them back?" },
					at: ago(12),
					by: ME,
				},
				{
					author: "agent",
					message:
						"No: R2 has no egress fees, so reading a dead letter back costs nothing. I've added 90 days as a middle way.",
					replaced: {
						kind: "question",
						version: 1,
						prompt: {
							questions: [
								{
									question: "How long should dead letters be kept?",
									options: RETENTION.filter((option) => option.label !== "90 days"),
								},
							],
							context: RETENTION_CONTEXT,
						},
					},
					at: ago(8),
				},
			],
		},
		// Choices with pictures, any of which can be ticked.
		{
			id: "q-launch-shots",
			kind: "question",
			status: "awaiting_human",
			version: 1,
			waiting: false,
			project: "marketing-site",
			client: CLIENT,
			owner: ME.id,
			...OWN,
			thread: [],
			createdAt: ago(30),
			updatedAt: ago(30),
			prompt: {
				questions: [
					{
						question: "Which shots of the pricing page go in the launch post?",
						multiSelect: true,
						options: [
							{
								label: "The whole page",
								description: "Both plans side by side, as a visitor first sees them.",
								image: "u-pricing",
							},
							{
								label: "The Pro card alone",
								description: "Cropped to the card, for the post's header.",
								image: "u-pricing",
							},
						],
					},
				],
			},
		},
		// Priya's, shared with the workspace without letting anyone else decide: Sam may ask back, and
		// nothing more, as the server stamps it for Sam.
		{
			id: "q-priya-flags",
			kind: "question",
			status: "awaiting_human",
			version: 1,
			waiting: true,
			project: "billing-api",
			client: CLIENT,
			owner: PRIYA.id,
			raisedBy: PRIYA,
			audience: PRIYAS_AUDIENCE,
			permissions: permissionsOf(
				{ owner: PRIYA.id, hook: false, audience: PRIYAS_AUDIENCE },
				{ id: ME.id, groups: [] },
			),
			thread: [],
			createdAt: ago(3),
			updatedAt: ago(3),
			prompt: {
				questions: [
					{
						question: "Ship the retry queue behind a flag first?",
						options: [{ label: "Behind a flag" }, { label: "Straight on" }],
					},
				],
			},
		},
		// Priya's Claude Code asking permission, shared with the workspace: a hook's ask, which Sam only
		// sees.
		{
			id: "q-priya-deploy",
			kind: "question",
			status: "awaiting_human",
			version: 1,
			waiting: true,
			project: "billing-api",
			client: CLIENT,
			owner: PRIYA.id,
			raisedBy: PRIYA,
			audience: PRIYAS_AUDIENCE,
			permissions: permissionsOf(
				{ owner: PRIYA.id, hook: true, audience: PRIYAS_AUDIENCE },
				{ id: ME.id, groups: [] },
			),
			thread: [],
			createdAt: ago(2),
			updatedAt: ago(2),
			prompt: {
				questions: [
					{
						question: 'Run "wrangler deploy --env production"?',
						options: [{ label: "Allow" }, { label: "Deny" }],
					},
				],
			},
			permission: {
				tool: "Bash",
				input: JSON.stringify({ command: "wrangler deploy --env production" }),
				cwd: "/Users/priya/code/billing-api",
			},
		},
		// Tom's, shared with the workspace as Priya's are, from a project whose long name a row's line
		// can't hold beside the chip that says whose answer it waits for.
		{
			id: "q-tom-gateway",
			kind: "question",
			status: "awaiting_human",
			version: 1,
			waiting: true,
			project: "billing-api-gateway-service",
			client: CLIENT,
			owner: TOM.id,
			raisedBy: TOM,
			audience: PRIYAS_AUDIENCE,
			permissions: permissionsOf(
				{ owner: TOM.id, hook: false, audience: PRIYAS_AUDIENCE },
				{ id: ME.id, groups: [] },
			),
			thread: [],
			createdAt: ago(5),
			updatedAt: ago(5),
			prompt: {
				questions: [
					{
						question: "Rotate the gateway's signing key tonight?",
						options: [{ label: "Tonight" }, { label: "Next week" }],
					},
				],
			},
		},
		{
			id: "q-v1-routes",
			kind: "question",
			status: "awaiting_agent",
			version: 1,
			waiting: false,
			project: "billing-api",
			client: CLIENT,
			owner: ME.id,
			...OWN,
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
		showcase(
			"x-code",
			40,
			"Backoff for the retry queue",
			"The plan's step, the code that does it, and the change as the agent wrote it.",
			[
				{
					type: "markdown",
					filename: "docs/plan.md",
					text: "## Steps\n\n3. Retry with exponential backoff, waiting 2, 4, 8, 16, 32, then 64 seconds: six attempts, a little over two minutes.",
				},
				{
					type: "code",
					filename: "src/webhooks/retry.ts",
					language: "typescript",
					startLine: 23,
					code: "/** Seconds before an attempt: 2, 4, 8, 16, 32, 64, plus up to a second of jitter. */\nexport const backoff = (attempt: number) => 2 ** attempt + Math.random();\n\nexport const MAX_ATTEMPTS = 6;",
				},
				// A diff the agent wrote by hand, its hunk counting two new lines where it gives three, as
				// an agent's can: the third is drawn unnumbered, as no note may be on it.
				{ type: "diff", diff: HAND_WRITTEN_DIFF },
			],
		),
		showcase(
			"x-video",
			45,
			"Upgrade button, hover state",
			"A clip from the prototype, closing in on the upgrade button.",
			[
				{
					type: "video",
					uploadId: "u-pricing-clip",
					caption: "Pricing page prototype, 4 seconds",
				},
			],
		),
		// A review of words and diagrams: each diagram is drawn in place, with Edit to open it in
		// diagram mode.
		showcase(
			"x-diagram",
			50,
			"Where a failed webhook goes",
			"Where it starts, and where it ends up once it has failed six times.",
			[
				{
					type: "markdown",
					text: "A webhook that fails to apply goes to `RETRIES`, and the retrier tries it again with backoff.",
				},
				{ type: "diagram", syntax: "mermaid", source: FLOW, caption: "Where it starts" },
				{
					type: "markdown",
					text: "After the sixth attempt it is kept in R2, for replaying by hand.",
				},
				{
					type: "diagram",
					syntax: "mermaid",
					source: DEAD_LETTER_FLOW,
					caption: "Where it ends up",
				},
			],
		),
		// Diagram mode: a review of one Mermaid diagram, of each family. Board 1 at round 1 has Sam in
		// its room (d5), as has the rollout (d3).
		boardOne("d-architecture"),
		sequenceReview("d-sequence"),
		rolloutReview("d-rollout"),
		queueLimitReview("d-queue-limit"),
		diagramReview(
			"d-outcomes",
			25,
			"Where the first week's webhooks ended up",
			"Nearly all landed first time. Change any number and I'll check it against the logs.",
			OUTCOMES_PIE,
		),
		diagramReview(
			"d-branches",
			30,
			"How the retry queue lands on main",
			"Its own branch, merged once the retrier works. Change it in the source and I'll follow yours.",
			RETRIES_GIT,
		),
		boardOneRoundTwo("d-architecture-2"),
		// A wide release flowchart for the person to edit, with labels that wrap, a decision and a group.
		diagramReview(
			"d-release",
			8,
			"Release: proposed rollout",
			"The canary goes first, then each worker moves once errors hold steady for a minute. Move, connect or reshape boxes and I'll read the chart back with your reply.",
			RELEASE_FLOW,
		),
		// A plan with a table of its phases, for the person to approve.
		{
			id: "x-table",
			kind: "review",
			plan: true,
			status: "awaiting_human",
			version: 1,
			waiting: true,
			project: "loopback",
			client: CLIENT,
			owner: ME.id,
			...OWN,
			thread: [],
			createdAt: ago(55),
			updatedAt: ago(55),
			prompt: {
				title: "Plan: control planes for the daemon",
				content: [
					{ type: "markdown", filename: "~/.claude/plans/control-planes.md", text: PHASES_PLAN },
				],
			},
		},
	],
	recent: [
		boardOneApproved("c-architecture", 65),
		expired("c-expired", "Pin the Stripe API version in the webhook handler?", "billing-api", 70),
		closed("c-1", "Use Workers Cache for the marketing site?", "marketing-site", 95),
		// Shared with Backend while it was open: its card says so, and offers no Share.
		closed("c-2", "Name the dead-letter bucket", "billing-api", 140, {
			workspace: false,
			groups: ["g-backend"],
			canDecide: true,
		}),
		closed("c-3", "Ship the OG card as D?", "marketing-site", 210),
		closed("c-4", "Split the edge from the core now or after 0.8?", "loopback", 320),
		closed("c-5", "Drop Node 20 from CI?", "loopback", 600),
		closed("c-6", "Which region first?", "billing-api", 1500),
	],
});

/**
 * The team workspace as a deployment that lists no people holds it: the same asks, and no one to put
 * in a group, as the client reads an empty `/people`.
 */
export const noPeopleFixtures = (): Fixtures => ({ ...fixtures(), people: [], groups: [] });

/** What a workspace of the person's own opens with: one question waiting on them. */
export const soloFixtures = (): Fixtures => ({
	open: [
		{
			id: "q-solo",
			kind: "question",
			status: "awaiting_human",
			version: 1,
			waiting: true,
			project: "dotfiles",
			client: CLIENT,
			owner: ME.id,
			...OWN,
			thread: [],
			createdAt: ago(4),
			updatedAt: ago(4),
			prompt: {
				questions: [
					{
						question: "Move the shell config to fish, or stay on zsh?",
						options: [{ label: "Fish" }, { label: "Stay on zsh" }],
					},
				],
			},
		},
	],
	recent: [],
});

/** What a workspace just made opens with: nothing yet. */
export const emptyFixtures = (): Fixtures => ({
	open: [],
	recent: [],
});

function closed(
	id: string,
	question: string,
	project: string,
	minutes: number,
	audience: Audience = UNSHARED,
): Ask {
	return {
		id,
		kind: "question",
		status: "closed",
		version: 1,
		waiting: false,
		project,
		client: CLIENT,
		owner: ME.id,
		...own(audience),
		createdAt: ago(minutes + 5),
		updatedAt: ago(minutes),
		closedAt: ago(minutes),
		prompt: { questions: [{ question, options: [{ label: "Yes" }, { label: "No" }] }] },
		thread: [
			{
				author: "human",
				reply: { outcome: "answered", version: 1, answers: [{ question: "1", selected: ["Yes"] }] },
				at: ago(minutes),
			},
		],
	};
}

/**
 * A question the server closed itself (`expiry`): its agent went away and nothing waited on it for an
 * hour. The close's words are the server's, which the inbox shows as they come.
 */
function expired(id: string, question: string, project: string, minutes: number): Ask {
	return {
		id,
		kind: "question",
		status: "closed",
		version: 1,
		waiting: false,
		project,
		client: CLIENT,
		owner: ME.id,
		...OWN,
		createdAt: ago(minutes + 65),
		updatedAt: ago(minutes),
		closedAt: ago(minutes),
		prompt: { questions: [{ question, options: [{ label: "Pin it" }, { label: "Leave it" }] }] },
		thread: [
			{ author: "agent", closed: "The agent didn't respond.", origin: "expiry", at: ago(minutes) },
		],
	};
}
