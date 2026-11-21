import type {
	Actor,
	Ask,
	Audience,
	InboxState,
	PermissionRequest,
	QuestionAsk,
	Reply,
} from "@loopbacktools/client";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isPermission, outcomeOf } from "../src/asks.ts";
import { AskDetail } from "../src/detail.tsx";
import { AskList } from "../src/list.tsx";
import { shownInput } from "../src/kinds/permission.tsx";
import { Host } from "./host.tsx";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const ME: Actor = { id: "person-zane", name: "Zane Brooks" };
const BEA: Actor = { id: "person-bea", name: "Bea Ortiz" };

const CWD = "/Users/zane/code/billing-api";

type Permission = QuestionAsk & { readonly permission: PermissionRequest };

/** A permission prompt, as the server opens one for the tool call `permission`, asking `question`. */
const prompt = (id: string, question: string, permission: PermissionRequest): Permission => ({
	id,
	kind: "question",
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	owner: "person-zane",
	client: "claude-code 2.0.31",
	thread: [],
	createdAt: minutesAgo(0),
	updatedAt: minutesAgo(0),
	prompt: {
		questions: [{ question, options: [{ label: "Allow" }, { label: "Deny" }] }],
		context: "The server's markdown of the call, which the view draws from `permission` instead.",
	},
	permission,
});

/** DG8-0's command. */
const deploy = prompt("p-deploy", 'Run "wrangler deploy --env production"?', {
	tool: "Bash",
	input: JSON.stringify({
		command: "wrangler deploy --env production",
		description: "Deploy billing-api to production with the webhook retries.",
		timeout: 600_000,
		dangerouslyDisableSandbox: false,
	}),
	cwd: CWD,
});

const BACKOFF = "export const backoff = (attempt: number) => 2 ** attempt + Math.random();";

/** DLN-0's edit. */
const edit = prompt("p-edit", "Edit src/webhooks/retry.ts?", {
	tool: "Edit",
	input: JSON.stringify({
		file_path: `${CWD}/src/webhooks/retry.ts`,
		old_string: BACKOFF,
		new_string:
			"export const backoff = (attempt: number) =>\n  Math.min(2 ** attempt, 30) + Math.random();",
		replace_all: false,
	}),
	cwd: CWD,
});

/** Two thousand lines of a new file. */
const FILE = Array.from(
	{ length: 2000 },
	(_, at) => `export const line${at + 1} = ${at + 1};`,
).join("\n");

const write = prompt("p-write", "Write src/lines.ts?", {
	tool: "Write",
	input: JSON.stringify({ file_path: `${CWD}/src/lines.ts`, content: FILE }),
	cwd: CWD,
});

const DOCS = "https://developers.cloudflare.com/queues/configuration/dead-letter-queues/";

const fetchDocs = prompt("p-fetch", `Fetch ${DOCS}?`, {
	tool: "WebFetch",
	input: JSON.stringify({ url: DOCS, prompt: "How long does a dead letter queue keep messages?" }),
	cwd: CWD,
});

/** A tool this page knows nothing of. */
const unknownTool = prompt("p-mcp", 'Use mcp__github__search_code with {"server":"github"}?', {
	tool: "mcp__github__search_code",
	input: JSON.stringify({ server: "github", query: { repo: "loopback" } }),
	cwd: CWD,
});

/** Input that isn't JSON at all, as a hook could pass it. */
const notJson = prompt("p-garbled", "Use Bash with not json {?", {
	tool: "Bash",
	input: "not json {",
	cwd: CWD,
});

/** Audience of a prompt shared with the workspace: a hook's ask never lets anyone else decide. */
const HOOK_AUDIENCE: Audience = { workspace: true, groups: [], canDecide: false };

/** Who `whoami` says is reading, or nobody, which offers every move. */
let reader: Actor | undefined;
let sent: Array<{ url: string; reply: Reply }> = [];

/** Whether Loopback is down, answering every reply 503. */
let down = false;

