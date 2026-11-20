import type { RenderOptions } from "@viz-js/viz";

/** The font every diagram is set in: the page's sans, as all its text is. */
export const FONT = "system-ui, sans-serif";

/**
 * Dot's defaults, as Mermaid's: a source's own attributes still win. Graphviz sizes in points, which
 * the page draws at 4/3 of a pixel: 11.25 is 15px, and 10.5 is 14px.
 */
const DOT: RenderOptions = {
	format: "svg",
	engine: "dot",
	graphAttributes: { bgcolor: "transparent", fontname: FONT, fontcolor: "#d4d4d8" },
	nodeAttributes: {
		fontname: FONT,
		fontsize: 11.25,
		fontcolor: "#f5f5f5",
		color: "#6b6b72",
		style: "filled",
		fillcolor: "#1c1d22",
	},
	edgeAttributes: { fontname: FONT, fontsize: 10.5, fontcolor: "#a1a1a6", color: "#8b8b93" },
};

/** What the worker that lays a dot source out is asked. */
export interface DotAsked {
	readonly source: string;
}

/**
 * What it answers: that it has started laying the source out, Graphviz loaded, which starts the
 * page's deadline for the layout; then the SVG drawn, or that Graphviz refused the source. Or, before
 * any of that, that Graphviz didn't load, which says nothing of the source, so the page tries again
 * another time.
 */
export type DotAnswer =
	| { readonly type: "started" }
	| { readonly type: "drawn"; readonly svg: string }
	| { readonly type: "refused" }
	| { readonly type: "unloaded" };

/** Graphviz, loaded the first time a source is laid out where this runs. */
let graphviz: Promise<Awaited<ReturnType<typeof import("@viz-js/viz").instance>>> | undefined;

/**
 * Lays a dot source out as SVG, in the inbox's greys and sans font, answering as it goes. It runs in
 * the worker `dot-worker.ts` starts, off the page's thread: Graphviz has no cap on how long a dense
 * graph takes, and a page laying one out would freeze until it was done.
 */
export const answerDot = async (
	{ source }: DotAsked,
	answer: (message: DotAnswer) => void,
): Promise<void> => {
	graphviz ??= import("@viz-js/viz").then(({ instance }) => instance());
	let loaded: Awaited<typeof graphviz>;
	try {
		loaded = await graphviz;
	} catch {
		// Graphviz couldn't be loaded here (its chunk failed, or the page's policy forbids compiling
		// its WebAssembly): the source isn't laid out, and the page stops this worker.
		answer({ type: "unloaded" });
		return;
	}
	answer({ type: "started" });
	try {
		answer({ type: "drawn", svg: loaded.renderString(source, DOT) });
	} catch {
		answer({ type: "refused" });
	}
};
