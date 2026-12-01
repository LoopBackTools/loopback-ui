import type { ActionAsk, Ask, NewNote, Reply, ReviewAsk } from "@loopbacktools/client";
import { UNSHARED } from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BlockView } from "../src/content.tsx";
import { AskDetail } from "../src/detail.tsx";
import { Host, READER, stamped } from "./host.tsx";

/*
 * Code in colour. The inbox lays each token's colour over its words as a highlight of the page (the
 * CSS Custom Highlight API), so the code's elements and words are exactly as plain code has them.
 * jsdom has no such API, so these tests give it one as the browser's is, a registry of named
 * highlights, each a set of ranges, and read back the words each colour was laid over.
 */

/** A highlight of the page: a set of ranges, as the browser's `Highlight` is. */
class PageHighlight extends Set<AbstractRange> {
	priority = 0;
	type: HighlightType = "highlight";
}

/** The page's highlights, by name, as `CSS.highlights` holds them. */
const registry = new Map<string, PageHighlight>();

/** Gives the page the highlight API, as a browser that has it does. */
const canPaint = () => {
	vi.stubGlobal("Highlight", PageHighlight);
	vi.stubGlobal("CSS", { escape: CSS.escape, supports: CSS.supports, highlights: registry });
};

// The grammars load as the inbox first colours code, a module of their own; loaded once here, so no
// test waits on the first load's transform.
beforeAll(async () => {
	await import("lowlight");
});

beforeEach(canPaint);

afterEach(() => {
	cleanup();
	localStorage.clear();
	document.getSelection()?.removeAllRanges();
	vi.unstubAllGlobals();
	registry.clear();
});

/** The words a range is over, where it starts and ends in one text node, as each the inbox lays does. */
const wordsOf = (range: AbstractRange): string => {
	if (range.startContainer !== range.endContainer) {
		throw new Error("A range runs over more than one text node.");
	}

	return (range.startContainer.textContent ?? "").slice(range.startOffset, range.endOffset);
};

/** The ranges laid in a colour, in `within` where it is given, in the order they were laid. */
const rangesIn = (colour: string, within?: Element): ReadonlyArray<AbstractRange> =>
	[...(registry.get(`loopback-code-${colour}`) ?? [])].filter(
		(range) => within === undefined || within.contains(range.startContainer),
	);

/** The words laid in a colour, in `within` where it is given. */
const painted = (colour: string, within?: Element): ReadonlyArray<string> =>
	rangesIn(colour, within).map(wordsOf);

const COLOURS = [
	"keyword",
	"type",
	"string",
	"function",
	"number",
	"comment",
	"comment-noted",
	"variable",
	"added",
	"removed",
] as const;

/** Every range laid, in any colour, in `within`. */
const everyRange = (within?: Element): ReadonlyArray<AbstractRange> =>
	COLOURS.flatMap((colour) => rangesIn(colour, within));

/** The colour laid over the character at `offset` of `node`, if any. */
const colourAt = (node: Node, offset: number): string | undefined =>
	COLOURS.find((colour) =>
		rangesIn(colour).some(
			(range) =>
				range.startContainer === node && range.startOffset <= offset && offset < range.endOffset,
		),
	);

/** The text node `words` are written in on the page, and where in it. */
const findWords = (words: string): readonly [Node, number] => {
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		const at = node.textContent?.indexOf(words) ?? -1;

		if (at !== -1) {
			return [node, at];
		}
	}

	throw new Error(`"${words}" isn't on the page.`);
};

/** The colour laid over the first character of `words` where they are written. */
const colourOf = (words: string): string | undefined => colourAt(...findWords(words));

/** The tint of the diff's line a range is in: its row's classes. */
const tintOf = (range: AbstractRange): string =>
	range.startContainer.parentElement?.closest("[class*='bg-(--loopback-diff-']")?.className ?? "";

/** The rows of a box of numbered lines, by the element each line's code is in. */
const codeLines = (box: Element): ReadonlyArray<Element> => [...box.querySelectorAll("code")];

const GREET = `/** Greets someone by name, trimmed. */
import { trim } from "./words.ts";

export interface Greeting { readonly name: string; readonly times?: number }

export async function greet({ name, times = 1 }: Greeting): Promise<string> {
  const trimmed = trim(name);
  if (trimmed === "" || times > 3) {
    return "Hello"; // nobody to name
  }
  return \`Hello, \${trimmed}\`.repeat(times);
}`;

const GREET_DIFF = `diff --git a/src/greet.ts b/src/greet.ts
--- a/src/greet.ts
+++ b/src/greet.ts
@@ -13,4 +13,4 @@
 const trimmed = name.trim();
 if (trimmed === "") {
-  return "Hello";
+  return "Hello there";
 }
`;

