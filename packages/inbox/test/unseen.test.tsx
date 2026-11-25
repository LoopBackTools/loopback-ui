import type {
	ActionAsk,
	Actor,
	Choice,
	Entry,
	InboxState,
	PermissionRequest,
	QuestionAsk,
	ReviewAsk,
} from "@loopbacktools/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Prose } from "../src/content.tsx";
import { AskDetail } from "../src/detail.tsx";
import { AskList } from "../src/list.tsx";
import { Host, stamped } from "./host.tsx";
import { BIDI, CODE, CODE_SHOWN, COMMAND, COMMAND_SHOWN } from "./unseen.ts";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** Someone the asks are shared with, who isn't the person reading them. */
const BEA: Actor = { id: "person-bea", name: "Bea Ortiz" };

const base = {
	waiting: true,
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1"),
	client: "claude-code 2.0.31",
	status: "awaiting_human" as const,
	createdAt: minutesAgo(2),
	updatedAt: minutesAgo(2),
};

/** A question an agent asks, its choices and thread as given. */
const question = (
	id: string,
	options: ReadonlyArray<Choice>,
	thread: Array<Entry> = [],
): QuestionAsk => ({
	...base,
	id,
	kind: "question",
	version: 1,
	thread,
	prompt: { questions: [{ question: `Run "${COMMAND}"?`, options }] },
});

const show = (ask: QuestionAsk | ReviewAsk | ActionAsk) =>
	render(
		<Host>
			<AskDetail ask={ask} />
		</Host>,
	);

