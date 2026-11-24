import { permissionsOf, UNSHARED } from "@loopbacktools/client";
import type { Ask } from "@loopbacktools/client";

/** The person signed in to the playground, whose store holds every ask in it. */
export const ME = { id: "person-1", name: "Sam Rivera" } as const;

/** Priya, a teammate, whose agent asks in the playground's workspace too. */
const PRIYA = { id: "person-priya", name: "Priya Shah" } as const;

/** What Priya shares with the workspace: everyone sees it, and only she decides. */
const PRIYAS_AUDIENCE = { workspace: true, groups: [], canDecide: false };

/**
 * What the server stamps on each of Sam's own asks as Sam reads it: raised by Sam's agent, shared
 * with no one, and every move Sam's, by the contract's rule for an ask's owner (`permissionsOf`).
 */
export const OWN = {
	raisedBy: ME,
	audience: UNSHARED,
	permissions: permissionsOf(
		{ owner: ME.id, hook: false, audience: UNSHARED },
		{ id: ME.id, groups: [] },
	),
};

/** A moment `minutes` before the playground opened. */
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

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

const DOT = `digraph retries {
  rankdir=LR;
  node [shape=box];
  Stripe -> Worker [label="webhook"];
  Worker -> RETRIES [label="fails"];
  RETRIES -> Retrier;
  Retrier -> DEAD_LETTERS [label="sixth failure"];
}`;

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

/** How long dead letters could be kept, the middle way the agent added once asked. */
const RETENTION = [
	{ label: "30 days", description: "Enough to replay a bad deploy's failures, then gone." },
	{ label: "90 days", description: "A quarter: long enough for a monthly audit to find them." },
	{ label: "For good", description: "Every failed event, kept in R2 for audits." },
];

const RETENTION_CONTEXT =
	"Failed webhooks land in the DEAD_LETTERS bucket after their sixth attempt. Nothing reads them yet: they are there for replaying a bad deploy's failures by hand, and for the finance team's audits, which ask for any event that never applied. R2 storage is about a cent a gigabyte a month, and a dead letter is a few kilobytes, so even keeping every one is pennies.\n\nWhat changes is how long someone can come back for one. Thirty days covers a bad deploy found late. Anything longer is for audits, which look back a quarter at a time.";

/** The asks a playground's inbox opens with: those open, and those closed. */
export interface Fixtures {
	readonly open: Array<Ask>;
	readonly recent: Array<Ask>;
}

/** What the playground's inbox opens with: the asks from the design, and a few already answered. */
export const fixtures = (): Fixtures => ({
	open: [
		{
			id: "q-postgres",
			kind: "question",
			status: "awaiting_human",
			version: 1,
			waiting: true,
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
			...OWN,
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
		showcase(
			"x-diagram",
			50,
			"Where a failed webhook goes",
			"Where it starts as Mermaid, and the whole way as dot.",
			[
				{ type: "diagram", syntax: "mermaid", source: FLOW, caption: "As Mermaid" },
				{ type: "diagram", syntax: "dot", source: DOT, caption: "As dot" },
			],
		),
	],
	recent: [
		expired("c-expired", "Pin the Stripe API version in the webhook handler?", "billing-api", 70),
		closed("c-1", "Use Workers Cache for the marketing site?", "marketing-site", 95),
		closed("c-2", "Name the dead-letter bucket", "billing-api", 140),
		closed("c-3", "Ship the OG card as D?", "marketing-site", 210),
		closed("c-4", "Split the edge from the core now or after 0.8?", "loopback", 320),
		closed("c-5", "Drop Node 20 from CI?", "loopback", 600),
		closed("c-6", "Which region first?", "billing-api", 1500),
	],
});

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

function closed(id: string, question: string, project: string, minutes: number): Ask {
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
