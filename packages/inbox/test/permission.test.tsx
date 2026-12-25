import { UNSHARED } from "@loopbacktools/client";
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
import { isString } from "../src/guards.ts";
import { Host, List, stamped } from "./host.tsx";
import { BIDI, CODE, CODE_SHOWN, COMMAND, COMMAND_SHOWN } from "./unseen.ts";

/** When this file's asks are from. Each test starts there, however long the ones before it took. */
const LOADED = Date.now();

beforeEach(() => {
	vi.setSystemTime(LOADED);
});

const minutesAgo = (minutes: number) => new Date(LOADED - minutes * 60_000).toISOString();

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
	...stamped("person-zane", UNSHARED, "person-zane", true),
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

/** Who `whoami` says is reading: Zane, whose prompts these are, unless a test says. */
let reader: Actor = ME;
let sent: Array<{ url: string; reply: Reply }> = [];

/** Whether Loopback is down, answering every reply 503. */
let down = false;

beforeEach(() => {
	reader = ME;
	sent = [];
	down = false;
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (!url.includes("/reply")) {
			return new Response(null, { status: 404 });
		}

		sent.push({ url, reply: JSON.parse(String(init?.body)) });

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
		<Host reader={{ space: "acme", actor: reader, credential: "person" }}>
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

const TERMINAL = "Your agent is asking in your terminal too. Whichever you answer first counts.";

describe("a permission prompt", () => {
	it("is a question carrying the tool call it is about", () => {
		const { permission: _, ...plain } = deploy;
		expect(isPermission(deploy)).toBe(true);
		expect(isPermission(plain)).toBe(false);
	});

	it("shows the command and why, in the agent's words, then the other input as rows", () => {
		show(deploy);
		expect(
			screen.getByRole("heading", { name: 'Run "wrangler deploy --env production"?' }),
		).toBeVisible();
		expect(screen.getByText("Claude Code in", { exact: false })).toHaveTextContent(
			"Claude Code in billing-api asked for permission just now",
		);
		expect(screen.getByText("Waiting for your answer")).toBeVisible();
		expect(screen.getByText("wrangler deploy --env production")).toBeVisible();
		expect(screen.getByText("Why, in the agent's words")).toBeVisible();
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
		const lines = screen.getAllByText(/^export const line\d+ = \d+;$/);
		expect(lines).toHaveLength(2000);
		expect(lines[0]).toHaveTextContent("export const line1 = 1;");
		expect(lines[0]).toBeVisible();
		expect(lines[1999]).toHaveTextContent("export const line2000 = 2000;");
		expect(lines[1999]).toBeVisible();
		expect(document.querySelector("dt")).toBeNull();
	});

	it("names no agent in what it says of the terminal, as Codex asks there too", () => {
		show({ ...deploy, client: "codex-mcp-client 0.173.0" });
		expect(screen.getByText(TERMINAL)).toBeVisible();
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

	it.each(['["ls", "-la"]', "42"])(
		"shows %s whole too, as it isn't an object of fields",
		(input) => {
			show(prompt("p-whole", "Use Bash?", { tool: "Bash", input, cwd: CWD }));
			expect(screen.getByText(input)).toBeVisible();
			expect(screen.queryAllByRole("term")).toEqual([]);
		},
	);

	it("lists every field of a tool it doesn't know", () => {
		show(unknownTool);
		expect(rows()).toEqual([
			["server", "github"],
			["query", '{"repo":"loopback"}'],
		]);
	});

	it("takes a field the server would draw as a row where it isn't a string, as the server does", () => {
		show(
			prompt("p-array", "Use Bash?", {
				tool: "Bash",
				input: JSON.stringify({ command: ["wrangler", "deploy"], description: "Deploy" }),
				cwd: CWD,
			}),
		);
		expect(rows()).toEqual([
			["command", '["wrangler","deploy"]'],
			["description", "Deploy"],
		]);
		expect(screen.queryByText("Command")).toBeNull();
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

/** The line over a call that holds a character that draws nothing, as plan Raw's warning is set. */
const UNSEEN_WARNING =
	"This request has characters that don't show. Each is marked below by its code point.";

/** Whether `first` comes before `second` in the page. */
const before = (first: Element, second: Element) =>
	(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe("a call holding characters that draw nothing", () => {
	it("draws each in the command as its code point, the command in its logical order, under the warning", () => {
		show(
			prompt("p-trojan", `Run "${COMMAND}"?`, {
				tool: "Bash",
				input: JSON.stringify({ command: COMMAND }),
				cwd: CWD,
			}),
		);
		const part = screen.getByRole("region", { name: "Command" });
		const code = part.querySelector("code");
		expect(code?.textContent).toBe(COMMAND_SHOWN);
		expect(code?.textContent).not.toMatch(BIDI);
		expect(within(part).getByText("U+2067")).toBeVisible();
		expect(within(part).getAllByText("U+2069")).toHaveLength(3);
		const warning = screen.getByText(UNSEEN_WARNING);
		expect(warning).toBeVisible();
		expect(before(warning, part)).toBe(true);
		// The title the server worded from the command shows them too.
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(`Run "${COMMAND_SHOWN}"?`);
		expect(document.body.textContent).not.toMatch(BIDI);
	});

	it("draws each in an edit's new string as its code point, under the warning", () => {
		show(
			prompt("p-trojan-edit", "Edit src/a.ts?", {
				tool: "Edit",
				input: JSON.stringify({
					file_path: `${CWD}/src/a.ts`,
					old_string: "const ok = true;",
					new_string: CODE,
				}),
				cwd: CWD,
			}),
		);
		expect(added()).toEqual([CODE_SHOWN]);
		expect(screen.getByText(UNSEEN_WARNING)).toBeVisible();
		expect(document.body.textContent).not.toMatch(BIDI);
	});

	it.each<[string, string, string, Readonly<Record<string, string>> | string]>([
		["why", "Why, in the agent's words", "Bash", { command: "ls", description: COMMAND }],
		["a Write's file", "Content", "Write", { file_path: `${CWD}/src/a.ts`, content: CODE }],
		["a file's path", "File", "Write", { file_path: `${CWD}/src/\u202Ests.exe` }],
		["a fetch's URL", "URL", "WebFetch", { url: "https://e.example/\u2067x" }],
		["a field's value", "Input", "mcp__github__search_code", { query: COMMAND }],
		["a field's name", "Input", "mcp__github__search_code", { "query\u2066": "loopback" }],
		["input that isn't an object", "Input", "Bash", JSON.stringify(["sh", "-c", COMMAND])],
	])("draws each in %s as its code point, under the warning", (_, label, tool, input) => {
		show(
			prompt("p-trojan-part", `Use ${tool}?`, {
				tool,
				input: isString(input) ? input : JSON.stringify(input),
				cwd: CWD,
			}),
		);
		const part = screen.getByRole("region", { name: label });
		expect(within(part).getAllByText(/^U\+[0-9A-F]{4,}$/).length).toBeGreaterThan(0);
		expect(part.textContent).not.toMatch(BIDI);
		expect(screen.getByText(UNSEEN_WARNING)).toBeVisible();
		expect(document.body.textContent).not.toMatch(BIDI);
	});

	it("draws a file's path beside its change with each as its code point", () => {
		show(
			prompt("p-trojan-path", "Edit?", {
				tool: "Edit",
				input: JSON.stringify({
					file_path: `${CWD}/src/\u202Ests.exe`,
					old_string: "a",
					new_string: "b",
				}),
				cwd: CWD,
			}),
		);
		expect(
			within(screen.getByRole("region", { name: "Change" })).getByText("U+202E"),
		).toBeVisible();
		expect(screen.getByText(UNSEEN_WARNING)).toBeVisible();
		expect(document.body.textContent).not.toMatch(BIDI);
	});

	it("warns of nothing, and marks nothing, where every character shows, an emoji's joiner too", () => {
		show(
			prompt("p-emoji", 'Run "echo 👩\u200D💻"?', {
				tool: "Bash",
				input: JSON.stringify({ command: "echo 👩\u200D💻" }),
				cwd: CWD,
			}),
		);
		expect(screen.getByRole("region", { name: "Command" }).querySelector("code")).toHaveTextContent(
			"echo 👩\u200D💻",
		);
		expect(screen.queryByText(UNSEEN_WARNING)).toBeNull();
		expect(screen.queryByText(/^U\+/)).toBeNull();
	});
});

/** A Bash call's prompt, as the server words it, saying what the call is for in `description`. */
const described = (id: string, command: string, description?: string) =>
	prompt(id, `Run "${command}"?`, {
		tool: "Bash",
		input: JSON.stringify(description === undefined ? { command } : { command, description }),
		cwd: CWD,
	});

/** The line under a prompt's question that says what the agent says its call is for. */
const agentLine = (scope: HTMLElement = document.body) =>
	scope.querySelector<HTMLElement>("[data-agent-words]");

const DEPLOY_WORDS =
	"Claude Code: \u201cDeploy billing-api to production with the webhook retries.\u201d";

describe("the agent's words for a call", () => {
	it("are under the question on the card, marked as the agent's, the command still the title", () => {
		show(deploy);

		const heading = screen.getByRole("heading", {
			name: 'Run "wrangler deploy --env production"?',
		});

		const line = agentLine();
		expect(line).toHaveTextContent(DEPLOY_WORDS, { normalizeWhitespace: false });
		expect(line?.closest("header")).toBe(heading.closest("header"));
		expect(before(heading, line!)).toBe(true);
		// The call's context keeps them whole, in their own part, as before.
		expect(screen.getByText("Why, in the agent's words")).toBeVisible();
	});

	it("are under the command in the list, marked as the agent's", () => {
		const inbox: InboxState = {
			status: "live",
			open: [deploy],
			recent: [],
			heard: new Map(),
			paused: new Map(),
		};

		render(<List inbox={inbox} selected={null} />, { wrapper: Host });
		const row = rowAt(0);
		expect(within(row).getByText('Run "wrangler deploy --env production"?')).toBeVisible();
		expect(agentLine(row)).toHaveTextContent(DEPLOY_WORDS, { normalizeWhitespace: false });
	});

	it("draw on one line, with every character that draws nothing taken out", () => {
		show(described("p-hidden", "ls", "List\nthe \u202Eselif\u202C\u200B files"));
		expect(agentLine()).toHaveTextContent("Claude Code: \u201cList the selif files\u201d", {
			normalizeWhitespace: false,
		});
		expect(agentLine()?.textContent).not.toMatch(/U\+/);
	});

	it("are cut at 120 characters, keeping their start", () => {
		const words = `Deploy ${"x".repeat(200)}`;
		show(described("p-long", "ls", words));
		expect(agentLine()).toHaveTextContent(`Claude Code: \u201c${words.slice(0, 119)}\u2026\u201d`, {
			normalizeWhitespace: false,
		});
	});

	it.each([
		["no description", undefined],
		["a blank one", " \n "],
		["one of characters that draw nothing alone", "\u200B\u202E\uFEFF"],
	])("are not drawn for a call with %s, on the card or in the list", (_name, description) => {
		const ask = described("p-none", "ls", description);
		show(ask);
		expect(agentLine()).toBeNull();
		cleanup();

		const inbox: InboxState = {
			status: "live",
			open: [ask],
			recent: [],
			heard: new Map(),
			paused: new Map(),
		};

		render(<List inbox={inbox} selected={null} />, { wrapper: Host });
		expect(within(rowAt(0)).getByText('Run "ls"?')).toBeVisible();
		expect(agentLine()).toBeNull();
	});

	it("name the agent as the ask does: someone else's by whose it is", () => {
		reader = BEA;
		show({
			...deploy,
			...stamped("person-zane", HOOK_AUDIENCE, "person-bea", true),
			raisedBy: ME,
		});
		expect(agentLine()).toHaveTextContent(
			"Zane Brooks's agent: \u201cDeploy billing-api to production with the webhook retries.\u201d",
			{ normalizeWhitespace: false },
		);
	});

	it("are drawn for a closed prompt too", () => {
		show(allowed);
		expect(agentLine()).toHaveTextContent(DEPLOY_WORDS, { normalizeWhitespace: false });
	});
});

/** A pipeline through 1Password's `op run`, as an inbox drew one over 5 lines (2026-11-28). */
const PIPE =
	"op run --env-file=.env.production -- pnpm --filter @orbit/api exec wrangler d1 execute orbit-prod --remote --command \"SELECT id, email FROM users ORDER BY created_at DESC\" | tail -n 40 | cut -d'|' -f2-4";

/** A prompt to run `command`, worded as the server words it. */
const running = (id: string, command: string) =>
	prompt(id, `Run "${command}"?`, { tool: "Bash", input: JSON.stringify({ command }), cwd: CWD });

/** The headline's classes, as a long command's title and as every other's. */
const HEADLINE = ["text-[26px]", "md:text-[34px]", "font-bold"];
const COMMAND_TITLE = ["line-clamp-3", "text-[19px]", "md:text-[22px]", "font-semibold"];

describe("a long command as the title (2026-11-28's command, drawn readable)", () => {
	it("draws past 80 characters at a command's size, three lines at most, the heading still naming it whole", () => {
		show(running("p-pipe", PIPE));
		const title = screen.getByRole("heading", { level: 1, name: `Run "${PIPE}"?` });

		expect(title).toHaveClass(...COMMAND_TITLE, "whitespace-pre-wrap");
		expect(title).not.toHaveClass("text-[26px]", "md:text-[34px]");
		// The whole command stays in its box under Command, which the title's clamp leaves to it.
		expect(screen.getByText(PIPE)).toBeVisible();
	});

	it("draws a long title whole where it says more than the command below it", () => {
		const question = `Run "${PIPE}"? And push to main.`;
		show(
			prompt("p-more", question, {
				tool: "Bash",
				input: JSON.stringify({ command: PIPE }),
				cwd: CWD,
			}),
		);
		expect(screen.getByRole("heading", { level: 1, name: question })).not.toHaveClass(
			"line-clamp-3",
		);
	});

	it("keeps a command at the headline's size, unclamped, up to 80 characters, and clamps it from 81", () => {
		// `Run "` and `"?` are 7 characters of the question.
		show(running("p-80", "x".repeat(73)));
		expect(screen.getByRole("heading", { level: 1 })).toHaveClass(...HEADLINE);
		expect(screen.getByRole("heading", { level: 1 })).not.toHaveClass("line-clamp-3");
		cleanup();

		show(running("p-81", "x".repeat(74)));
		expect(screen.getByRole("heading", { level: 1 })).toHaveClass(...COMMAND_TITLE);
	});

	it("leaves a short command as it was", () => {
		show(deploy);
		expect(screen.getByRole("heading", { level: 1 })).toHaveClass(...HEADLINE);
		expect(screen.getByRole("heading", { level: 1 })).not.toHaveClass("line-clamp-3");
	});

	it("draws a closed prompt's long command the same way", () => {
		show(
			repliedTo(running("p-pipe-closed", PIPE), {
				outcome: "answered",
				version: 1,
				answers: [{ question: "1", selected: ["Allow"] }],
			}),
		);
		expect(screen.getByRole("heading", { level: 1 })).toHaveClass(...COMMAND_TITLE);
	});

	it("clamps the list's row to three lines, breaking inside a word too long for it", () => {
		const inbox: InboxState = {
			status: "live",
			open: [running("p-pipe", PIPE)],
			recent: [],
			heard: new Map(),
			paused: new Map(),
		};

		render(<List inbox={inbox} selected={null} />, { wrapper: Host });
		expect(within(rowAt(0)).getByText(`Run "${PIPE}"?`)).toHaveClass(
			"line-clamp-3",
			"[overflow-wrap:anywhere]",
		);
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
			expect(screen.getByRole("alert")).toHaveTextContent("Your answer may not have arrived"),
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

	it("offers a colleague no move: a permission prompt is shared with them to see", async () => {
		reader = ME;
		show({
			...deploy,
			owner: BEA.id,
			...stamped(BEA.id, HOOK_AUDIENCE, ME.id, true),
			raisedBy: BEA,
		});
		expect(await screen.findByText("wrangler deploy --env production")).toBeVisible();
		// The dock is one line saying who can answer: no box and no move, so no ask back to refuse.
		expect(await screen.findByText(`Only ${BEA.name} can answer this.`)).toBeVisible();
		expect(screen.queryByRole("button", { name: /Allow/ })).toBeNull();
		expect(screen.queryByRole("button", { name: /Deny/ })).toBeNull();
		expect(screen.queryByRole("button", { name: /Dismiss/ })).toBeNull();
		expect(screen.queryByRole("button", { name: /Ask back/ })).toBeNull();
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(sent).toHaveLength(0);
	});

	it("keeps every move for the prompt's owner, whoever it is shared with", async () => {
		reader = ME;
		show({ ...deploy, owner: ME.id, raisedBy: ME, audience: HOOK_AUDIENCE });
		// Whoami has answered: the header names the person's own agent by its client.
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

const rowAt = (at: number) => screen.getAllByRole("link")[at]!;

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
			heard: new Map(),
			paused: new Map(),
		};

		render(<List inbox={inbox} selected={null} />, { wrapper: Host });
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
