import { type Ask, numberBriefing } from "@loopbacktools/client";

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

/** What the playground's inbox opens with: the asks from the design, and a few already answered. */
export const fixtures = (): { readonly open: Ask[]; readonly recent: Ask[] } => ({
	open: [
		{
			id: "q-postgres",
			kind: "question",
			status: "awaiting_human",
			waiting: true,
			project: "billing-api",
			client: CLIENT,
			thread: [],
			createdAt: ago(2),
			updatedAt: ago(2),
			prompt: {
				question: "Which Postgres host should billing-api use in production?",
				context:
					"Staging runs on Neon's free tier. Production needs point-in-time recovery and a region in the EU. I've narrowed it to three, and all of them work with the current Drizzle setup, so switching later is a connection string.",
				options: [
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
				],
				multiple: false,
			},
		},
		{
			id: "r-webhooks",
			kind: "review",
			status: "awaiting_human",
			waiting: true,
			project: "billing-api",
			client: CLIENT,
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
			status: "awaiting_human",
			waiting: false,
			project: "marketing-site",
			client: CLIENT,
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
		{
			id: "b-space-rename",
			kind: "briefing",
			status: "awaiting_human",
			waiting: false,
			project: "loopback",
			client: CLIENT,
			thread: [],
			createdAt: ago(180),
			updatedAt: ago(180),
			prompt: numberBriefing({
				title: "What changed in the Space rename",
				summary:
					"Workspace is now Space everywhere in the core. Three parts, and one call for you.",
				sections: [
					{
						title: "Storage",
						points: [
							{
								title: "The Durable Object class is Space",
								detail: "Renamed with a migration, so existing spaces keep their data.",
							},
							{
								title: "The bucket keeps its name",
								detail: "Renaming an R2 bucket means copying it.",
							},
						],
					},
					{
						title: "API",
						points: [
							{ title: "Routes say space, and the old ones redirect" },
							{
								title: "Should the redirects go in 0.9?",
								detail: "Nothing calls them that we know of. I'd remove them.",
							},
						],
					},
				],
			}),
		},
		{
			id: "q-v1-routes",
			kind: "question",
			status: "awaiting_agent",
			waiting: false,
			project: "billing-api",
			client: CLIENT,
			createdAt: ago(9),
			updatedAt: ago(6),
			prompt: {
				question: "Keep the old /v1 routes for one more release?",
				options: [{ label: "Keep them" }, { label: "Remove them" }],
				multiple: false,
			},
			thread: [
				{
					author: "human",
					reply: { outcome: "follow_up", question: "Who still calls them?" },
					at: ago(6),
				},
			],
		},
	],
	recent: [
		closed("c-1", "Use Workers Cache for the marketing site?", "marketing-site", 95),
		closed("c-2", "Name the dead-letter bucket", "billing-api", 140),
		closed("c-3", "Ship the OG card as D?", "marketing-site", 210),
		closed("c-4", "Split the edge from the core now or after 0.8?", "loopback", 320),
		closed("c-5", "Drop Node 20 from CI?", "loopback", 600),
		closed("c-6", "Which region first?", "billing-api", 1500),
	],
});

/** What a workspace of the person's own opens with: one question waiting on them. */
export const soloFixtures = (): { readonly open: Ask[]; readonly recent: Ask[] } => ({
	open: [
		{
			id: "q-solo",
			kind: "question",
			status: "awaiting_human",
			waiting: true,
			project: "dotfiles",
			client: CLIENT,
			thread: [],
			createdAt: ago(4),
			updatedAt: ago(4),
			prompt: {
				question: "Move the shell config to fish, or stay on zsh?",
				options: [{ label: "Fish" }, { label: "Stay on zsh" }],
				multiple: false,
			},
		},
	],
	recent: [],
});

/** What a workspace just made opens with: nothing yet. */
export const emptyFixtures = (): { readonly open: Ask[]; readonly recent: Ask[] } => ({
	open: [],
	recent: [],
});

function closed(id: string, question: string, project: string, minutes: number): Ask {
	return {
		id,
		kind: "question",
		status: "closed",
		waiting: false,
		project,
		client: CLIENT,
		createdAt: ago(minutes + 5),
		updatedAt: ago(minutes),
		closedAt: ago(minutes),
		prompt: { question, options: [{ label: "Yes" }, { label: "No" }], multiple: false },
		thread: [
			{ author: "human", reply: { outcome: "answered", selected: ["Yes"] }, at: ago(minutes) },
		],
	};
}
