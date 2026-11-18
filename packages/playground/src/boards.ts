import type { Ask, Question, QuestionAsk, Reply, ReviewAsk } from "@loopbacktools/client";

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

const common = {
	version: 1,
	waiting: false,
	project: "billing-api",
	client: CLIENT,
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
const severalQuestions = (regions: readonly { label: string; description: string }[]) => [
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

/** A question ask the person closed by picking `picked`. */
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

/** An ask closed, `minutes` ago, by the person's `reply`. */
function closed<A extends Exclude<Ask, { readonly kind: "unknown" }>>(
	ask: A,
	reply: Reply,
	minutes: number,
): A {
	return {
		...ask,
		status: "closed",
		closedAt: ago(minutes),
		thread: [...ask.thread, { author: "human", reply, at: ago(minutes) }],
	};
}

/**
 * What the playground's Boards workspace opens with: an ask for each approved board, with the id
 * `b-<board id, lower case, without "-0">` (8KZ-0 is `b-8kz`), built from when the playground opened
 * so that ages read as the board's. `boards-index.ts` says where each is shown.
 *
 * The rows the boards' sidebars show besides their own ask have ids of `s-…`: a task whose board is
 * one of those rows takes it over under its board's id. A board's own ask is filled in by the task
 * that draws its kind: until then it shows the sidebar's row.
 */
export const boardFixtures = (): { readonly open: Ask[]; readonly recent: Ask[] } => ({
	open: [
		// Permission prompts, DG8-0: a command to run (Task 11 makes it a permission prompt).
		{
			...common,
			id: "b-dg8",
			kind: "question",
			status: "awaiting_human",
			waiting: true,
			createdAt: ago(0),
			updatedAt: ago(0),
			prompt: { questions: [{ question: 'Run "wrangler deploy --env production"?' }] },
		},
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
		// Snooze, EDG-0: snoozed until Thursday morning, its agent still blocked (Task 13).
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
		{
			...common,
			id: "s-retry",
			kind: "review",
			plan: false,
			status: "awaiting_human",
			waiting: true,
			createdAt: ago(14),
			updatedAt: ago(14),
			prompt: {
				title: "Retry failed webhooks with backoff",
				content: [
					{
						type: "markdown",
						text: "Failed Stripe webhooks go to a queue and retry with backoff: six attempts over about two minutes, then dead letters.",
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
	],
	// Twelve, as the boards' Recent counts.
	recent: [
		answered("s-recent-migrate", 'Run "pnpm db:migrate"?', "Allow", 120),
		approved("s-recent-pricing", "Pricing page copy, first pass", 180, "marketing-site"),
		answered("s-recent-cache", "Use Workers Cache for the marketing site?", "Yes", 240),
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
		{
			...common,
			id: "s-recent-sweep",
			kind: "review",
			plan: false,
			status: "closed",
			createdAt: ago(1600),
			updatedAt: ago(1560),
			closedAt: ago(1560),
			prompt: {
				title: "Retry webhooks with a cron sweep",
				content: [{ type: "markdown", text: "A cron sweep over failed webhooks, every minute." }],
			},
			thread: [{ author: "agent", closed: "Replaced by the retry queue", at: ago(1560) }],
		},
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
	],
});
