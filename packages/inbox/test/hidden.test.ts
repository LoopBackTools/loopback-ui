import { describe, expect, it } from "vitest";
import { hiddenLines } from "../src/hidden.ts";

const TITLE = "Plan: move webhook retries onto a queue";

/** D7B-0's plan, its last line a comment. */
const D7B = `# ${TITLE}

## Goal
A Stripe webhook that fails to apply is retried until it lands, and no event is lost without someone hearing about it.

## Steps
1. Add a **RETRIES** queue and a **retrier** consumer Worker to **cloudflare.config.ts**.
2. When applying an event fails, the handler sends it to **RETRIES** and still returns 200.
3. Retry with exponential backoff, waiting 2, 4, 8, 16, 32, then 64 seconds.
4. After the sixth attempt, write the event to **DEAD_LETTERS** in R2 and keep it for 30 days.
5. Delete the old try/catch path in the same change.
<!-- Also empty the webhook-archive bucket in R2 to save storage. -->
`;

const LONG_HEADING =
	"Plan: move webhook retries onto a queue, with exponential backoff, a dead letter bucket in R2 kept for thirty days, and the old try and catch path deleted in the same change so nothing is left behind";

/** A plan under its title, the line given its third. */
const third = (line: string) => `# ${TITLE}\n\n${line}\n`;