beforeEach(() => {
	reader = undefined;
	sent = [];
	down = false;
	vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
		// oxlint-disable-next-line @nkzw/no-instanceof, anti-slop/no-runtime-typeof -- fetch's input is a string, a URL or a request, which only typeof and instanceof tell apart, and both are refused: a shape check would also pass other realms' URLs
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

		if (url.endsWith("/whoami")) {
			return reader === undefined
				? new Response(null, { status: 404 })
				: Response.json({ space: "acme", actor: reader, credential: "person" });
		}

		if (!url.includes("/reply")) {
			return new Response(null, { status: 404 });
		}

		sent.push({ url, reply: JSON.parse(init?.body as string) as Reply });

		if (down) {
			return Response.json({ code: "unavailable", message: "Try again soon." }, { status: 503 });
		}

		return Response.json({ ...deploy, status: "closed" });
	});
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

const show = (ask: Ask) =>
	render(
		<Host>
			<AskDetail ask={ask} />
		</Host>,
	);

/** A screen too narrow for the list and an ask side by side, as a phone's is. */
const phone = () =>
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));

/** The input's other fields, each as its key and value. */
const rows = () => {
	const values = screen.getAllByRole("definition").map((value) => value.textContent);

	return screen.getAllByRole("term").map((key, at) => [key.textContent, values[at]]);
};

/** The edit's lines it takes away, and those it adds. */
const removed = () => screen.getAllByRole("deletion").map((line) => line.textContent);
const added = () => screen.getAllByRole("insertion").map((line) => line.textContent);

/**
 * Whether an element breaks a word too long for its line, as the card's text does: set
 * `overflow-wrap: anywhere` itself or under a part of the call that is. jsdom lays nothing out, so
 * this reads the class that says it.
 */
const wraps = (element: Element) => element.closest('[class~="[overflow-wrap:anywhere]"]') !== null;

/** Whether an element sits in a box that scrolls sideways, where what is too long would hide. */
const scrolls = (element: Element) => element.closest(".overflow-x-auto") !== null;

const TERMINAL = "Claude Code is asking in your terminal too. Whichever you answer first counts.";

