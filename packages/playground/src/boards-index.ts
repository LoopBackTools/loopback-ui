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

export const BOARDS: readonly Board[] = [
	// Not a board: the playground's own inbox, the harness's check on itself.
	{
		id: "playground",
		page: "Playground",
		path: "/w/playground",
		viewport: "desktop",
		ready: "Your turn",
	},
	// Several questions, blocking the agent. The sidebar until Task 3 draws the questions.
	{
		id: "8FL-0",
		page: "Agent tools · ask_question",
		path: "/w/boards/asks/b-8fl",
		viewport: "desktop",
		ready: "Database, Region and Checks",
	},
	// A snoozed ask, open from Snoozed. The sidebar until Task 13 draws the snooze.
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
