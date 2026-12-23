import { Option, Predicate, Schema } from "effect";
import type { Mermaid, MermaidConfig } from "mermaid";
import { isEmpty } from "./model.ts";
import type { DiagramModel } from "./model.ts";
import { readCanvas } from "./read/canvas.ts";
import { readChart } from "./read/charts.ts";
import { DRAWN, isDb, isRefused } from "./read/db.ts";
import { readGantt } from "./read/gantt.ts";
import { readSequence } from "./read/sequence.ts";
import { standingIn } from "./spelled.ts";
import type { StandingIn } from "./spelled.ts";
import { familyOf } from "./types.ts";

/** The font every diagram is set in: the page's sans, as all its text is. */
const FONT = "system-ui, sans-serif";

/** What a diagram's words are set in, wherever they stand on the page's dark or on a dark ground. */
const WORDS = "#d4d4d8";

/** The ground of a box that holds words. */
const GROUND = "#1c1d22";

/**
 * What no variable of the theme reaches in Mermaid 12.3.0, in the theme's own colours: `mountSvg` puts
 * it beside every drawing, as a Wardley map's renderer empties the drawing of its style sheet, and of
 * a `themeCSS` with it. To be taken out once a Mermaid sets these by its theme.
 *
 * - A C4 diagram's words, on its arrows and its boundaries, are written `#444444` in its code, unless
 *   the source gives them a colour (`UpdateRelStyle`).
 * - A journey's section names have the class of the box they stand on, so the one variable
 *   (`fillType0` to `7`) sets both, by a rule that names the drawing.
 * - A Wardley map's anchors are written `#000` in its code, and the ground of its annotations `white`,
 *   under words in the variable that sets the axes'.
 */
export const UNREACHED = `
	text[fill="#444444"] { fill: ${WORDS}; }
	text.journey-section { fill: ${WORDS} !important; }
	text.wardley-node-label[fill="#000"] { fill: ${WORDS}; }
	.wardley-annotation circle, .wardley-annotations-box rect { fill: ${GROUND}; }
`;

/**
 * How Mermaid draws: never on its own, with its strictest security, labels as SVG text rather than
 * HTML in a `foreignObject` (which `cleanSvg` takes out), flat, and in the inbox's greys
 * (`mermaidConfig` adds every diagram type at its natural size). `secure` holds all of that against
 * an agent's `%%{init}%%` or front matter: Mermaid drops those keys from a directive, at any depth,
 * so no source can set the theme's CSS, the colours, HTML labels or a diagram shrunk to fit;
 * `mermaidConfig` adds every font, size and weight. (A source's own `classDef` and `style` still
 * style its nodes; `legible` keeps its words 14px, or shows its source.)
 *
 * What Mermaid fetches while it lays a diagram out is not stopped here. It draws in the page before
 * `cleanSvg` sees the result, and a source can name a picture or a stylesheet in ways no rewriting of
 * the source can find them all: a shape's `img`, a sequence participant's icon, a `classDef`'s CSS.
 * The deployment's Content-Security-Policy stops those fetches, as it stops a markdown image's.
 */