describe("a permission prompt", () => {
	it("is a question carrying the tool call it is about", () => {
		const { permission: _, ...plain } = deploy;
		expect(isPermission(deploy)).toBe(true);
		expect(isPermission(plain)).toBe(false);
	});

	it("shows the command and why, in Claude Code's words, then the other input as rows", () => {
		show(deploy);
		expect(
			screen.getByRole("heading", { name: 'Run "wrangler deploy --env production"?' }),
		).toBeVisible();
		expect(screen.getByText("Claude Code in", { exact: false })).toHaveTextContent(
			"Claude Code in billing-api asked for permission just now",
		);
		expect(screen.getByText("Waiting for your answer")).toBeVisible();
		expect(screen.getByText("wrangler deploy --env production")).toBeVisible();
		expect(screen.getByText("Why, in Claude Code's words")).toBeVisible();
		expect(
			screen.getByText("Deploy billing-api to production with the webhook retries."),
		).toBeVisible();
		expect(rows()).toEqual([
			["timeout", "600000"],
			["dangerouslyDisableSandbox", "false"],
		]);
		expect(screen.getByText(TERMINAL)).toBeVisible();
		// The server's markdown of the call is what draws it where there is no `permission`.
		expect(screen.queryByText(/The server's markdown/)).toBeNull();
	});

	it("titles the card with the question as the server worded it, never read as markdown", () => {
		show(
			prompt("p-grep", "Run \"pnpm test -- --grep '*retry*' **now**\"?", {
				tool: "Bash",
				input: JSON.stringify({ command: "pnpm test -- --grep '*retry*' **now**" }),
				cwd: CWD,
			}),
		);
		expect(
			screen.getByRole("heading", { name: "Run \"pnpm test -- --grep '*retry*' **now**\"?" }),
		).toBeVisible();
	});

	it("shows an edit as its diff, under the file it changes", () => {
		show(edit);
		expect(screen.getByText("Change")).toBeVisible();
		expect(screen.getByText("billing-api/src/webhooks/retry.ts")).toBeVisible();
		expect(removed()).toEqual([BACKOFF]);
		expect(added()).toHaveLength(2);
		expect(added()).toEqual([
			"export const backoff = (attempt: number) =>",
			"  Math.min(2 ** attempt, 30) + Math.random();",
		]);
		expect(rows()).toEqual([["replace_all", "false"]]);
	});

	it("shows an edit that only adds the line break at the end of a file, as git marks it", () => {
		show(
			prompt("p-newline", "Edit src/webhooks/retry.ts?", {
				tool: "Edit",
				input: JSON.stringify({
					file_path: `${CWD}/src/webhooks/retry.ts`,
					old_string: BACKOFF,
					new_string: `${BACKOFF}\n`,
				}),
				cwd: CWD,
			}),
		);
		expect(removed()).toEqual([BACKOFF]);
		expect(added()).toEqual([BACKOFF]);
		expect(screen.getByText("No newline at end of file")).toBeVisible();
	});

	it("shows an edit that only turns CRLF line endings into LF, each carriage return drawn", () => {
		show(
			prompt("p-crlf", "Edit src/webhooks/retry.ts?", {
				tool: "Edit",
				input: JSON.stringify({
					file_path: `${CWD}/src/webhooks/retry.ts`,
					old_string: "const a = 1;\r\nconst b = 2;\r\n",
					new_string: "const a = 1;\nconst b = 2;\n",
				}),
				cwd: CWD,
			}),
		);
		expect(removed()).toEqual(["const a = 1;\u240D", "const b = 2;\u240D"]);
		expect(added()).toEqual(["const a = 1;", "const b = 2;"]);
	});

	it("shows a Write's whole file, every line of it, under its path", () => {
		show(write);
		expect(screen.getByText("billing-api/src/lines.ts")).toBeVisible();
		expect(screen.getByText("export const line1 = 1;")).toBeVisible();
		expect(screen.getByText("export const line2000 = 2000;")).toBeVisible();
		expect(screen.getAllByText(/^export const line\d+ = \d+;$/)).toHaveLength(2000);
		expect(screen.queryAllByRole("term")).toHaveLength(0);
	});

	it("shows a fetch's URL, then what it asks of the page as a row", () => {
		show(fetchDocs);
		expect(screen.getByText(DOCS)).toBeVisible();
		expect(rows()).toEqual([["prompt", "How long does a dead letter queue keep messages?"]]);
	});

	it("shows input that isn't a JSON object whole", () => {
		show(notJson);
		expect(screen.getByText("not json {")).toBeVisible();
		expect(screen.getByText(TERMINAL)).toBeVisible();
	});

	it("shows an array or a bare value whole too, as it isn't an object of fields", () => {
		expect(shownInput({ tool: "Bash", input: '["ls", "-la"]', cwd: CWD })).toEqual({
			rows: [],
			whole: '["ls", "-la"]',
		});
		expect(shownInput({ tool: "Bash", input: "42", cwd: CWD })).toEqual({ rows: [], whole: "42" });
	});

	it("lists every field of a tool it doesn't know", () => {
		show(unknownTool);
		expect(rows()).toEqual([
			["server", "github"],
			["query", '{"repo":"loopback"}'],
		]);
	});

	it("takes a field the server would draw as a row where it isn't a string, as the server does", () => {
		expect(
			shownInput({
				tool: "Bash",
				input: JSON.stringify({ command: ["wrangler", "deploy"], description: "Deploy" }),
				cwd: CWD,
			}),
		).toEqual({
			rows: [
				{ key: "command", value: '["wrangler","deploy"]' },
				{ key: "description", value: "Deploy" },
			],
		});
	});

	it("wraps every part of the call inside the card, never cutting it or scrolling it sideways", () => {
		const token = "x".repeat(400);
		const key = "a_really_long_key_name_that_runs_past_two_hundred_and_forty_pixels_easily";
		show(
			prompt("p-wide", `Run "echo ${token}"?`, {
				tool: "Bash",
				input: JSON.stringify({
					command: `echo ${token}`,
					[key]: "z".repeat(400),
					env: { STRIPE_KEY: `sk_test_${"k".repeat(150)}`, NESTED: { deeper: [1, 2, 3] } },
				}),
				cwd: CWD,
			}),
		);
		const command = screen.getByText(`echo ${token}`);
		expect(command).toHaveClass("whitespace-pre-wrap");
		expect(wraps(command)).toBe(true);

		for (const part of [...screen.getAllByRole("term"), ...screen.getAllByRole("definition")]) {
			expect(wraps(part)).toBe(true);
			expect(scrolls(part)).toBe(false);
		}

		for (const value of screen.getAllByRole("definition")) {
			expect(value).toHaveClass("whitespace-pre-wrap");
		}

		const title = screen.getByRole("heading", { level: 1 });
		expect(title).toHaveClass("whitespace-pre-wrap");
		expect(wraps(title)).toBe(true);
	});

	it("wraps a Write's long lines and an edit's inside their boxes", () => {
		const long = `// ${"long line ".repeat(30)}end`;
		show(
			prompt("p-long", "Write src/long.ts?", {
				tool: "Write",
				input: JSON.stringify({
					file_path: `${CWD}/src/long.ts`,
					content: `${long}\nconst token = '${"q".repeat(250)}';`,
				}),
				cwd: CWD,
			}),
		);

		for (const line of [screen.getByText(long), screen.getByText(/^const token = 'q+';$/)]) {
			expect(line).toHaveClass("whitespace-pre-wrap");
			expect(wraps(line)).toBe(true);
			expect(scrolls(line)).toBe(false);
		}

		cleanup();
		show(edit);

		for (const line of [...screen.getAllByRole("deletion"), ...screen.getAllByRole("insertion")]) {
			expect(line).toHaveClass("whitespace-pre-wrap");
			expect(wraps(line)).toBe(true);
			expect(scrolls(line)).toBe(false);
		}
	});

	it("draws a prompt that came without its call, too large to carry it, as the question it is", () => {
		const { permission: _, ...plain } = deploy;
		show(plain);
		expect(screen.getByText(/The server's markdown/)).toBeVisible();
		expect(screen.queryByText(TERMINAL)).toBeNull();
	});
});

/** The dock's moves in order, each by its words, less its keycaps, and its tone. */
const moves = () =>
	screen.getAllByRole("button").flatMap((button) => {
		const name = (button.textContent ?? "").replace(/(⌘|Ctrl)↵$/, "");

		return /^(Allow|Deny|Ask back|Dismiss)$/.test(name) ? [[name, button.dataset.tone]] : [];
	});

const row = (name: RegExp) => screen.getByRole("button", { name }).parentElement;

describe("its dock", () => {
	it("allows with Allow", async () => {
		const user = userEvent.setup();
		show(deploy);
		expect(screen.getByRole("button", { name: /Allow/ })).toHaveAttribute("data-tone", "primary");
		await user.click(screen.getByRole("button", { name: /Allow/ }));
		expect(sent[0]?.url).toMatch(/\/asks\/p-deploy\/reply\?owner=person-zane$/);
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 1,
			answers: [{ question: "1", selected: ["Allow"] }],
		});
	});

	it("allows with ⌘↵ while nothing is written", async () => {
		const user = userEvent.setup();
		show(deploy);
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 1,
			answers: [{ question: "1", selected: ["Allow"] }],
		});
	});

	it("makes Deny the primary once there are words, carrying them", async () => {
		const user = userEvent.setup();
		show(deploy);
		expect(screen.getByRole("textbox")).toHaveAttribute(
			"placeholder",
			"Add a reason, or ask a question back",
		);
		await user.type(screen.getByRole("textbox"), "Not on a Friday");
		expect(screen.getByRole("button", { name: /Deny/ })).toHaveAttribute("data-tone", "primary");
		expect(screen.getByRole("button", { name: /Allow/ })).toHaveAttribute("data-tone", "secondary");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 1,
			answers: [{ question: "1", selected: ["Deny"] }],
			comment: "Not on a Friday",
		});
	});

	it("won't allow while the box has words, which an allow can't carry, and keeps them", async () => {
		const user = userEvent.setup();
		show(deploy);
		await user.type(screen.getByRole("textbox"), "Fine, but watch the error rate");
		await user.click(screen.getByRole("button", { name: /Allow/ }));
		expect(sent).toHaveLength(0);
		expect(screen.getByRole("textbox")).toHaveValue("Fine, but watch the error rate");
		expect(screen.getByRole("alert")).toHaveTextContent("Your words go with Deny or Ask back.");
		// Allow stays a move the person can make, as DQ0-0 draws it beside Deny.
		expect(screen.getByRole("button", { name: /Allow/ })).toBeEnabled();
		// Once the words change, so does what is said of them; with none, Allow sends Allow alone.
		await user.clear(screen.getByRole("textbox"));
		expect(screen.queryByRole("alert")).toBeNull();
		await user.click(screen.getByRole("button", { name: /Allow/ }));
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 1,
			answers: [{ question: "1", selected: ["Allow"] }],
		});
	});

	it("says a Deny after a refused Allow didn't go, rather than the refusal", async () => {
		const user = userEvent.setup();
		show(deploy);
		await user.type(screen.getByRole("textbox"), "Not on a Friday");
		await user.click(screen.getByRole("button", { name: /Allow/ }));
		expect(screen.getByRole("alert")).toHaveTextContent("Your words go with Deny or Ask back.");
		down = true;
		await user.click(screen.getByRole("button", { name: /Deny/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent("Your reply was not sent"),
		);
		expect(screen.getByRole("alert")).not.toHaveTextContent("Your words go with");
	});

	it("puts the primary first, Allow and then Deny, or Deny and then Allow once there are words", async () => {
		const user = userEvent.setup();
		show(deploy);
		expect(moves()).toEqual([
			["Allow", "primary"],
			["Deny", "secondary"],
			["Ask back", "secondary"],
			["Dismiss", "ghost"],
		]);
		await user.type(screen.getByRole("textbox"), "Not on a Friday");
		expect(moves()).toEqual([
			["Deny", "primary"],
			["Allow", "secondary"],
			["Ask back", "secondary"],
			["Dismiss", "ghost"],
		]);
	});

	it("denies without a word where none is written", async () => {
		const user = userEvent.setup();
		show(deploy);
		expect(screen.getByRole("button", { name: /Deny/ })).toHaveAttribute("data-tone", "secondary");
		await user.click(screen.getByRole("button", { name: /Deny/ }));
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 1,
			answers: [{ question: "1", selected: ["Deny"] }],
		});
	});

	it("asks back with the box's words, or takes the person to the box while it is empty", async () => {
		const user = userEvent.setup();
		show(deploy);
		await user.click(screen.getByRole("button", { name: /Ask back/ }));
		expect(screen.getByRole("textbox")).toHaveFocus();
		expect(sent).toHaveLength(0);
		await user.type(screen.getByRole("textbox"), "Is staging green?");
		await user.click(screen.getByRole("button", { name: /Ask back/ }));
		expect(sent[0]?.reply).toEqual({ outcome: "follow_up", question: "Is staging green?" });
	});

	it("dismisses it", async () => {
		const user = userEvent.setup();
		show(deploy);
		await user.click(screen.getByRole("button", { name: /Dismiss/ }));
		expect(sent[0]?.reply).toEqual({ outcome: "dismissed" });
	});

	it("offers a colleague the box and Ask back, with no Allow, no Deny and no Dismiss, and Ask back ⌘↵ once they write", async () => {
		const user = userEvent.setup();
		reader = ME;
		show({ ...deploy, owner: BEA.id, raisedBy: BEA, audience: HOOK_AUDIENCE });
		await waitFor(() => expect(screen.queryByRole("button", { name: /Allow/ })).toBeNull());
		expect(screen.queryByRole("button", { name: /Deny/ })).toBeNull();
		expect(screen.queryByRole("button", { name: /Dismiss/ })).toBeNull();
		expect(screen.getByRole("button", { name: /Ask back/ })).toBeVisible();
		expect(screen.getByRole("textbox")).toBeVisible();
		// ⌘↵ answers nothing; once there are words, it asks them back, the colleague's one move.
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent).toHaveLength(0);
		await user.type(screen.getByRole("textbox"), "Not on a Friday");
		expect(screen.getByRole("button", { name: /Ask back/ })).toHaveAttribute(
			"data-tone",
			"primary",
		);
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({ outcome: "follow_up", question: "Not on a Friday" });
	});

	it("keeps every move for the prompt's owner, whoever it is shared with", async () => {
		reader = ME;
		show({ ...deploy, owner: ME.id, raisedBy: ME, audience: HOOK_AUDIENCE });
		// Until whoami answers, the prompt is someone's ("Zane Brooks's agent") and every move is
		// offered anyway; once it has, the header names the person's own agent by its client.
		expect(await screen.findByText(/^Claude Code in/)).toHaveTextContent(
			"Claude Code in billing-api asked for permission just now",
		);
		expect(screen.getByRole("button", { name: /Allow/ })).toHaveAttribute("data-tone", "primary");
		expect(screen.getByRole("button", { name: /Deny/ })).toBeVisible();
		expect(screen.getByRole("button", { name: /Ask back/ })).toBeVisible();
		expect(screen.getByRole("button", { name: /Dismiss/ })).toBeVisible();
	});

	it("shows the question asked back, and no dock, while the agent owes the answer", () => {
		show({
			...deploy,
			status: "awaiting_agent",
			thread: [
				{
					author: "human",
					at: minutesAgo(1),
					reply: { outcome: "follow_up", question: "Is staging green?" },
				},
			],
		});
		expect(screen.getByText("wrangler deploy --env production")).toBeVisible();
		expect(screen.getByText("Is staging green?")).toBeVisible();
		expect(screen.getByText("The agent has your question and will answer here.")).toBeVisible();
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(screen.queryByRole("button", { name: /Allow/ })).toBeNull();
	});

	it("puts Allow and Deny side by side on a phone, Ask back and Dismiss on the row under them", () => {
		phone();
		show(deploy);
		expect(row(/Allow/)).toBe(row(/Deny/));
		expect(row(/Ask back/)).toBe(row(/Dismiss/));
		expect(row(/Ask back/)).not.toBe(row(/Allow/));
		// DV1-0 draws the command without its icon, and no line about the terminal.
		expect(screen.getByText("wrangler deploy --env production")).toBeVisible();
		expect(screen.queryByText(TERMINAL)).toBeNull();
	});
});

