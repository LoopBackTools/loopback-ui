import { describe, expect, it } from "vitest";
import { decoded, decodedSource } from "../src/diagram/read/db.ts";
import { putBack, standingIn } from "../src/diagram/spelled.ts";

/**
 * What a source spells out is given to Mermaid as one private-use character each, and put back in
 * the drawing (`diagram-spelled.test.ts` draws it in Chrome). Here, what is stood in for and what
 * isn't, and that the editor reads a spelling as the drawing puts it back.
 */

const drawnAs = (source: string): string => {
	const { source: given, spelled } = standingIn(source);

	return putBack(given, spelled);
};

describe("a source's spelled characters, while Mermaid draws it", () => {
	it("stands one character in for each spelling, however often it is spelled", () => {
		const { source, spelled } = standingIn('A["#quot;a#quot; #34;b#34;"]');

		expect(source).toBe('A["a b"]');
		expect([...spelled]).toEqual([
			["", '"'],
			["", '"'],
		]);
	});

	it("puts back what was spelled once, so a spelled spelling reads as written", () =>
		expect(drawnAs('A["#amp;#35;34;"]')).toBe('A["&#34;"]'));

	it("stands in none the source holds itself, and leaves those as they are", () => {
		const { source, spelled } = standingIn("A[ #quot;]");

		expect(source).toBe("A[ ]");
		expect(putBack(source, spelled)).toBe('A[ "]');
	});

	it("leaves a spelling that names nothing for Mermaid to read", () =>
		expect(standingIn("A[#nosuchname; #x22;]").source).toBe("A[#nosuchname; #x22;]"));

	it("leaves the front matter and a line that gives something its style as written", () => {
		const source = [
			"---",
			"title: A #quot;quoted#quot; title",
			"---",
			"flowchart LR",
			"  style A fill:#lt;",
			"  classDef hot fill:#amp;",
			'  A["#quot;"]',
		].join("\n");

		expect(standingIn(source).source).toBe(source.replace('A["#quot;"]', 'A[""]'));
	});

	it("leaves front matter indented as its closing fence is", () => {
		const source = '  ---\n  title: A #quot;quoted#quot; title\n  ---\nflowchart LR\n  A["#quot;"]';

		expect(standingIn(source).source).toBe(source.replace('A["#quot;"]', 'A["\uE000"]'));
	});

	it("reads no front matter where the closing fence isn't indented as the opening one", () =>
		expect(standingIn("  ---\ntitle: #quot;\n---\nflowchart LR").source).toBe(
			"  ---\ntitle: \uE000\n---\nflowchart LR",
		));

	it("leaves a directive and a comment as written, as Mermaid takes both out", () => {
		const source = [
			'%%{init: {"title": "#quot;one#quot;"}}%%',
			"flowchart LR",
			'  %%{ init: { "flowchart": {',
			'    "curve": "#quot;" } } }%%',
			"  %% a comment with #quot; in it",
			'  A["#quot;"]',
		].join("\n");

		expect(standingIn(source).source).toBe(source.replace('A["#quot;"]', 'A["\uE000"]'));
	});

	it("reads a directive Mermaid never closes to the source's end", () =>
		expect(standingIn('flowchart LR\n  A["#quot;"]\n%%{init: {"a": "#quot;"').source).toBe(
			'flowchart LR\n  A["\uE000"]\n%%{init: {"a": "#quot;"',
		));

	it("reads a line of `%%` and nothing else as no comment, as Mermaid does", () =>
		expect(standingIn("flowchart LR\n%%\n#quot;").source).toBe("flowchart LR\n%%\n\uE000"));

	it("reads a number as HTML does, a control character and Windows-1252's euro among them", () =>
		expect(drawnAs("#27;#128;#0;")).toBe("\u001B€�"));
});

describe("the editor's reading of a spelled character", () => {
	it("is the drawing's, from the source and from Mermaid's placeholders alike", () => {
		expect(decodedSource("#27;#128;#quot;#nosuchname;")).toBe('\u001B€"&nosuchname;');
		expect(decoded("ﬂ°°27¶ßﬂ°°128¶ßﬂ°quot¶ßﬂ°nosuchname¶ß")).toBe('\u001B€"&nosuchname;');
	});
});
