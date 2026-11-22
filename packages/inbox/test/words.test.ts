import type { QuestionAsk, UpdateAsk } from "@loopbacktools/client";
import { describe, expect, it } from "vitest";
import { wordsOf } from "../src/hast.ts";
import { splitWords } from "@loopbacktools/client";
import { fold, marked, matchedLine, queryStems } from "../src/words.ts";
import type { Matched } from "../src/words.ts";
import { answeredHost, answeredMany, before, ME, neonAction, neonPlan, titleOnly } from "./neon.ts";

/** A matched line as it reads. */
const text = (line: Matched | undefined): string | undefined =>
	line?.parts.map((part) => part.text).join("");

/** The words a matched line bolds. */
const hits = (line: Matched | undefined): ReadonlyArray<string> =>
	line?.parts.filter((part) => part.hit).map((part) => part.text) ?? [];

describe("words, as the server's index holds them", () => {
	it("splits as the server does, punctuation and FTS5 syntax included", () =>
		expect(splitWords("NEAR(orange) plan.ts:42 orange,overall")).toEqual([
			"NEAR",
			"orange",
			"plan",
			"ts",
			"42",
			"orange",
			"overall",
		]));

	it("drops the empty words either end of the text leaves", () =>
		expect(splitWords("  (neon)  ")).toEqual(["neon"]));

	it("folds case and accents as unicode61 does", () => expect(fold("Crème")).toBe("creme"));

	it("stems as porter does, so retries finds retry", () =>
		expect(queryStems("retries")).toEqual(new Set(["retri"])));

	it("leaves a word of fewer than three letters unstemmed, as FTS5's porter does", () =>
		expect(queryStems("is as")).toEqual(new Set(["is", "as"])));

	it("bolds every word of a text that stems as a query's word does", () =>
		expect(
			marked("Retry the retried webhook, then retrying stops.", queryStems("retries")),
		).toEqual({
			parts: [
				{ text: "Retry", hit: true },
				{ text: " the ", hit: false },
				{ text: "retried", hit: true },
				{ text: " webhook, then ", hit: false },
				{ text: "retrying", hit: true },
				{ text: " stops.", hit: false },
			],
		}));
});