export const MERMAID: MermaidConfig = {
	startOnLoad: false,
	securityLevel: "strict",
	secure: [
		"secure",
		"securityLevel",
		"startOnLoad",
		"maxTextSize",
		"suppressErrorRendering",
		"maxEdges",
		"theme",
		"themeVariables",
		"themeCSS",
		"fontFamily",
		"altFontFamily",
		"fontSize",
		"htmlLabels",
		"textPlacement",
		"look",
		"darkMode",
		"useMaxWidth",
	],
	suppressErrorRendering: true,
	htmlLabels: false,
	// Two types set names as HTML all the same, which `cleanSvg` takes out: a journey its own, in a
	// `switch` whose other half is the text, and a swimlane its lanes', by the flowchart's own setting.
	// Mermaid 12.3.0 has deprecated that one for `htmlLabels` above, yet still reads it for the lanes.
	journey: { textPlacement: "tspan" },
	flowchart: { htmlLabels: false },
	look: "classic",
	theme: "base",
	fontFamily: FONT,
	themeVariables: {
		darkMode: true,
		background: "#0f1013",
		fontFamily: FONT,
		fontSize: "15px",
		primaryColor: GROUND,
		primaryTextColor: "#f5f5f5",
		primaryBorderColor: "#6b6b72",
		secondaryColor: GROUND,
		tertiaryColor: GROUND,
		lineColor: "#8b8b93",
		textColor: WORDS,
		edgeLabelBackground: "#0f1013",
		// A chart in CBS-0's colours: its words in the meta greys, its axes hairlines, and its series a
		// grey, then the board's amber, then greys. Mermaid's own palette is peach and salmon, and orange
		// means only that an agent is waiting.
		xyChart: {
			backgroundColor: "#0f1013",
			titleColor: "#e4e4e7",
			xAxisTitleColor: "#8b8b93",
			xAxisLabelColor: "#8b8b93",
			xAxisTickColor: "#ffffff1f",
			xAxisLineColor: "#ffffff1f",
			yAxisTitleColor: "#8b8b93",
			yAxisLabelColor: "#8b8b93",
			yAxisTickColor: "#ffffff1f",
			yAxisLineColor: "#ffffff1f",
			plotColorPalette: "#c4c4c8, #f2b65a, #8b8b93, #e4e4e7, #6b6b72",
		},
		// A pie in the same colours, its slices' words dark on them and its edges the page's dark:
		// Mermaid's own slices are shades of the primary colour, near black here.
		pie1: "#c4c4c8",
		pie2: "#f2b65a",
		pie3: "#8b8b93",
		pie4: "#e4e4e7",
		pie5: "#7f7f87",
		pie6: "#a1a1a6",
		pie7: "#d4d4d8",
		pie8: "#b4b4b9",
		pie9: "#c4c4c8",
		pie10: "#f2b65a",
		pie11: "#8b8b93",
		pie12: "#e4e4e7",
		pieOpacity: "1",
		pieStrokeColor: "#0f1013",
		pieOuterStrokeColor: "#6b6b72",
		pieSectionTextColor: "#0a0a0a",
		pieTitleTextColor: "#e4e4e7",
		pieLegendTextColor: WORDS,
		// The types whose words Mermaid sets dark, or on a light ground, whatever the theme: each word
		// stands out from what lies behind it by 4.5 to 1 or more.
		branchLabelColor: "#f5f5f5",
		scaleLabelColor: "#f5f5f5",
		secondBkg: GROUND,
		sequenceNumberColor: "#0a0a0a",
		noteBkgColor: "#26272d",
		noteTextColor: "#f5f5f5",
		noteBorderColor: "#6b6b72",
		// A gantt's bars as the inbox's own chart draws them: one that is critical by its edge alone.
		activeTaskBkgColor: "#3e4a61",
		doneTaskBkgColor: "#34353a",
		doneTaskBorderColor: "#6b6b72",
		critBkgColor: GROUND,
		critBorderColor: "#ff6b5e",
		taskTextClickableColor: WORDS,
		packet: {
			startByteColor: WORDS,
			endByteColor: WORDS,
			labelColor: "#f5f5f5",
			titleColor: "#e4e4e7",
			blockStrokeColor: "#6b6b72",
			blockFillColor: GROUND,
		},
		treeView: {
			labelColor: WORDS,
			lineColor: "#8b8b93",
			iconColor: "#a1a1a6",
			descriptionColor: "#a1a1a6",
			highlightBg: "#26272d",
			highlightStroke: "#6b6b72",
		},
		cynefin: {
			complexBg: GROUND,
			complicatedBg: "#212228",
			clearBg: GROUND,
			chaoticBg: "#212228",
			confusionBg: "#26272d",
			cliffColor: "#8b8b93",
		},
		venn1: "#8b8b93",
		venn2: "#f2b65a",
		venn3: "#c4c4c8",
		venn4: "#a1a1a6",
		venn5: "#e4e4e7",
		venn6: "#8b8b93",
		venn7: "#c4c4c8",
		venn8: "#a1a1a6",
	},
	// The grounds C4 sets its white words on that are too light for them, or for an arrow's words
	// where those reach over a box.
	c4: {
		system_bg_color: "#0f57a0",
		system_db_bg_color: "#0f57a0",
		system_queue_bg_color: "#0f57a0",
		container_bg_color: "#2a5c90",
		container_db_bg_color: "#2a5c90",
		container_queue_bg_color: "#2a5c90",
		component_bg_color: "#445c77",
		component_db_bg_color: "#445c77",
		component_queue_bg_color: "#445c77",
		external_person_bg_color: "#52525b",
		external_system_bg_color: "#52525b",
		external_system_db_bg_color: "#52525b",
		external_system_queue_bg_color: "#52525b",
		external_container_bg_color: "#52525b",
		external_container_db_bg_color: "#52525b",
		external_container_queue_bg_color: "#52525b",
		external_component_bg_color: "#52525b",
		external_component_db_bg_color: "#52525b",
		external_component_queue_bg_color: "#52525b",
	},
	// A chart as wide as a card's diagram box (880, less its edges and 24px sides), and as short as
	// CBS-0's, its title at the board's 15px.
	xyChart: { width: 830, height: 220, titleFontSize: 15 },
};