describe("code in colour", () => {
	it("colours a TypeScript block's keywords, types, strings, functions, numbers and comments", async () => {
		render(<BlockView block={{ type: "code", code: GREET, language: "ts" }} />);
		await waitFor(() => expect(painted("keyword")).not.toEqual([]));
		expect(painted("keyword")).toEqual([
			"import",
			"from",
			"export",
			"interface",
			"readonly",
			"readonly",
			"export",
			"async",
			"function",
			"const",
			"if",
			"return",
			"return",
		]);
		expect(painted("type")).toEqual(["Greeting", "Greeting", "Promise"]);
		expect(painted("string")).toEqual(['"./words.ts"', '""', '"Hello"', "`Hello, ", "`"]);
		expect(painted("function")).toEqual(["string", "number", "greet", "string", "trim", "repeat"]);
		expect(painted("number")).toEqual(["1", "3"]);
		expect(painted("comment")).toEqual([
			"/** Greets someone by name, trimmed. */",
			"// nobody to name",
		]);
		// A name a type declares, as the board draws `name:` and `times?:`.
		expect(painted("variable")).toEqual(["name", "times"]);
		// What a template string puts in it is code, drawn as the code around it is.
		expect(colourOf("${trimmed}")).toBeUndefined();
	});

	it("keeps every element and word of a block, a diff and a fence exactly as plain code has them", async () => {
		const blocks = (
			<>
				<BlockView
					block={{ type: "code", code: `${GREET}\nconst hidden = "a​b";`, language: "ts" }}
				/>
				<BlockView block={{ type: "diff", diff: GREET_DIFF }} />
				<BlockView block={{ type: "markdown", text: "```ts\nconst answer = 42;\n```" }} />
			</>
		);

		vi.unstubAllGlobals();
		const plain = render(blocks).container.innerHTML;
		cleanup();
		canPaint();
		const { container } = render(blocks);
		await waitFor(() => expect(painted("number")).toContain("42"));
		expect(painted("keyword", container)).toContain("return");
		expect(container.innerHTML).toBe(plain);
		// A character that draws nothing is still drawn as its code point, in its own colours: the
		// string's colour is laid over the words either side of it, never over its mark.
		expect(painted("string")).toEqual(expect.arrayContaining(['"a', 'b"']));
		expect(everyRange().map(wordsOf).join("")).not.toContain("U+200B");
	});

	it("takes the language from the file's name where a code block names none", async () => {
		render(<BlockView block={{ type: "code", code: GREET, filename: "src/greet.ts" }} />);
		await waitFor(() => expect(painted("keyword")).toContain("interface"));
	});

	it("colours nothing of a language it doesn't know, or of a block that names none", async () => {
		const { container } = render(
			<>
				<BlockView block={{ type: "code", code: "const known = 1;", language: "ts" }} />
				<BlockView block={{ type: "code", code: "const unknown = 1;", language: "klingon" }} />
				<BlockView block={{ type: "code", code: "const unnamed = 1;" }} />
				<BlockView block={{ type: "code", code: "const notes = 1;", filename: "NOTES" }} />
			</>,
		);

		await waitFor(() => expect(painted("keyword")).toEqual(["const"]));
		const [, unknown, unnamed, notes] = container.querySelectorAll("figure");
		expect(everyRange(unknown)).toEqual([]);
		expect(everyRange(unnamed)).toEqual([]);
		expect(everyRange(notes)).toEqual([]);
	});

	it("colours a huge block only as far as its cap, and draws the rest plain", async () => {
		const lines = Array.from({ length: 5000 }, (_, at) => `const line${at} = ${at};`);

		const { container } = render(
			<BlockView block={{ type: "code", code: lines.join("\n"), language: "ts" }} />,
		);

		await waitFor(() => expect(painted("keyword")).not.toEqual([]));

		const rows = codeLines(container);
		expect(rows).toHaveLength(5000);
		expect(painted("keyword", rows[0])).toEqual(["const"]);
		expect(everyRange(rows.at(-1))).toEqual([]);
		expect(painted("keyword").length).toBeLessThan(5000);
	});

	it("lays a diff's colours over its lines, their green and red tints as they were", async () => {
		const { container } = render(<BlockView block={{ type: "diff", diff: GREET_DIFF }} />);
		await waitFor(() => expect(painted("string")).not.toEqual([]));

		const [removed, added] = rangesIn("string").filter((range) => wordsOf(range).includes("Hello"));
		expect(removed === undefined ? "" : wordsOf(removed)).toBe('"Hello"');
		expect(added === undefined ? "" : wordsOf(added)).toBe('"Hello there"');
		expect(removed === undefined ? "" : tintOf(removed)).toContain("bg-(--loopback-diff-removed)");
		expect(added === undefined ? "" : tintOf(added)).toContain("bg-(--loopback-diff-added)");
		expect(painted("keyword", container)).toEqual(["const", "if", "return", "return"]);
		expect(painted("function", container)).toEqual(["trim"]);
	});

	it("keeps the colours of a block's line a comment is on, its comments in the noted grey", async () => {
		const { container } = render(
			<BlockView
				block={{
					type: "code",
					code: "const first = 1; // one\nconst second = 2; // two",
					language: "ts",
				}}
				hooks={{ marked: (line) => line === 2 }}
			/>,
		);

		await waitFor(() => expect(painted("keyword")).toEqual(["const", "const"]));
		const [first, second] = codeLines(container);
		expect(painted("number", second)).toEqual(["2"]);
		expect(painted("comment", first)).toEqual(["// one"]);
		expect(painted("comment-noted", first)).toEqual([]);
		expect(painted("comment", second)).toEqual([]);
		expect(painted("comment-noted", second)).toEqual(["// two"]);
	});

	it("keeps the colours of a diff's line a comment is on, its comments in the noted grey", async () => {
		render(
			<BlockView
				block={{
					type: "diff",
					diff: `diff --git a/src/tries.ts b/src/tries.ts
--- a/src/tries.ts
+++ b/src/tries.ts
@@ -1,1 +1,1 @@
-const tries = 5; // too few
+const tries = 6; // enough
`,
				}}
				hooks={{ marked: (line, side) => line === 1 && side === "new" }}
			/>,
		);

		await waitFor(() => expect(painted("keyword")).toEqual(["const", "const"]));
		expect(painted("number")).toEqual(["5", "6"]);
		expect(painted("comment")).toEqual(["// too few"]);
		expect(painted("comment-noted")).toEqual(["// enough"]);
	});

	it("colours a fence in markdown by its language", async () => {
		render(
			<BlockView
				block={{
					type: "markdown",
					text: "```python\ndef twice(x):\n    return x * 2  # once more\n```",
				}}
			/>,
		);

		await waitFor(() => expect(painted("keyword")).toEqual(["def", "return"]));
		expect(painted("function")).toEqual(["twice"]);
		expect(painted("number")).toEqual(["2"]);
		expect(painted("comment")).toEqual(["# once more"]);
	});

	it("colours a diff fence's added and removed lines as a diff's signs are", async () => {
		render(<BlockView block={{ type: "markdown", text: "```diff\n-old\n+new\n```" }} />);
		await waitFor(() => expect(painted("added")).toEqual(["+new"]));
		expect(painted("removed")).toEqual(["-old"]);
	});
});

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const CWD = "/Users/zane/code/billing-api";

