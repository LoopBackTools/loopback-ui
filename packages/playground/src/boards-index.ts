/**
 * The approved boards the playground draws, for the board harness to screenshot: where each is shown,
 * at which size, and what is on screen once it has drawn. It imports nothing, so node reads it as it
 * is.
 */
export interface Board {
	/** The Paper node id: "8KZ-0". */
	readonly id: string;
	/** The Paper page it is on, for the reviewer: "Agent tools · ask_question". */
	readonly page: string;
	/** Where the playground shows it: "/w/boards/asks/b-8kz". */
	readonly path: string;
	readonly viewport: "desktop" | "phone";
	/** Text on screen once it has drawn. */
	readonly ready: string;
	/** What to do before the shot: click an element by its accessible name, or type into a field by its label or placeholder. */
	readonly steps?: readonly (
		| { readonly click: string }
		| { readonly type: string; readonly into: string }
	)[];
}

const ASK_QUESTION = "Agent tools · ask_question";

/** On screen once a several-question card has drawn: its context. */
const SEVERAL_READY = "Everything here works with the current Drizzle setup";

/** Picking the first choice of 8FL-0's first question, by its number and label. */
const PICK_NEON = "1 Neon, on the Scale plan";

/** The open question's box for words. */
const OWN_WORDS = "Answer in your own words, or add a comment";

/** The dock's box. */
const COMMENT = "Add a comment, or ask a question back";

/** The third of 8FL-0's questions, while it waits to be opened. */
const OPEN_CHECKS = "Checks: What should run before each deploy? Pick any.";

export const BOARDS: readonly Board[] = [
	// Not a board: the playground's own inbox, the harness's check on itself.
	{
		id: "playground",
		page: "Playground",
		path: "/w/playground",
		viewport: "desktop",
		ready: "Your turn",
	},
	// One question, blocking the agent: picking a choice sends it.
	{
		id: "8KZ-0",
		page: ASK_QUESTION,
		path: "/w/boards/asks/b-8kz",
		viewport: "desktop",
		ready: "narrowed it to three",
	},
	// Several questions, every one answered and folded: Database picked, Region in the person's own
	// words, two Checks ticked, then a click outside the questions, which leaves Checks: on the
	// playground's passkey notice, the one thing on screen a click changes nothing of the ask's.
	{
		id: "8FL-0",
		page: ASK_QUESTION,
		path: "/w/boards/asks/b-8fl",
		viewport: "desktop",
		ready: SEVERAL_READY,
		steps: [
			{ click: PICK_NEON },
			{ type: "Frankfurt, with a read replica in London", into: OWN_WORDS },
			{ click: OPEN_CHECKS },
			{ click: "Migrations dry run" },
			{ click: "Backup snapshot" },
			{ click: "Not now" },
		],
	},
	// Several questions, the first answered and folded, the second open.
	{
		id: "89Z-0",
		page: ASK_QUESTION,
		path: "/w/boards/asks/b-89z",
		viewport: "desktop",
		ready: SEVERAL_READY,
		steps: [{ click: PICK_NEON }],
	},
	// As 89Z-0, with a comment written in the dock.
	{
		id: "93N-0",
		page: ASK_QUESTION,
		path: "/w/boards/asks/b-93n",
		viewport: "desktop",
		ready: SEVERAL_READY,
		steps: [
			{ click: PICK_NEON },
			{
				type: "Hold the region until I've checked our data processing agreement with Neon. Back in an hour.",
				into: COMMENT,
			},
		],
	},
	// Several questions, the last open: it takes several, and two are ticked.
	{
		id: "8XE-0",
		page: ASK_QUESTION,
		path: "/w/boards/asks/b-8xe",
		viewport: "desktop",
		ready: SEVERAL_READY,
		steps: [
			{ click: PICK_NEON },
			{ click: "1 Frankfurt" },
			{ click: "Migrations dry run" },
			{ click: "Backup snapshot" },
		],
	},
	// The agent added a region while the person answered: the Changed line, and Dublin tagged New.
	{
		id: "8PH-0",
		page: ASK_QUESTION,
		path: "/w/boards/asks/b-8ph",
		viewport: "desktop",
		ready: SEVERAL_READY,
		steps: [{ click: PICK_NEON }],
	},
	// 89Z-0 on a phone: the choices without their numbers.
	{
		id: "8UV-0",
		page: ASK_QUESTION,
		path: "/w/boards/asks/b-8uv",
		viewport: "phone",
		ready: SEVERAL_READY,
		steps: [{ click: "Neon, on the Scale plan" }],
	},
	// A snoozed ask, open from Snoozed: one question, its choices and its own box. Task 13 draws the
	// snooze.
	{
		id: "EDG-0",
		page: "Inbox · closed, snooze, search",
		path: "/w/boards/asks/b-edg",
		viewport: "desktop",
		ready: "Which Postgres host should billing-api use in production?",
	},
	// A permission to run a command. The sidebar until Task 11 draws the permission.
	{
		id: "DG8-0",
		page: "Claude Code · permission prompts",
		path: "/w/boards/asks/b-dg8",
		viewport: "desktop",
		ready: 'Run "wrangler deploy --env production"?',
	},
];