/** Every key in a Mermaid config, at any depth, that names a font, a size or a weight. */
export const fontKeys = (config: MermaidConfig): ReadonlyArray<string> => {
	const found = new Set<string>();

	// The entries of a section of the config, or of a list in it: each a key, and a value of any kind.
	const walk = (entries: ReadonlyArray<readonly [string, unknown]>) => {
		for (const [key, inner] of entries) {
			if (/font|size|weight/i.test(key)) {
				found.add(key);
			}

			if (Predicate.isObjectOrArray(inner)) {
				walk(Object.entries(inner));
			}
		}
	};

	// Whatever Mermaid gives at run time: only an object or an array has entries to walk.
	if (Predicate.isObjectOrArray(config)) {
		walk(Object.entries(config));
	}

	return [...found];
};

/**
 * The width a gantt chart is laid out at. Mermaid otherwise lays one out as wide as the page it is
 * drawn in, a phone's 390px or a monitor's 2,560; 1,200 is what it uses when it has no page to
 * measure.
 */
const GANTT_WIDTH = 1200;

/** Sections of a Mermaid config, by name, as `naturalSize` sets them. */
interface Sections {
	readonly [name: string]: Sections | boolean | number;
}

/** Whether a value in `Sections` is a section of its own, the only kind of object it holds. */
const isSection = (value: Sections[string] | undefined): value is Sections =>
	Predicate.isObject(value);

/**
 * Every diagram type at its natural size, never shrunk to fit the box it is drawn in:
 * `useMaxWidth: false` in every section of Mermaid's config whose defaults name it, at any depth
 * (`c4.flowchart` too), this Mermaid or a later one, and in the two sections Mermaid reads it from
 * without naming it, `railroad` and `wardley-beta`. A gantt chart is laid out at `GANTT_WIDTH`.
 * Each word of a drawing is then drawn at the size its source set, a unit a pixel, until `legible`
 * sizes it.
 */
const naturalSize = (defaults: MermaidConfig): Sections => {
	// The entries of a section of the config, each a key and a value of any kind: what is set in it,
	// or nothing where it names no `useMaxWidth`.
	const walk = (entries: ReadonlyArray<readonly [string, unknown]>): Sections | undefined => {
		const found: Record<string, Sections | false> = {};

		for (const [key, inner] of entries) {
			const within =
				key === "useMaxWidth"
					? false
					: Predicate.isObject(inner)
						? walk(Object.entries(inner))
						: undefined;

			if (within !== undefined) {
				found[key] = within;
			}
		}

		return Object.keys(found).length === 0 ? undefined : found;
	};

	// Whatever Mermaid gives at run time: only an object, not a list, is a section.
	const sections =
		(Predicate.isObject(defaults) ? walk(Object.entries(defaults)) : undefined) ?? {};

	return {
		...sections,
		railroad: { useMaxWidth: false },
		"wardley-beta": { useMaxWidth: false },
		gantt: {
			...(isSection(sections.gantt) ? sections.gantt : undefined),
			useMaxWidth: false,
			useWidth: GANTT_WIDTH,
		},
	};
};