/** A permission prompt for `tool` with `input`, as the server opens one. */
const permission = (tool: string, input: Record<string, string>): Ask => ({
	id: `p-${tool}`,
	kind: "question",
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1", UNSHARED, "person-1", true),
	client: "claude-code 2.0.31",
	thread: [],
	createdAt: minutesAgo(0),
	updatedAt: minutesAgo(0),
	prompt: {
		questions: [{ question: `Use ${tool}?`, options: [{ label: "Allow" }, { label: "Deny" }] }],
	},
	permission: { tool, input: JSON.stringify(input), cwd: CWD },
});

const showAsk = (ask: Ask) =>
	render(
		<Host reader={READER}>
			<AskDetail ask={ask} />
		</Host>,
	);

describe("commands and tool calls in colour", () => {
	it("colours a permission prompt's command as a shell's", async () => {
		showAsk(
			permission("Bash", {
				command: 'cd ~/code/loopback && grep -rn "Archive" src | head -20',
				description: "Find where Archive is drawn.",
			}),
		);

		await waitFor(() => expect(painted("function")).toEqual(["cd", "head"]));
		expect(painted("string")).toEqual(['"Archive"']);
	});

	it("colours an action's command by its fence's language", async () => {
		const action: ActionAsk = {
			id: "a-loop",
			kind: "action",
			version: 1,
			status: "awaiting_human",
			waiting: true,
			project: "billing-api",
			client: "claude-code 2.0.31",
			owner: "person-1",
			...stamped("person-1"),
			thread: [],
			createdAt: minutesAgo(1),
			updatedAt: minutesAgo(1),
			prompt: {
				title: "Echo every file",
				steps: '1. Run it:\n\n   ```bash\n   for f in *.ts; do echo "$f"; done\n   ```\n',
			},
		};

		showAsk(action);
		await waitFor(() => expect(painted("keyword")).toEqual(["for", "in", "do", "done"]));
		expect(painted("function")).toEqual(["echo"]);
		expect(painted("variable")).toEqual(["$f"]);
	});

	it("colours a Write's file and an Edit's change by the file's name", async () => {
		showAsk(permission("Write", { file_path: `${CWD}/src/a.py`, content: "import os\n" }));
		await waitFor(() => expect(painted("keyword")).toEqual(["import"]));
		cleanup();
		registry.clear();
		showAsk(
			permission("Edit", {
				file_path: `${CWD}/src/greet.ts`,
				old_string: 'return "Hello";',
				new_string: 'return "Hello there";',
			}),
		);

		await waitFor(() => expect(painted("string")).toEqual(['"Hello"', '"Hello there"']));
		expect(screen.getByRole("deletion")).toHaveTextContent('return "Hello";');
		expect(painted("keyword")).toEqual(["return", "return"]);
	});
});

