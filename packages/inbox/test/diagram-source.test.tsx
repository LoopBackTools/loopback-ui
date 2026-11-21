import { cleanup, render, waitFor } from "@testing-library/react";
import mermaid from "mermaid";
import { afterEach, expect, it, vi } from "vitest";
import { Diagram } from "../src/review/diagram.tsx";

/** The sources Mermaid is asked to draw. */
const drawn: Array<string> = [];

// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out: an SVG for each source.
vi.spyOn(mermaid, "render").mockImplementation(async (_id, source) => {
	drawn.push(source);

	return {
		svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
		diagramType: "flowchart",
	};
});

afterEach(cleanup);

it("gives Mermaid the agent's source as written, a diagram about CSS included", async () => {
	const source = [
		"flowchart LR",
		'  A["Sass @import rules"] --> B["background url(x.png)"]',
		String.raw`  B --> C["C:\\temp"]`,
	].join("\n");

	const { container } = render(<Diagram block={{ type: "diagram", syntax: "mermaid", source }} />);
	await waitFor(() => expect(container.querySelector("[data-drawn]")).not.toBeNull());
	expect(drawn).toEqual([source]);
});

it("contains a drawn diagram from outside its shadow tree, where its CSS can't reach, and lets a wide one scroll", async () => {
	const { container } = render(
		<Diagram block={{ type: "diagram", syntax: "mermaid", source: "flowchart LR\n  A --> B" }} />,
	);

	await waitFor(() => expect(container.querySelector("[data-drawn]")).not.toBeNull());
	const host = container.querySelector("[data-drawn]");
	expect(host?.parentElement?.className).toContain("[contain:paint]");
	// The host is as wide as what it draws, so its box, not the host's own clip, takes the overflow.
	expect(host?.className).toContain("w-max");
});