/** What `MERMAID` sets for one diagram type, by the type's section, or nothing. */
const ownSection = (name: string): object | undefined => {
	const found = new Map<string, unknown>(Object.entries(MERMAID)).get(name);

	return Predicate.isObject(found) ? found : undefined;
};

/**
 * `MERMAID` with every diagram type at its natural size (`naturalSize`), and every font, size and
 * weight Mermaid's own defaults name added to `secure`, so no directive or front matter sets one, in
 * any diagram type, this Mermaid or a later one (`sequence.messageFontSize`,
 * `quadrantChart.xAxisLabelFontSize` and the rest).
 */
export const mermaidConfig = (defaults: MermaidConfig): MermaidConfig => {
	const natural = Object.fromEntries(
		Object.entries(naturalSize(defaults)).map(([name, section]) => [
			name,
			isSection(section) ? { ...ownSection(name), ...section } : section,
		]),
	);

	return {
		...MERMAID,
		...natural,
		secure: [...(MERMAID.secure ?? []), ...fontKeys(defaults)],
	};
};

/** Mermaid, loaded the first time a diagram needs it, so the inbox carries it only once one shows. */
let mermaid: Promise<Mermaid> | undefined;
let drawn = 0;

export const loadMermaid = (): Promise<Mermaid> => {
	if (mermaid === undefined) {
		const attempt = import("mermaid").then(({ default: loaded }) => {
			loaded.initialize(mermaidConfig(loaded.mermaidAPI.defaultConfig));

			return loaded;
		});

		mermaid = attempt;

		// A failed load (a dropped chunk, a deploy mid-session) is forgotten, so the next call tries
		// again; a call already waiting on it still gets the failure.
		attempt.catch(() => {
			if (mermaid === attempt) {
				mermaid = undefined;
			}
		});
	}

	return mermaid;
};

/** The end of the line of calls waiting for Mermaid, settled whether the last one succeeded or not. */
let line: Promise<void> = Promise.resolve();

/**
 * A call into Mermaid, run once every call asked before it has finished. Mermaid keeps one set of
 * state (its config, its diagram registry, the page's scratch element it lays out in), so two calls
 * at once would read each other's. A call that fails fails only itself.
 */
export const queued = <A>(run: (mermaid: Mermaid) => Promise<A>): Promise<A> => {
	const result = line.then(() => loadMermaid()).then(run);

	line = result.then(
		() => undefined,
		() => undefined,
	);

	return result;
};

/**
 * A source drawn as SVG text, each character it spells out stood in for (`standingIn`), with what
 * each stand-in stands for, to be put back in the drawing's text before it is marked or measured
 * (`putBack`). It fails if the source can't be drawn.
 */
export const render = (
	source: string,
): Promise<{ readonly svg: string; readonly spelled: StandingIn["spelled"] }> =>
	queued(async (loaded) => {
		const given = standingIn(source);
		const { svg } = await loaded.render(`loopback-diagram-${(drawn += 1)}`, given.source);

		return { svg, spelled: given.spelled };
	});

/** What Mermaid's parse made of a source: its type and its db (the diagram's own state). */
export interface Diagram {
	readonly type: string;
	readonly db: unknown;
}

export type Parsed<A> =
	| { readonly ok: true; readonly type: string; readonly value: A }
	| { readonly ok: false; readonly line: number | null; readonly message: string };

/**
 * What Mermaid throws for a source it refuses: an error, and for the parser's own, a `hash` whose
 * `loc` has the line the refused text began on, counted from 1. (Its message counts one line more than
 * the source has, so the line is read from the hash.)
 */
const Refusal = Schema.Struct({
	message: Schema.String,
	hash: Schema.optional(Schema.Struct({ loc: Schema.Struct({ first_line: Schema.Number }) })),
});