/** A review of a block of code, a diff and a fence in markdown, which the person comments on. */
const review: ReviewAsk = {
	id: "r-colours",
	kind: "review",
	plan: false,
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1"),
	client: "claude-code 2.0.31",
	thread: [],
	createdAt: minutesAgo(20),
	updatedAt: minutesAgo(20),
	prompt: {
		title: "Greet people by name",
		content: [
			{ type: "code", filename: "src/greet.ts", code: GREET, language: "ts" },
			{ type: "diff", diff: GREET_DIFF },
			{ type: "markdown", text: "The answer:\n\n```ts\nconst answer = 4096;\n```" },
		],
	},
};

let sent: Array<Reply> = [];

/** Selects `words` where they are written on the page, as a person's drag over them does. */
const selectText = (words: string) => {
	const [node, at] = findWords(words);
	const range = document.createRange();
	range.setStart(node, at);
	range.setEnd(node, at + words.length);
	act(() => {
		const selection = document.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
		document.dispatchEvent(new Event("selectionchange"));
	});
};

/**
 * What a comment on `words` is on, once sent: selected, commented on and sent with Request changes,
 * on the review drawn in colour where `coloured`, and as plain code otherwise. In colour, `words` are
 * first seen to be inside a token coloured `colour`.
 */
const commentedOn = async (
	words: string,
	coloured: { readonly colour: string } | undefined,
): Promise<NewNote["on"]> => {
	if (coloured === undefined) {
		vi.unstubAllGlobals();
	}

	stubSending();
	const user = userEvent.setup();
	showAsk(review);

	if (coloured !== undefined) {
		await waitFor(() => expect(colourOf(words)).toBe(coloured.colour));
	} else {
		expect(everyRange()).toEqual([]);
	}

	selectText(words);
	expect(document.getSelection()?.toString()).toBe(words);
	await user.click(screen.getByRole("button", { name: "Comment" }));
	await user.type(screen.getByRole("textbox", { name: "Comment" }), "Why?");
	await user.click(screen.getByRole("button", { name: "Comment" }));
	await user.click(screen.getByRole("button", { name: /Request changes/ }));
	await waitFor(() => expect(sent).toHaveLength(1));
	const reply = sent[0];
	const note = reply?.outcome === "changes_requested" ? reply.notes?.at(-1) : undefined;

	if (note === undefined) {
		throw new Error("No note was sent.");
	}

	cleanup();
	localStorage.clear();
	document.getSelection()?.removeAllRanges();
	vi.unstubAllGlobals();
	registry.clear();
	canPaint();

	return note.on;
};

/** Takes what the review's reply sends, and answers as Loopback does. */
const stubSending = () => {
	sent = [];
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (new URL(url).pathname.endsWith("/reply")) {
			sent.push(JSON.parse(String(init?.body)));

			return Response.json({ ...review, status: "awaiting_agent" });
		}

		return Response.json({ code: "not_found", message: "Nothing here" }, { status: 404 });
	});
};

describe("commenting on code in colour", () => {
	it("takes the same line for a word selected inside a coloured token of a block as of plain code", async () => {
		const plain = await commentedOn("async", undefined);
		expect(plain).toEqual({ block: 1, lines: { start: 6, end: 6 } });
		expect(await commentedOn("async", { colour: "keyword" })).toEqual(plain);
	});

	it("takes the same line and side for a word inside a coloured token of a diff as of plain code", async () => {
		const plain = await commentedOn("Hello there", undefined);
		expect(plain).toEqual({ block: 2, lines: { start: 15, end: 15, side: "new" } });
		expect(await commentedOn("Hello there", { colour: "string" })).toEqual(plain);
	});

	it("takes the same words for a word selected inside a coloured token of a fence as of plain code", async () => {
		const plain = await commentedOn("4096", undefined);
		expect(plain).toEqual({ block: 3, quote: "4096" });
		expect(await commentedOn("4096", { colour: "number" })).toEqual(plain);
	});
});