/** A permission prompt closed by the person's reply `reply`, a minute ago. */
const repliedTo = (ask: Permission, reply: Reply): Permission => ({
	...ask,
	status: "closed",
	waiting: false,
	closedAt: minutesAgo(1),
	thread: [{ author: "human", by: ME, at: minutesAgo(1), reply }],
});

const allowed = repliedTo(deploy, {
	outcome: "answered",
	version: 1,
	answers: [{ question: "1", selected: ["Allow"] }],
});

const denied = repliedTo(deploy, {
	outcome: "answered",
	version: 1,
	answers: [{ question: "1", selected: ["Deny"] }],
	comment: "Not on a Friday. Deploy to staging first and send me the link.",
});

/** DLN-0's edit, closed when the agent's turn ended: the terminal answered it first. */
const closedInTerminal: Permission = {
	...edit,
	status: "closed",
	waiting: false,
	closedAt: minutesAgo(1),
	thread: [
		{
			author: "agent",
			at: minutesAgo(1),
			closed: "Closed when the agent's turn ended.",
			origin: "terminal",
		},
	],
};

const rowAt = (at: number) => screen.getAllByRole("link")[at] as HTMLElement;

/** The marks drawn beside how it ended, by their paths. */
const marks = async (said: RegExp) =>
	[...(await screen.findByText(said)).querySelectorAll("svg path")].map((path) =>
		path.getAttribute("d"),
	);

