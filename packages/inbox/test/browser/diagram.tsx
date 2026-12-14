import type { DiagramBlock } from "@loopbacktools/client";
import { createRoot } from "react-dom/client";
import { Diagram } from "../../src/review/diagram.tsx";

/** What a drawn diagram reads as: each piece of text in it, and its title and description. */
interface Read {
	readonly texts: ReadonlyArray<string>;
	readonly title: string | null;
	readonly desc: string | null;
}

declare global {
	interface Window {
		/** A source drawn by `Diagram`, as an ask shows it, and read once it is drawn. */
		drawn: (source: string) => Promise<Read>;
	}
}

/**
 * A piece of text in a drawing as it reads: Mermaid draws a label's words in a `tspan` each, set side
 * by side, so its words are read apart.
 */
const words = (element: Element | null | undefined): string | null => {
	if (element === null || element === undefined) {
		return null;
	}

	const parts = Array.from(element.querySelectorAll("tspan"))
		.filter((part) => part.querySelector("tspan") === null)
		.map((part) => part.textContent);

	return (parts.length === 0 ? element.textContent : parts.join(" "))
		.replaceAll(/\s+/g, " ")
		.trim();
};

window.drawn = async (source) => {
	const box = document.createElement("div");
	document.body.append(box);
	const block: DiagramBlock = { type: "diagram", syntax: "mermaid", source };
	createRoot(box).render(<Diagram block={block} />);

	for (let tries = 0; tries < 400; tries += 1) {
		const svg = box.querySelector("[data-drawn]")?.shadowRoot?.querySelector("svg");

		if (svg !== null && svg !== undefined) {
			return {
				texts: Array.from(svg.querySelectorAll("text"), (text) => words(text) ?? ""),
				title: words(svg.querySelector("title")),
				desc: words(svg.querySelector("desc")),
			};
		}

		await new Promise<void>((done) => {
			setTimeout(done, 25);
		});
	}

	throw new Error(`Not drawn: ${source}`);
};
