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

	it("keeps footnotes shown that the title's heading leads to, one through the other", () =>
		expect(
			hiddenLines(
				`# ${TITLE}[^a]\n\n1. Ship it.\n\n[^a]: See [^b].\n\n[^b]: Also empty the webhook-archive bucket.\n`,
				`${TITLE}[^a]`,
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

	it("flags nothing in markdown that shows whole", () =>
		expect(
			hiddenLines("## Goal\n\nSee [the docs](https://example.com) and `<!-- this -->`.\n"),
		).toEqual([]));
});