beforeEach(() => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

describe("what an agent wrote, holding characters that draw nothing, read anywhere", () => {
	it("draws each in a list row's title as its code point", () => {
		const permission: PermissionRequest = {
			tool: "Bash",
			input: JSON.stringify({ command: COMMAND }),
			cwd: "/Users/zane/code/billing-api",
		};

		const prompt = { ...question("q-row", [{ label: "Allow" }, { label: "Deny" }]), permission };

		const inbox: InboxState = {
			status: "live",
			open: [prompt],
			recent: [],
			heard: new Map(),
			paused: new Map(),
		};

		render(<AskList inbox={inbox} selected={null} />, { wrapper: Host });
		const row = screen.getByRole("link");
		expect(row).toHaveTextContent(`Run "${COMMAND_SHOWN}"?`);
		expect(within(row).getAllByText("U+2069")).toHaveLength(3);
		expect(row.textContent).not.toMatch(BIDI);
	});

	it("draws each in a question's choices as its code point", () => {
		show(question("q-choice", [{ label: COMMAND, description: CODE }, { label: "No" }]));
		const choice = document.querySelector('[id$="-label"]');
		expect(choice?.textContent).toBe(COMMAND_SHOWN);
		expect(document.querySelector('[id$="-description"]')?.textContent).toBe(CODE_SHOWN);
		expect(document.body.textContent).not.toMatch(BIDI);
	});

	it("draws each in inline code as its code point", () => {
		const { container } = render(<Prose text={`Run \`${COMMAND}\` to list the folder.`} />);
		expect(container.querySelector("p > code")?.textContent).toBe(COMMAND_SHOWN);
		expect(container.textContent).not.toMatch(BIDI);
	});

	it("draws each in a thread's messages, the agent's and a sharee's, as its code point", () => {
		show(
			question(
				"q-thread",
				[{ label: "Yes" }, { label: "No" }],
				[
					{
						author: "human",
						by: BEA,
						at: minutesAgo(5),
						reply: { outcome: "follow_up", question: `Is ${CODE} safe?` },
					},
					{ author: "agent", at: minutesAgo(4), message: `It runs ${COMMAND} first.` },
				],
			),
		);
		expect(screen.getByText(/^Is const ok = true;/)).toHaveTextContent(`Is ${CODE_SHOWN} safe?`);
		expect(screen.getByText(/^It runs ls/)).toHaveTextContent(`It runs ${COMMAND_SHOWN} first.`);
		expect(document.body.textContent).not.toMatch(BIDI);
	});

	it("draws each in a review's notes, the agent's reply and a sharee's comment, as its code point", () => {
		const prompt: ReviewAsk["prompt"] = {
			title: "Retry failed webhooks",
			content: [{ type: "markdown", text: "The queue retries each event." }],
		};

		show({
			...base,
			id: "r-notes",
			kind: "review",
			plan: false,
			version: 2,
			prompt,
			thread: [
				{
					author: "human",
					by: BEA,
					at: minutesAgo(30),
					reply: {
						outcome: "changes_requested",
						version: 1,
						notes: [{ on: { block: 1, quote: "retries each event" }, text: `Why ${CODE}?` }],
					},
				},
				{
					author: "agent",
					at: minutesAgo(2),
					notes: [{ id: "n1", reply: `I ran ${COMMAND} to check.` }],
					replaced: { kind: "review", version: 1, prompt },
				},
			],
		});
		const card = document.querySelector<HTMLElement>('[data-note="n1"]');
		expect(card).not.toBeNull();
		expect(card).toHaveTextContent(`Why ${CODE_SHOWN}?`);
		expect(card).toHaveTextContent(`I ran ${COMMAND_SHOWN} to check.`);
		expect(document.body.textContent).not.toMatch(BIDI);
	});
});

/** A project an agent names, its letters drawn reversed by a right-to-left override. */
const PROJECT = "billing-\u202Eipa";

/** `PROJECT` as the page must draw it. */
const PROJECT_SHOWN = "billing-U+202Eipa";

describe("raw HTML an agent wrote, holding characters that draw nothing", () => {
	it.each([
		["an HTML block", `<div>\n${COMMAND}\n</div>`],
		["an HTML comment", `<!-- ${COMMAND} -->`],
		["a quoted attribute", `Run <x y="${COMMAND}"> now.`],
	])("draws each in %s as its code point", (_, html) => {
		const { container } = render(<Prose text={html} />);
		expect(container.textContent).toContain(COMMAND_SHOWN);
		expect(container.textContent).not.toMatch(BIDI);
	});

	it("draws each in a thread message's HTML as its code point", () => {
		show(
			question(
				"q-raw",
				[{ label: "Yes" }, { label: "No" }],
				[{ author: "agent", at: minutesAgo(4), message: `Done.\n\n<!-- ${COMMAND} -->` }],
			),
		);
		expect(document.body.textContent).toContain(`<!-- ${COMMAND_SHOWN} -->`);
		expect(document.body.textContent).not.toMatch(BIDI);
	});
});

describe("every other string an agent or a sharee wrote", () => {
	it("draws each in a card's project, its Blocking line and a sharee's can't as its code point", () => {
		const steps = "1. Open the vault.";

		show({
			...base,
			id: "a-strings",
			kind: "action",
			version: 2,
			project: PROJECT,
			blocking: COMMAND,
			prompt: { title: "Add the key", steps },
			thread: [
				{
					author: "human",
					by: BEA,
					at: minutesAgo(3),
					reply: { outcome: "cant_do", version: 1, reason: `I can't run ${CODE}.` },
				},
				{
					author: "agent",
					at: minutesAgo(1),
					message: "Another way, then.",
					replaced: { kind: "action", version: 1, prompt: { title: "Add the key", steps } },
				},
			],
		});
		expect(screen.getByText(/^Blocking:/)).toHaveTextContent(`Blocking: ${COMMAND_SHOWN}`);
		expect(document.body.textContent).toContain(` in ${PROJECT_SHOWN}`);
		expect(screen.getByText(/^I can't run /)).toHaveTextContent(`I can't run ${CODE_SHOWN}.`);
		expect(document.body.textContent).not.toMatch(BIDI);
	});

	it("draws each in a list row's project as its code point", () => {
		const inbox: InboxState = {
			status: "live",
			open: [{ ...question("q-project", [{ label: "Yes" }]), project: PROJECT }],
			recent: [],
			heard: new Map(),
			paused: new Map(),
		};

		render(<AskList inbox={inbox} selected={null} />, { wrapper: Host });
		expect(screen.getByRole("link")).toHaveTextContent(`${PROJECT_SHOWN} · `);
		expect(document.body.textContent).not.toMatch(BIDI);
	});

	it("draws each in a plan's file name as its code point", () => {
		show({
			...base,
			id: "p-file",
			kind: "review",
			plan: true,
			version: 1,
			thread: [],
			prompt: {
				title: "Ship it",
				content: [
					{
						type: "markdown",
						filename: "/Users/zane/.claude/plans/\u202Etxt.sh",
						text: "# Ship it\n\n1. Ship it.\n",
					},
				],
			},
		});
		expect(screen.getByText("U+202E")).toBeVisible();
		expect(document.body.textContent).not.toMatch(BIDI);
	});
});

describe("a mark, to a screen reader", () => {
	it("is named as the hidden character it stands for, wherever it is drawn", () => {
		const { container } = render(
			<Prose text={`Run \`${COMMAND}\` or ${CODE}.\n\n\`\`\`\n${COMMAND}\n\`\`\``} />,
		);

		// In prose and inline code (the markdown's marks) and in a fence (`Characters`').
		expect(within(container).getAllByRole("img", { name: "hidden character U+2067" })).toHaveLength(
			3,
		);
		expect(container.querySelector("pre code")?.textContent).toBe(COMMAND_SHOWN);
	});
});

describe("a mark, in a box that wraps anywhere", () => {
	it("is kept whole on one line, wherever it is drawn", () => {
		const { container } = render(
			<Prose text={`Run \`${COMMAND}\` or ${CODE}.\n\n\`\`\`\n${COMMAND}\n\`\`\``} />,
		);

		const marks = within(container).getAllByRole("img", { name: /^hidden character / });

		// In prose and inline code (the markdown's marks) and in a fence (`Characters`').
		expect(marks).toHaveLength(18);

		for (const mark of marks) {
			expect(mark).toHaveClass("whitespace-nowrap");
		}
	});
});