describe("a closed permission prompt", () => {
	// The person reading answered it: the header names them "You".
	beforeEach(() => {
		reader = ME;
	});

	it("says Allowed and Denied once it's closed", () => {
		expect(outcomeOf(allowed)).toBe("Allowed");
		expect(outcomeOf(denied)).toBe("Denied");
		expect(outcomeOf(closedInTerminal)).toBe("Closed");
		expect(outcomeOf(deploy)).toBeNull();
	});

	it("is listed by its shield, Allowed or Denied once it's closed", async () => {
		const user = userEvent.setup();

		const inbox: InboxState = {
			status: "live",
			open: [deploy],
			recent: [allowed, { ...denied, id: "p-denied" }],
		};

		render(<AskList inbox={inbox} selected={null} />, { wrapper: Host });
		expect(within(rowAt(0)).getByLabelText("Permission")).toBeVisible();
		await user.click(screen.getByRole("button", { name: /Recent/ }));
		expect(within(rowAt(1)).getByLabelText("Permission")).toBeVisible();
		expect(within(rowAt(1)).getByText("Allowed")).toBeVisible();
		expect(within(rowAt(2)).getByText("Denied")).toBeVisible();
	});

	it("shows the call as it was asked and that it was allowed, with no dock", async () => {
		show(allowed);
		expect(
			screen.getByRole("heading", { name: 'Run "wrangler deploy --env production"?' }),
		).toBeVisible();
		expect(screen.getByText("wrangler deploy --env production")).toBeVisible();
		expect(rows()).toEqual([
			["timeout", "600000"],
			["dangerouslyDisableSandbox", "false"],
		]);
		expect(screen.getByText("Allowed")).toBeVisible();
		expect(await screen.findByText(/^You allowed this at \d\d:\d\d$/)).toBeVisible();
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(screen.queryByRole("button", { name: /Allow/ })).toBeNull();
		expect(screen.queryByText(TERMINAL)).toBeNull();
	});

	it("shows that it was denied, and the reason the person gave", async () => {
		show(denied);
		expect(screen.getByText("Denied")).toBeVisible();
		expect(
			screen.getByText("Not on a Friday. Deploy to staging first and send me the link."),
		).toBeVisible();
		expect(await screen.findByText(/^You denied this at \d\d:\d\d$/)).toBeVisible();
	});

	it("marks a denied prompt's header with the deny's barred circle, never a tick", async () => {
		show(allowed);
		expect(await marks(/^You allowed this at \d\d:\d\d$/)).toContain("M5 12.5l4.5 4.5L19 7.5");
		cleanup();
		show(denied);
		const denying = await marks(/^You denied this at \d\d:\d\d$/);
		expect(denying).not.toContain("M5 12.5l4.5 4.5L19 7.5");
		expect(denying).toContain("M6 18 18 6");
	});

	it("puts Claude Code's reason first when the terminal answered first, then the call", () => {
		show(closedInTerminal);
		expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"))[0]).toBe(
			"Claude Code's reason",
		);
		expect(
			within(screen.getByRole("region", { name: "Claude Code's reason" })).getByText(
				"Closed when the agent's turn ended.",
			),
		).toBeVisible();
		expect(screen.getByText("Closed by Claude Code at", { exact: false })).toBeVisible();
		expect(removed()).toEqual([BACKOFF]);
		expect(screen.queryByText("Allowed")).toBeNull();
		expect(screen.queryByText("Denied")).toBeNull();
	});
});