describe("the line a result shows", () => {
	it("takes the person's answer as the line, bolding the word", () =>
		expect(matchedLine(answeredHost, "neon", "me")).toEqual({
			parts: [
				{ text: "You chose ", hit: false },
				{ text: "Neon", hit: true },
				{ text: ", on the Scale plan", hit: false },
			],
		}));

	it("names the question in an ask of several", () =>
		expect(text(matchedLine(answeredMany, "neon", "me"))).toBe(
			"Database: Neon, on the Scale plan",
		));

	it("takes an answer in the person's own words under its question", () =>
		expect(text(matchedLine(answeredMany, "replica", "me"))).toBe(
			"Region: Frankfurt, with a read replica in London",
		));

	it("takes the step that holds the word", () =>
		expect(text(matchedLine(neonAction, "neon", "me"))).toBe(
			"Copy the pooled URL from the Neon console",
		));

	it("gives no line when only the title holds the word", () =>
		expect(matchedLine(titleOnly, "neon", "me")).toBeUndefined());

	it("gives no line for a list without words", () =>
		expect(matchedLine(answeredHost, "", "me")).toBeUndefined());

	it("takes what the person said before what the ask shows, the newest first", () => {
		const followedUp: QuestionAsk = {
			...answeredHost,
			thread: [
				{
					author: "human",
					by: ME,
					at: before(7),
					reply: { outcome: "follow_up", question: "Does Neon keep backups for a week?" },
				},
				{ author: "agent", at: before(6, 30), message: "Neon keeps seven days on the Scale plan." },
			],
			status: "awaiting_human",
		};

		expect(text(matchedLine(followedUp, "neon", "me"))).toBe(
			"Neon keeps seven days on the Scale plan.",
		);
	});

	it("reads someone else's answer as words in the thread, not as the person's choice", () =>
		expect(text(matchedLine(answeredHost, "neon", "someone-else"))).toBe(
			"Neon, on the Scale plan",
		));

	it("cuts the line to the sentence that holds the word", () => {
		const update: UpdateAsk = {
			...neonAction,
			kind: "update",
			status: "closed",
			prompt: {
				title: "Staging moved",
				body: "Staging is on the new database. Neon branches now back every preview! Nothing else changed.",
			},
			thread: [],
		};

		expect(text(matchedLine(update, "neon", "me"))).toBe("Neon branches now back every preview!");
	});

	it("reads markdown as it shows, its marks gone", () => {
		const update: UpdateAsk = {
			...neonAction,
			kind: "update",
			status: "closed",
			prompt: {
				title: "Staging moved",
				body: "## Done\n\n- Moved to **Neon**, on [the Scale plan](https://neon.tech)",
			},
			thread: [],
		};

		expect(text(matchedLine(update, "neon", "me"))).toBe("Moved to Neon, on the Scale plan");
	});

	it("never takes a line from a comment the plan hides, which the server never indexes", () =>
		expect(
			matchedLine(
				neonPlan("p-comment", "1. Copy the URL.\n\n<!--\nAlso drop the neon database.\n-->\n"),
				"neon",
				"me",
			),
		).toBeUndefined());

	it("reads a hard-wrapped link and emphasis as the words they show, on one line", () => {
		const line = matchedLine(
			neonPlan(
				"p-wrapped",
				"Point the app at the [Neon\nconsole](https://console.neon.tech) and run the **migrations\nagainst Neon** first.",
			),
			"neon",
			"me",
		);

		expect(text(line)).toBe(
			"Point the app at the Neon console and run the migrations against Neon first.",
		);
		expect(hits(line)).toEqual(["Neon", "Neon"]);
	});

	it("reads hard-wrapped emphasis as the words it shows", () =>
		expect(
			text(
				matchedLine(
					neonPlan("p-emphasis", "Keep the *old\nNeon branch* for a week,\nthen _drop\nit_."),
					"neon",
					"me",
				),
			),
		).toBe("Keep the old Neon branch for a week, then drop it."));

	it("keeps a list's items apart, each its own line", () =>
		expect(
			text(
				matchedLine(
					neonPlan(
						"p-list",
						"- Open the dashboard\n- Copy the Neon URL\n  from the console\n- Save it",
					),
					"neon",
					"me",
				),
			),
		).toBe("Copy the Neon URL from the console"));

	it("keeps a long line to 120 characters, ending at a word, the word it found in it", () => {
		const long =
			"Every webhook the queue retries waits twice as long as the last one did, up to a minute, and the last of them is written to the Neon dead letters table for a week before anyone looks";

		const update: UpdateAsk = {
			...neonAction,
			kind: "update",
			status: "closed",
			prompt: { title: "Retries", body: long },
			thread: [],
		};

		const line = text(matchedLine(update, "neon", "me")) ?? "";
		expect(line.length).toBeLessThanOrEqual(120);
		expect(hits(matchedLine(update, "neon", "me"))).toEqual(["Neon"]);
		const at = long.indexOf(line);
		expect(at).toBeGreaterThan(0);
		// It starts and ends at a word's edge.
		expect(long[at - 1]).toBe(" ");
		expect(long[at + line.length]).toBe(" ");
	});
});

describe("the words of markdown's tree, as the inbox copies and names them", () => {
	it("writes a line break as a new line, an element as its children's words, and nothing else", () =>
		expect(
			wordsOf({
				type: "element",
				tagName: "p",
				properties: {},
				children: [
					{ type: "text", value: "Hi Priya," },
					{ type: "element", tagName: "br", properties: {}, children: [] },
					{
						type: "element",
						tagName: "strong",
						properties: {},
						children: [{ type: "text", value: "the key" }],
					},
					{ type: "text", value: " is in." },
					{ type: "comment" },
					{ type: "raw", value: "<b>" },
				],
			}),
		).toBe("Hi Priya,\nthe key is in."));
});