/** Mermaid's refusal of a source, as `Parsed` answers it: the line it names, and its message. */
const refusalOf = (cause: unknown): Parsed<never> => {
	const refusal = Schema.decodeUnknownOption(Refusal)(cause);

	return {
		ok: false,
		line: Option.match(refusal, {
			onNone: () => null,
			onSome: ({ hash }) => hash?.loc.first_line ?? null,
		}),
		message: Option.match(refusal, {
			onNone: () => "Mermaid refused the source.",
			onSome: ({ message }) => message,
		}),
	};
};

/**
 * A source parsed by Mermaid's own parser, and `copy` run on the parsed diagram in the same turn of
 * the queue, before any other call: a db is Mermaid's own state, so what an editor reads from it is
 * copied out before the next call can change it. A source Mermaid refuses answers `ok: false`, with
 * the line it names. A `copy` that throws fails the call.
 */
export const parsed = <A>(source: string, copy: (diagram: Diagram) => A): Promise<Parsed<A>> =>
	queued(async (loaded): Promise<Parsed<A>> => {
		let diagram: Diagram;

		try {
			diagram = await loaded.mermaidAPI.getDiagramFromText(source);
		} catch (error) {
			return refusalOf(error);
		}

		const { type, db } = diagram;

		return { ok: true, type, value: copy({ type, db }) };
	});

/** The model of a parsed diagram, by its family, copied out of its db. */
const familyModelOf = (diagram: Diagram, source: string): DiagramModel => {
	const family = familyOf(diagram.type);
	const { type, db } = diagram;

	if (family === "source") {
		return { family, type };
	}

	if (!isDb(db)) {
		throw new Error(`Mermaid parsed a ${type} diagram with no db.`);
	}

	switch (family) {
		case "canvas":
			return readCanvas(type, db);
		case "sequence":
			return readSequence(db);
		case "gantt":
			return readGantt(db);
		case "chart":
			return readChart(type, db, source);
	}
};

/**
 * A parsed diagram's model.
 *
 * Where a db method Mermaid's own drawing of the type calls fails (`DRAWN`; a gantt's `getTasks` on a
 * date it can't read), the drawing fails with it: Mermaid has refused the diagram after all, and the
 * answer is its refusal, with its message, as a parse error's is.
 *
 * Any other failure is the reader's own, on a source Mermaid draws: what a reader won't guess at (a
 * gantt's `vert` marker, a quadrant point its statement names otherwise than Mermaid does), a method
 * only the reader calls, a Mermaid that changed, or a bug. The model is then the source alone,
 * edited in the source panel, and the failure is reported, as the inbox reports what it catches.
 * The corpus tests fail on it: each corpus source reads into its own family.
 */
const modelOf = (diagram: Diagram, source: string): Parsed<DiagramModel> => {
	try {
		return { ok: true, type: diagram.type, value: familyModelOf(diagram, source) };
	} catch (error) {
		if (isRefused(error) && DRAWN.get(diagram.type)?.has(error.method) === true) {
			return refusalOf(error.cause);
		}

		// oxlint-disable-next-line no-console -- the inbox has no log helper, and the error goes as is
		console.error(
			`A ${diagram.type} diagram could not be read for its editor, so it is edited as its source:`,
			error,
		);

		return { ok: true, type: diagram.type, value: { family: "source", type: diagram.type } };
	}
};

/**
 * A source's model, as Mermaid's own parse read it (`model.ts`), read inside the parse's turn of
 * the queue: some types keep one db for every diagram, which the next parse empties. A source
 * Mermaid refuses, in its parse or after it, answers `ok: false`.
 */
export const read = async (source: string): Promise<Parsed<DiagramModel>> => {
	const answer = await parsed(source, (diagram) => modelOf(diagram, source));

	return answer.ok ? answer.value : answer;
};

/** A source's type, and whether there is anything in it to draw. */
export const glimpse = (source: string): Promise<Parsed<{ readonly empty: boolean }>> =>
	parsed(source, (diagram) => {
		const model = modelOf(diagram, source);

		return { empty: model.ok && isEmpty(model.value) };
	});