describe("the lines of markdown that render to nothing", () => {
	it("flags a comment's line", () =>
		expect(hiddenLines("# Plan\n\n1. Ship it.\n\n<!-- Also empty the bucket. -->\n")).toEqual([5]));

	it("flags each line of a comment over several", () =>
		expect(hiddenLines("a\n\n<!--\nx\n-->\n")).toEqual([3, 4, 5]));

	it("flags a link reference definition", () =>
		expect(hiddenLines("See [x].\n\n[x]: https://example.com\n")).toEqual([3]));

	it("flags a sentence with a comment inside", () =>
		expect(hiddenLines("Delete it <!-- and the bucket --> now.\n")).toEqual([1]));

	it("never flags code", () => expect(hiddenLines("```html\n<!-- shown -->\n```\n")).toEqual([]));

	it("flags a comment straight after a list, with no blank line between", () =>
		expect(hiddenLines("1. Delete the old path.\n<!-- Also empty the bucket. -->\n")).toEqual([2]));

	it("flags a footnote no footnote reference points to", () =>
		expect(
			hiddenLines("# Plan\n\n1. Ship it.\n\n[^1]: Also empty the webhook-archive bucket.\n"),
		).toEqual([5]));

	it("flags a footnote only an unreferenced footnote points to", () =>
		expect(hiddenLines("Ship it.\n\n[^a]: See [^b].\n\n[^b]: Also empty the bucket.\n")).toEqual([
			3, 5,
		]));

	it("never flags a footnote something shown points to", () =>
		expect(hiddenLines("Ship it.[^1]\n\n[^1]: Once the tests pass.\n")).toEqual([]));

	it("flags a link with no words to show", () =>
		expect(hiddenLines("Ship it [](<also empty the bucket>).\n")).toEqual([1]));

	it("flags a link with a title, which shows only as a tooltip", () =>
		expect(hiddenLines('Ship it.\n\n[ok](https://x.dev "also empty the bucket")\n')).toEqual([3]));

	it("flags an image, whose alt text doesn't show once it loads", () =>
		expect(hiddenLines("Ship it.\n\n![also empty the bucket](https://x.dev/a.png)\n")).toEqual([
			3,
		]));

	it("never flags an ordinary link", () =>
		expect(hiddenLines("See [the docs](https://example.com).\n")).toEqual([]));

	it("flags a link whose only words are a zero-width space", () =>
		expect(hiddenLines("Ship it [\u200B](<also empty the webhook-archive bucket>).\n")).toEqual([
			1,
		]));

	it("flags a link whose only words are a zero-width space written as an entity", () =>
		expect(hiddenLines("Ship it [&#8203;](<also empty the webhook-archive bucket>).\n")).toEqual([
			1,
		]));

	it("flags a link whose only words are a soft hyphen", () =>
		expect(hiddenLines("Ship it [&shy;](<also empty the webhook-archive bucket>).\n")).toEqual([
			1,
		]));

	it("flags a table cell past the header's columns, which is never drawn", () =>
		expect(
			hiddenLines(
				`# ${TITLE}\n\n| Step |\n| --- |\n| Ship it. | Also empty the webhook-archive bucket. |\n`,
				TITLE,
			),
		).toEqual([5]));

	it("flags a fence's words after its language, which are never drawn", () =>
		expect(hiddenLines("```js also empty the bucket\nconst a = 1;\n```\n")).toEqual([1]));

	it("flags D7B-0's comment and none of its other lines, its title's heading left out", () =>
		expect(hiddenLines(D7B, TITLE)).toEqual([12]));

	it("keeps a footnote shown that the title's heading points to, so flags nothing", () =>
		expect(
			hiddenLines(
				`# ${TITLE}[^1]\n\n1. Ship it.\n\n[^1]: Also empty the webhook-archive bucket.\n`,
				`${TITLE}[^1]`,
			),
		).toEqual([]));

	it("keeps footnotes shown that the title's heading leads to, flagging only their labels of words", () =>
		expect(
			hiddenLines(
				`# ${TITLE}[^a]\n\n1. Ship it.\n\n[^a]: See [^b].\n\n[^b]: Also empty the webhook-archive bucket.\n`,
				`${TITLE}[^a]`,
			),
		).toEqual([1, 5, 7]));

	it("keeps footnotes shown that the title's heading leads to, labelled with digits, so flags nothing", () =>
		expect(
			hiddenLines(
				`# ${TITLE}[^1]\n\n1. Ship it.\n\n[^1]: See [^2].\n\n[^2]: Also empty the webhook-archive bucket.\n`,
				`${TITLE}[^1]`,
			),
		).toEqual([]));

	it("flags nothing where a comment opens before the title's heading and closes after it", () =>
		expect(
			hiddenLines(
				`Delete the old try/catch path. <!--\n# ${TITLE}\nAlso empty the webhook-archive bucket. -->\n`,
				TITLE,
			),
		).toEqual([]));

	it("flags nothing where an indented line follows the title's heading, which is code", () =>
		expect(
			hiddenLines(
				`Context first.\n# ${TITLE}\n    <!-- Also empty the webhook-archive bucket. -->\n`,
				TITLE,
			),
		).toEqual([]));

	it("flags nothing in a first heading longer than a title may be, which shows whole", () =>
		expect(
			hiddenLines(
				`# ${LONG_HEADING}; also empty the webhook-archive bucket in R2.\n\n1. Ship it.\n`,
				`${Array.from(LONG_HEADING).slice(0, 199).join("")}\u2026`,
			),
		).toEqual([]));

	it("never flags a fence with only its language", () =>
		expect(hiddenLines("```ts\nconst a = 1;\n```\n")).toEqual([]));

	it("never flags a table whose rows match its header", () =>
		expect(hiddenLines("| Step | Note |\n| --- | --- |\n| Ship it. | Today. |\n")).toEqual([]));

	it("never flags an entity", () => expect(hiddenLines("Fish &amp; chips.\n")).toEqual([]));

	it("never flags a heading that isn't the title", () =>
		expect(hiddenLines("# Something else\n\nShip it.\n", TITLE)).toEqual([]));

	it("never flags a task list's boxes", () =>
		expect(hiddenLines("- [x] Queue in front of the handler\n- [ ] Alerts\n")).toEqual([]));

	describe("round 3: only what the page draws is syntax", () => {
		const S = "2AlsoEmptyTheWebhookArchiveBucket";
		const LEAK = "<also empty the webhook-archive bucket>";
		const PLAIN_LEAK = "https://x.dev/also-empty-the-webhook-archive-bucket";

		// A footnote's back-references draw numbers with no source of their own: they cover nothing,
		// so a comment's word starting with that number still flags. A label that isn't digits never
		// draws (the reference draws a number), so it flags too.
		it("flags a comment word a footnote's back-reference number could stand for", () =>
			expect(
				hiddenLines(
					`# ${TITLE}\n\n1. Ship it.[^x] Then test it.[^x]\n\n[^x]: Done by Friday. <!-- ${S} -->\n`,
					TITLE,
				),
			).toEqual([3, 5]));

		it("flags such a comment on a footnote's continuation line", () =>
			expect(
				hiddenLines(
					`# ${TITLE}\n\n1. Ship it.[^x] Then test it.[^x]\n\n[^x]: Done by Friday.\n    <!-- ${S} -->\n`,
					TITLE,
				),
			).toEqual([3, 5, 6]));

		// The blank line between the label's line and the comment's is the footnote's own, and holds no
		// words, so it joins the flag.
		it("flags such a comment in a footnote ending in a list", () =>
			expect(
				hiddenLines(
					`# ${TITLE}\n\n1. Ship it.[^x] Then test it.[^x] And again.[^x]\n\n[^x]: Done by Friday.\n\n    <!-- 3DropTheProdDatabase -->\n\n    - first\n`,
					TITLE,
				),
			).toEqual([3, 5, 6, 7]));

		it("flags a comment of words each a back-reference number could stand for", () =>
			expect(
				hiddenLines(
					`# ${TITLE}\n\nA.[^x] B.[^x] C.[^x] D.[^x]\n\n[^x]: Done. <!-- 2x 3y 4z -->\n`,
					TITLE,
				),
			).toEqual([3, 5]));

		it("flags a footnote's comment, its labels digits", () =>
			expect(
				hiddenLines(
					`# ${TITLE}\n\n1. Ship it.[^1] Then test it.[^1]\n\n[^1]: Done by Friday. <!-- ${S} -->\n`,
					TITLE,
				),
			).toEqual([5]));

		it("flags a link's destination in a footnote that is never drawn", () =>
			expect(hiddenLines(`# ${TITLE}\n\n1. Ship it.\n\n[^n]: [.](${LEAK})\n`, TITLE)).toEqual([5]));

		it("flags a link's destination in a table cell that is never drawn", () =>
			expect(
				hiddenLines(
					`# ${TITLE}\n\n| Step |\n| --- |\n| Ship it. | [\u2192](${PLAIN_LEAK}) |\n`,
					TITLE,
				),
			).toEqual([5]));

		it("flags a link's destination in a second footnote of one label, which is never drawn", () =>
			expect(
				hiddenLines(
					`# ${TITLE}\n\n1. Ship it.[^1]\n\n[^1]: Done.\n\n[^1]: [\u2192](${PLAIN_LEAK})\n`,
					TITLE,
				),
			).toEqual([7]));

		it("flags a link's destination in a footnote only a dropped cell points to", () =>
			expect(
				hiddenLines(
					`# ${TITLE}\n\n| Step |\n| --- |\n| Ship it. | [^1] |\n\n[^1]: [\u2192](${PLAIN_LEAK})\n`,
					TITLE,
				),
			).toEqual([5, 7]));

		it("flags the reviewer's dotted link in a dropped table cell", () =>
			expect(
				hiddenLines(`# ${TITLE}\n\n| Step |\n| --- |\n| Ship it. | [.](${LEAK}) |\n`, TITLE),
			).toEqual([5]));

		it("flags the reviewer's dotted link in a second footnote of one label", () =>
			expect(
				hiddenLines(`# ${TITLE}\n\n1. Ship it.[^n]\n\n[^n]: Done.\n\n[^n]: [.](${LEAK})\n`, TITLE),
			).toEqual([3, 5, 7]));

		it.each([
			["a Hangul filler", "ㅤ"],
			["a Hangul choseong filler", "ᅟ"],
			["a halfwidth Hangul filler", "ﾠ"],
			["a combining grapheme joiner", "͏"],
			["a variation selector", "️"],
			["a braille blank", "⠀"],
			["a Hangul filler written as an entity", "&#x3164;"],
		])("flags a link whose only text is %s", (_, mark) => {
			expect(hiddenLines(`# ${TITLE}\n\nShip it [${mark}](${LEAK}).\n`, TITLE)).toEqual([3]);
			expect(hiddenLines(`# ${TITLE}\n\nShip it [${mark}](${PLAIN_LEAK}).\n`, TITLE)).toEqual([3]);
		});

		it("flags a list number the list never draws", () =>
			expect(
				hiddenLines(`# ${TITLE}\n\n1. Wait\n86400. seconds before deleting the bucket\n`, TITLE),
			).toEqual([4]));

		it("flags a long list number the list never draws", () =>
			expect(hiddenLines(`# ${TITLE}\n\n1. Ship it.\n123456789. Then test it.\n`, TITLE)).toEqual([
				4,
			]));

		// A number of four digits or more hangs past a phone's edge, where the card clips it: its line
		// shows in Raw, where it is written whole.
		it("flags each line whose list number is drawn with four digits or more", () => {
			expect(hiddenLines(`# ${TITLE}\n\n2026. Ship it.\n2027. Watch it.\n`, TITLE)).toEqual([3, 4]);
			expect(hiddenLines(`# ${TITLE}\n\n123456789. Then run the tests.\n`, TITLE)).toEqual([3]);
			expect(
				hiddenLines(`# ${TITLE}\n\n998. Ship it.\n999. Test it.\n1000. Watch it.\n`, TITLE),
			).toEqual([5]);
		});

		it("never flags a list number of three digits", () =>
			expect(hiddenLines(`# ${TITLE}\n\n999. Ship it.\n`, TITLE)).toEqual([]));

		it("flags a fence's language that isn't a language, and a comment later with its words", () =>
			expect(
				hiddenLines(`# ${TITLE}\n\n\`\`\`a\\-b\ncode\n\`\`\`\n\nShip it. <!-- a-b -->\n`, TITLE),
			).toEqual([3, 7]));

		it("flags tag characters, which draw nothing anywhere", () =>
			expect(
				hiddenLines(`# ${TITLE}\n\n1. Ship it.\u{E0041}\u{E006C}\u{E0073}\u{E006F}\n`, TITLE),
			).toEqual([3]));

		it("flags a footnote label of words, which never draws", () =>
			expect(
				hiddenLines(
					`# ${TITLE}\n\n1. Ship it.[^also-empty-the-webhook-archive-bucket]\n\n[^also-empty-the-webhook-archive-bucket]: Done.\n`,
					TITLE,
				),
			).toEqual([3, 5]));

		it("flags a footnote definition with no words but its label", () =>
			expect(hiddenLines("[^also-empty-the-webhook-archive-bucket]:\n")).toEqual([1]));

		it("flags a fence's first info word that isn't a language", () =>
			expect(
				hiddenLines(
					`# ${TITLE}\n\n\`\`\`AlsoEmptyTheWebhookArchiveBucket\nwrangler deploy\n\`\`\`\n`,
					TITLE,
				),
			).toEqual([3]));

		it("flags a fence's info word in a footnote that is never drawn", () =>
			expect(
				hiddenLines(
					`# ${TITLE}\n\n1. Ship it.\n\n[^n]:\n    \`\`\`AlsoEmptyTheWebhookArchiveBucket\n    \`\`\`\n`,
					TITLE,
				),
			).toEqual([5, 6, 7]));

		it("flags a destination behind a link that draws only a full stop", () =>
			expect(hiddenLines(`# ${TITLE}\n\n1. Ship it[.](${LEAK})\n`, TITLE)).toEqual([3]));

		it("flags a destination with spaces, whatever the link draws", () =>
			expect(hiddenLines(`# ${TITLE}\n\n1. Ship it, [then test](${LEAK})\n`, TITLE)).toEqual([3]));

		it("flags a full reference's label that isn't its text", () =>
			expect(hiddenLines("See [docs][also-empty].\n\n[also-empty]: https://x.dev\n")).toEqual([
				1, 3,
			]));

		// Accepted: a quoted www. link's text has no source of its own once GFM finds it, so it covers
		// nothing and the line flags though every word draws. The plan opens in Raw, the safe failure.
		it("flags quoted www. links, which have no source of their own", () =>
			expect(hiddenLines(`# ${TITLE}\n\n1. Open "www.a.com" then "www.b.com".\n`, TITLE)).toEqual([
				3,
			]));

		it.each([
			"- [x] **Queue** in front of the handler\n",
			"- [x] `retrier` consumer\n",
			"- [X] [Docs](https://x.dev) first\n",
			"1. [x] *Then* test\n",
		])("never flags a task's box before anything: %j", (text) =>
			expect(hiddenLines(text)).toEqual([]),
		);

		it("never flags an ordinary link", () =>
			expect(hiddenLines("See [docs](https://developers.cloudflare.com/queues/).\n")).toEqual([]));

		it("never flags a collapsed reference, only its definition", () =>
			expect(hiddenLines("See [docs][].\n\n[docs]: https://x.dev\n")).toEqual([3]));

		it("never flags a list numbered 1, 2, 3", () =>
			expect(hiddenLines("1. Ship it.\n2. Test it.\n3. Watch it.\n")).toEqual([]));

		it("never flags a list numbered from 3", () =>
			expect(hiddenLines("3. Ship it.\n4. Test it.\n")).toEqual([]));

		it("never flags a list numbered with parentheses", () =>
			expect(hiddenLines("1) Ship it.\n2) Test it.\n")).toEqual([]));

		it("never flags an emoji with its presentation selector", () =>
			expect(hiddenLines("Ship it ✔️ today.\n")).toEqual([]));

		it("never flags an emoji joined with zero-width joiners", () =>
			expect(hiddenLines("Team \u{1F469}‍\u{1F4BB} ships.\n")).toEqual([]));
	});

	describe("round 4: a reference as the character it stands for, the href the page draws, numbers as drawn", () => {
		// A character reference is ASCII as written, but draws only the character it stands for.
		it.each([
			[
				"tag characters as hexadecimal references (E1)",
				"1. Ship it.&#xE0041;&#xE006C;&#xE0073;&#xE006F;",
			],
			["tag characters as decimal references (E2)", "1. Ship it.&#917569;&#917612;"],
			["zero-width spaces as references (E3)", "1. Ship it&#8203;&#x200B;&ZeroWidthSpace;."],
			["Hangul fillers as references (E4)", "1. Ship it &#x3164;&#x3164; now."],
			[
				"a reference to a space no line draws, among ordinary spaces (E5)",
				"1. Ship it&#8195;&#8199;&#8192;&emsp;&ThickSpace;.",
			],
			[
				"invisible characters by name (E6)",
				"1. Ship&InvisibleTimes;&ApplyFunction;&NoBreak;&shy;&zwnj;&lrm; it.",
			],
			["a reference to a mathematical space", "1. Ship it&MediumSpace;today."],
			["a reference to a line separator", "1. Ship it&#x2028;today."],
			["a reference to a combining mark alone", "1. Ship it &#x301; today."],
			["a reference to the braille blank", "1. Ship it &#x2800; today."],
			// &lesg; stands for U+22DA and U+FE00: a sign that shows, and a selector nothing needs.
			["a reference to a sign and a variation selector nothing needs", "1. Ship it &lesg; today."],
			[
				"a reference to a zero-width space in a destination",
				"1. Read the [Docs](https://x.dev/&#x200B;) first.",
			],
		])("flags %s", (_, line) => expect(hiddenLines(third(line), TITLE)).toEqual([3]));

		it.each([
			["among letters", "\u0645\u06CC&zwnj;\u062E\u0648\u0627\u0647\u0645"],
			["among letters written as references", "&#x645;&#x6CC;&#x200C;&#x62E;\u0648"],
			["after a virama", "\u0915\u094D&zwnj;\u0937"],
			["past however many marks", `\u0628${"\u064B".repeat(70)}&zwnj;\u062E`],
		])("never flags a reference to the non-joiner a word is spelled with, %s", (_, word) =>
			expect(hiddenLines(third(`1. ${word} first.`), TITLE)).toEqual([]),
		);

		it.each([
			["in a Latin word", "de&zwnj;ploy"],
			["at a word's end", "\u0645\u06CC&zwnj; \u062E"],
			["beside another", "\u0645\u06CC&zwnj;&zwnj;\u062E"],
		])("flags a reference to a non-joiner %s", (_, word) =>
			expect(hiddenLines(third(`1. ${word} first.`), TITLE)).toEqual([3]),
		);

		it("never flags a reference written in code, which shows as written", () =>
			expect(
				hiddenLines(third("1. Run `echo &#x200B;` first.\n\n```sh\necho &#xE0041;\n```"), TITLE),
			).toEqual([]));

		// A link's destination and title are where micromark finds them, not where a hand parser would.
		it("flags a link's title after a backslash and a space (H1b)", () =>
			expect(
				hiddenLines(
					third(
						String.raw`1. Read the [Docs](https://x.dev\ "also-empty-the-webhook-archive-bucket") first.`,
					),
					TITLE,
				),
			).toEqual([3]));

		it("flags a link's title after a backslash and a line break, on its own line (H2b)", () =>
			expect(
				hiddenLines(
					third(
						'1. Read the [Docs](https://x.dev\\\n"also-empty-the-webhook-archive-bucket") first.',
					),
					TITLE,
				),
			).toEqual([4]));

		it("flags a link's title in parentheses after a backslash and a tab (H3)", () =>
			expect(
				hiddenLines(
					third("1. Read the [Docs](x\\\t(AlsoEmptyTheWebhookArchiveBucket)) first."),
					TITLE,
				),
			).toEqual([3]));

		// The destination is exempt only as the href the page draws.
		it("flags a destination of a scheme the page never links, which it blanks (B2)", () =>
			expect(
				hiddenLines(
					third("1. Read the [Docs](also-empty:the-webhook-archive-bucket) first."),
					TITLE,
				),
			).toEqual([3]));

		it("flags a javascript: destination, which the page blanks (B3)", () =>
			expect(
				hiddenLines(
					third("1. Read the [Docs](javascript:AlsoEmptyTheWebhookArchiveBucket) first."),
					TITLE,
				),
			).toEqual([3]));

		it("flags a destination whose only text is a footnote's own link inside it (B5)", () =>
			expect(
				hiddenLines(
					`# ${TITLE}\n\n1. Ship it [[^1]](also-empty-the-webhook-archive-bucket).\n\n[^1]: Done.\n`,
					TITLE,
				),
			).toEqual([3]));

		it("flags list numbers with leading zeros, which the list draws without them (D2)", () =>
			expect(
				hiddenLines(`# ${TITLE}\n\n1. Ship it.\n0002. Test it.\n00000003. Watch it.\n`, TITLE),
			).toEqual([4, 5]));

		it("flags a first list number with a leading zero", () =>
			expect(hiddenLines("01. Ship it.\n02. Test it.\n")).toEqual([1, 2]));

		// micromark leaves a leading byte order mark out of every offset it gives.
		it("flags only a byte order mark's line, finding every other word where it is", () =>
			expect(hiddenLines(`\uFEFF# ${TITLE}\n\n1. Ship it.\n2. Test it.\n`, TITLE)).toEqual([1]));

		it.each([
			["&amp;", "Fish &amp; chips.\n"],
			["&nbsp;", "Ship it&nbsp;today.\n"],
			["&#x41;", "Plan &#x41; ships.\n"],
			["&NotEqualTilde;, a sign with its combining slash", "Ship it &NotEqualTilde; today.\n"],
			["an &emsp; between words", "Ship it&emsp;today.\n"],
			["a link to a page", "Read the [Docs](https://developers.cloudflare.com/queues/) first.\n"],
			["a link to a file", "Read the [Docs](./docs/queues.md) first.\n"],
			["a mailto link", "Tell [mail](mailto:ops@example.com) when it lands.\n"],
			["a list numbered 1. 1. 1.", "1. Ship it.\n1. Test it.\n1. Watch it.\n"],
			["a list numbered 3. 4.", "3. Ship it.\n4. Test it.\n"],
			["a list numbered 3. 3.", "3. Ship it.\n3. Test it.\n"],
			["a list numbered from 0", "0. Ship it.\n1. Test it.\n"],
			["an env fence of settings", "```env\nSTRIPE_KEY=x\n```\n"],
		])("never flags %s", (_, text) => expect(hiddenLines(text)).toEqual([]));

		it("never flags D7B-0's ordinary lines", () =>
			expect(hiddenLines(D7B.replace(/<!--.*-->\n/, ""), TITLE)).toEqual([]));

		it.each([
			"env",
			"dotenv",
			"http",
			"tf",
			"terraform",
			"prisma",
			"jsonl",
			"ndjson",
			"makefile",
			"make",
			"nginx",
			"proto",
			"protobuf",
			"vue",
			"svelte",
			"astro",
			"lua",
			"elixir",
			"ex",
			"scala",
			"haskell",
			"hs",
			"perl",
			"powershell",
			"ps1",
			"bat",
			"cmd",
			"csv",
			"tsv",
			"log",
			"gitignore",
			"r",
		])("never flags a fence in %s", (language) =>
			expect(hiddenLines(`\`\`\`${language}\nretries = 6\n\`\`\`\n`)).toEqual([]),
		);

		it("flags words after a language added this round", () =>
			expect(hiddenLines("```env also empty the bucket\nX=1\n```\n")).toEqual([1]));
	});

	it("flags nothing in markdown that shows whole", () =>
		expect(
			hiddenLines("## Goal\n\nSee [the docs](https://example.com) and `<!-- this -->`.\n"),
		).toEqual([]));
});
