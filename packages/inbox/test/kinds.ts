import { UNSHARED } from "@loopbacktools/client";
import type { KnownAsk } from "../src/asks.ts";
import { stamped } from "./host.tsx";

export const at = new Date(Date.now() - 60_000).toISOString();

export const common = {
	version: 1,
	status: "awaiting_agent" as const,
	project: "billing-api",
	owner: "person-1",
	thread: [],
	createdAt: at,
	updatedAt: at,
};

/** One ask of each kind the dock draws, each the agent's move. */
export const KINDS: ReadonlyArray<
	readonly [string, (waiting: boolean, hook?: boolean) => KnownAsk]
> = [
	[
		"question",
		(waiting) => ({
			...common,
			id: "k",
			kind: "question",
			waiting,
			...stamped("person-1"),
			prompt: { questions: [{ question: "Which region?" }] },
		}),
	],
	[
		"permission prompt",
		(waiting) => ({
			...common,
			id: "k",
			kind: "question",
			waiting,
			...stamped("person-1", UNSHARED, "person-1", true),
			prompt: {
				questions: [{ question: "Run it?", options: [{ label: "Allow" }, { label: "Deny" }] }],
			},
			permission: { tool: "Bash", input: JSON.stringify({ command: "ls" }), cwd: "/work" },
		}),
	],
	[
		"action",
		(waiting) => ({
			...common,
			id: "k",
			kind: "action",
			waiting,
			...stamped("person-1"),
			prompt: { title: "Add the key", steps: "1. Add it.\n" },
		}),
	],
	[
		"review",
		(waiting) => ({
			...common,
			id: "k",
			kind: "review",
			plan: false,
			waiting,
			...stamped("person-1"),
			prompt: { title: "Keep the old routes?", content: [] },
		}),
	],
	[
		"plan",
		(waiting) => ({
			...common,
			id: "k",
			kind: "review",
			plan: true,
			waiting,
			...stamped("person-1", UNSHARED, "person-1", true),
			prompt: { title: "Plan: queues", content: [{ type: "markdown", text: "# Plan\n\nDo it." }] },
		}),
	],
	[
		"update",
		(waiting) => ({
			...common,
			id: "k",
			kind: "update",
			waiting,
			...stamped("person-1"),
			prompt: { title: "Deployed" },
		}),
	],
];
