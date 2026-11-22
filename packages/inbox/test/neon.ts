import type { ActionAsk, Actor, QuestionAsk, ReviewAsk } from "@loopbacktools/client";
import { stamped } from "./host.tsx";

/** The person searching, as `whoami` names them. */
export const ME: Actor = { id: "me", name: "Zane Brooks" };

/** The boards' own day: a Wednesday afternoon, 18 November 2026. */
export const WEDNESDAY = new Date(2026, 10, 18, 14, 12);

/** `days` and `minutes` before WEDNESDAY. */
export const before = (days: number, minutes = 0): string =>
	new Date(WEDNESDAY.getTime() - days * 86_400_000 - minutes * 60_000).toISOString();

const common = {
	version: 1,
	waiting: false,
	project: "billing-api",
	client: "claude-code 2.0.31",
	owner: ME.id,
	...stamped(ME.id),
} as const;

const HOSTS = [
	{
		label: "Neon, on the Scale plan",
		description: "Same as staging. Preview branches, point-in-time recovery, Frankfurt.",
	},
	{ label: "Supabase, on Pro", description: "Auth and storage we wouldn't use." },
	{ label: "Crunchy Bridge", description: "Postgres only. The strongest backups and support." },
];

/** EJ6-0's first result: one question, answered on 12 Nov with a comment, archived since. */
export const answeredHost: QuestionAsk = {
	...common,
	id: "q-host",
	kind: "question",
	status: "closed",
	createdAt: before(6, 10),
	updatedAt: before(6),
	closedAt: before(6),
	archivedAt: before(2),
	prompt: {
		questions: [
			{
				question: "Which Postgres host should billing-api use in production?",
				header: "Host",
				options: HOSTS,
			},
		],
		context:
			"Staging runs on Neon's free tier. Production needs point-in-time recovery and a region in the EU.",
	},
	thread: [
		{
			author: "human",
			by: ME,
			at: before(6),
			reply: {
				outcome: "answered",
				version: 1,
				answers: [{ question: "Host", selected: ["Neon, on the Scale plan"] }],
				comment: "The Scale plan is fine for now. Look again when the database passes 10 GB.",
			},
		},
	],
};

/** EJ6-0's second: three questions, answered an hour ago, one in the person's own words. */
export const answeredMany: QuestionAsk = {
	...common,
	id: "q-many",
	kind: "question",
	status: "closed",
	createdAt: before(0, 68),
	updatedAt: before(0, 60),
	closedAt: before(0, 60),
	prompt: {
		questions: [
			{
				question: "Which Postgres host should billing-api use?",
				header: "Database",
				options: HOSTS,
			},
			{
				question: "Which region should the production database run in?",
				header: "Region",
				options: [{ label: "Frankfurt" }, { label: "London" }],
			},
			{
				question: "What should run before each deploy?",
				header: "Checks",
				multiSelect: true,
				options: [{ label: "Migrations dry run" }, { label: "Backup snapshot" }],
			},
		],
		context: "Staging runs on Neon's free tier.",
	},
	thread: [
		{
			author: "human",
			by: ME,
			at: before(0, 60),
			reply: {
				outcome: "answered",
				version: 1,
				answers: [
					{ question: "Database", selected: ["Neon, on the Scale plan"] },
					{ question: "Region", selected: [], text: "Frankfurt, with a read replica in London" },
					{ question: "Checks", selected: ["Migrations dry run", "Backup snapshot"] },
				],
			},
		},
	],
};

/** EJ6-0's third: an action done on 13 Nov, its second step the one that names Neon. */
export const neonAction: ActionAsk = {
	...common,
	id: "a-neon",
	kind: "action",
	status: "closed",
	createdAt: before(5, 30),
	updatedAt: before(5),
	closedAt: before(5),
	prompt: {
		title: "Add the Neon connection string to the vault",
		steps: [
			"1. Open the production branch in the dashboard",
			"2. Copy the pooled URL from the Neon console",
			"3. Save it in the vault as DATABASE_URL",
		].join("\n"),
	},
	thread: [
		{
			author: "human",
			by: ME,
			at: before(5),
			reply: { outcome: "done", version: 1, note: "Saved, and staging reads it too." },
		},
	],
};

/** EJ6-0's fourth: a review approved on 10 Nov, whose summary names Neon. */
export const previewReview: ReviewAsk = {
	...common,
	id: "r-preview",
	kind: "review",
	plan: false,
	status: "closed",
	createdAt: before(8, 30),
	updatedAt: before(8),
	closedAt: before(8),
	prompt: {
		title: "Preview branches for every pull request",
		summary:
			"Each pull request gets a Neon branch\n\nIt is deleted when the pull request merges, so nothing is left running.",
		content: [{ type: "markdown", text: "A workflow creates the branch and a comment links it." }],
	},
	thread: [{ author: "human", by: ME, at: before(8), reply: { outcome: "approved", version: 1 } }],
};

/** A review that names Neon in its title and nowhere else. */
export const titleOnly: ReviewAsk = {
	...previewReview,
	id: "r-title",
	prompt: {
		title: "Move staging to Neon",
		content: [{ type: "markdown", text: "Swap the connection string and run the migrations." }],
	},
};

/** An open question that names Neon in its question and its first choice. */
export const neonQuestion: QuestionAsk = {
	...common,
	id: "q-neon",
	kind: "question",
	status: "awaiting_human",
	waiting: true,
	createdAt: before(0, 5),
	updatedAt: before(0, 5),
	prompt: {
		questions: [
			{
				question: "Should staging move to Neon before production does?",
				options: [
					{ label: "Neon, on the Scale plan", description: "Same as production will be." },
					{ label: "Stay on RDS" },
				],
			},
		],
		context: "Staging runs on RDS today.",
	},
	thread: [],
};

/** A plan Claude Code finished, waiting on the person, its markdown `text`. */
export const neonPlan = (id: string, text: string): ReviewAsk => ({
	...common,
	id,
	kind: "review",
	plan: true,
	status: "awaiting_human",
	waiting: true,
	createdAt: before(0, 3),
	updatedAt: before(0, 3),
	prompt: {
		title: "Plan: move staging to Neon",
		content: [{ type: "markdown", filename: "~/.claude/plans/neon.md", text }],
	},
	thread: [],
});
