/**
 * Mermaid 12.3.0's flowchart shapes (its `shapesDefs`, read from the release the inbox pins): each by its
 * short name, the name and purpose Mermaid gives it, and every other name a source or Mermaid's
 * reader calls it by. A box's `shape` is whichever of those the source wrote, or the reader's own
 * word for a bracket form (`squareRect`, `diamond`, `lean_right`), so the canvas finds a box's
 * outline through `outlineOf`. The ones `offered` are those the Add tool and the box editor offer: the
 * fourteen with brackets of their own, then the common named ones.
 */

export interface Outline {
	/** Mermaid's short name, as `@{ shape: … }` writes it. */
	readonly id: string;
	/** Mermaid's name for its outline. */
	readonly name: string;
	/** What Mermaid says it stands for in a flowchart, the title the person is offered it by. */
	readonly purpose: string;
	/** Every name it goes by: its short name, its aliases, and the reader's own words for it. */
	readonly names: ReadonlyArray<string>;
	/** Whether the Add tool and the box editor offer it. */
	readonly offered: boolean;
}

const outline = (
	id: string,
	name: string,
	purpose: string,
	others: ReadonlyArray<string>,
	offered: boolean,
): Outline => ({ id, name, purpose, names: [id, ...others], offered });

export const OUTLINES: ReadonlyArray<Outline> = [
	outline("rect", "Rectangle", "Process", ["proc", "process", "rectangle", "squareRect"], true),
	outline("rounded", "Rounded Rectangle", "Event", ["event", "roundedRect"], true),
	outline("stadium", "Stadium", "Terminal Point", ["terminal", "pill"], true),
	outline(
		"fr-rect",
		"Framed Rectangle",
		"Subprocess",
		["subprocess", "subproc", "framed-rectangle", "subroutine"],
		true,
	),
	outline("cyl", "Cylinder", "Database", ["db", "database", "cylinder"], true),
	outline("circle", "Circle", "Start", ["circ"], true),
	outline("odd", "Odd", "Odd", ["rect_left_inv_arrow"], true),
	outline("diam", "Diamond", "Decision", ["decision", "diamond", "question"], true),
	outline("hex", "Hexagon", "Prepare Conditional", ["hexagon", "prepare"], true),
	outline(
		"lean-r",
		"Lean Right",
		"Data Input/Output",
		["lean-right", "in-out", "lean_right"],
		true,
	),
	outline("lean-l", "Lean Left", "Data Input/Output", ["lean-left", "out-in", "lean_left"], true),
	outline(
		"trap-b",
		"Trapezoid Base Bottom",
		"Priority Action",
		["priority", "trapezoid-bottom", "trapezoid"],
		true,
	),
	outline(
		"trap-t",
		"Trapezoid Base Top",
		"Manual Operation",
		["manual", "trapezoid-top", "inv-trapezoid", "inv_trapezoid"],
		true,
	),
	outline("dbl-circ", "Double Circle", "Stop", ["double-circle", "doublecircle"], true),
	outline("doc", "Document", "Document", ["document"], true),
	outline(
		"docs",
		"Stacked Document",
		"Multi-Document",
		["documents", "st-doc", "stacked-document"],
		true,
	),
	outline("notch-rect", "Notched Rectangle", "Card", ["card", "notched-rectangle"], true),
	outline("delay", "Half-Rounded Rectangle", "Delay", ["half-rounded-rectangle"], true),
	outline(
		"h-cyl",
		"Horizontal Cylinder",
		"Direct Access Storage",
		["das", "horizontal-cylinder"],
		true,
	),
	outline("lin-cyl", "Lined Cylinder", "Disk Storage", ["disk", "lined-cylinder"], true),
	outline("curv-trap", "Curved Trapezoid", "Display", ["curved-trapezoid", "display"], true),
	outline(
		"div-rect",
		"Divided Rectangle",
		"Divided Process",
		["div-proc", "divided-rectangle", "divided-process"],
		true,
	),
	outline("tri", "Triangle", "Extract", ["extract", "triangle"], true),
	outline(
		"tag-rect",
		"Tagged Rectangle",
		"Tagged Process",
		["tagged-rectangle", "tag-proc", "tagged-process"],
		true,
	),
	outline(
		"st-rect",
		"Stacked Rectangle",
		"Multi-Process",
		["procs", "processes", "stacked-rectangle"],
		true,
	),
	outline("sm-circ", "Small Circle", "Start", ["start", "small-circle", "stateStart"], true),
	outline("fr-circ", "Framed Circle", "Stop", ["stop", "framed-circle", "stateEnd"], true),
	outline("text", "Text Block", "Text Block", [], true),
	outline("brace", "Curly Brace", "Comment", ["comment", "brace-l"], true),
	outline("bolt", "Lightning Bolt", "Com Link", ["com-link", "lightning-bolt"], true),
	outline("hourglass", "Hourglass", "Collate", ["collate"], true),
	outline("flag", "Flag", "Paper Tape", ["paper-tape"], true),
	outline("cloud", "Cloud", "Cloud", [], true),
	outline("datastore", "Data Store", "Data Store", ["data-store"], false),
	outline("folder", "Folder", "Folder", ["directory"], false),
	outline("bucket", "Bucket", "Bucket", [], false),
	outline("console", "Console (terminal window)", "Console", [], false),
	outline("browser", "Browser", "Browser", [], false),
	outline("person", "Person", "Person", [], false),
	outline("bang", "Bang", "Bang", [], false),
	outline(
		"lin-rect",
		"Lined Rectangle",
		"Lined/Shaded Process",
		["lined-rectangle", "lined-process", "lin-proc", "shaded-process"],
		false,
	),
	outline("fork", "Filled Rectangle", "Fork/Join", ["join", "forkJoin"], false),
	outline("brace-r", "Curly Brace", "Comment Right", [], false),
	outline("braces", "Curly Braces", "Comment with braces on both sides", [], false),
	outline(
		"win-pane",
		"Window Pane",
		"Internal Storage",
		["internal-storage", "window-pane"],
		false,
	),
	outline("f-circ", "Filled Circle", "Junction", ["junction", "filled-circle"], false),
	outline(
		"notch-pent",
		"Trapezoidal Pentagon",
		"Loop Limit",
		["loop-limit", "notched-pentagon"],
		false,
	),
	outline(
		"flip-tri",
		"Flipped Triangle",
		"Manual File",
		["manual-file", "flipped-triangle"],
		false,
	),
	outline(
		"sl-rect",
		"Sloped Rectangle",
		"Manual Input",
		["manual-input", "sloped-rectangle"],
		false,
	),
	outline(
		"bow-rect",
		"Bow Tie Rectangle",
		"Stored Data",
		["stored-data", "bow-tie-rectangle"],
		false,
	),
	outline("cross-circ", "Crossed Circle", "Summary", ["summary", "crossed-circle"], false),
	outline("tag-doc", "Tagged Document", "Tagged Document", ["tagged-document"], false),
	outline("lin-doc", "Lined Document", "Lined Document", ["lined-document"], false),
];

const BY_NAME: ReadonlyMap<string, Outline> = new Map(
	OUTLINES.flatMap((each) => each.names.map((name) => [name, each] as const)),
);

/** A box's shape by any name it goes by, or undefined for one that is no flowchart shape (a class box, a c4 element). */
export const outlineOf = (name: string): Outline | undefined => BY_NAME.get(name);

/** The shapes offered, in the order offered. */
export const OFFERED: ReadonlyArray<Outline> = OUTLINES.filter((each) => each.offered);

/**
 * The words the flowchart's writer prints a bracketed outline by (`write/flow.ts`), each the
 * reader's own name for one of the fourteen with brackets of their own; any other is written
 * `@{ shape: <id> }` by its short name.
 */
const BRACKETED: ReadonlyMap<string, string> = new Map([
	["rect", "squareRect"],
	["rounded", "roundedRect"],
	["stadium", "stadium"],
	["fr-rect", "subroutine"],
	["cyl", "cylinder"],
	["circle", "circle"],
	["odd", "odd"],
	["diam", "diamond"],
	["hex", "hexagon"],
	["lean-r", "lean_right"],
	["lean-l", "lean_left"],
	["trap-b", "trapezoid"],
	["trap-t", "inv_trapezoid"],
	["dbl-circ", "doublecircle"],
]);

/** The name a new box of `outline` gives its writer: its bracket form's, or its short name. */
export const writtenOutline = (outline: Outline): string => BRACKETED.get(outline.id) ?? outline.id;

/** A point in a box, in pixels from its top left. */
interface Point {
	readonly x: number;
	readonly y: number;
}

/** Where a box's label sits inside its outline, in pixels from the box's top left. */
export interface Inset {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

/** How an outline is drawn at a size: its silhouette, the strokes inside it, and where its label goes. */
interface Drawing {
	/** The silhouette's corners, in order: it closes back to the first. */
	readonly edge: ReadonlyArray<Point>;
	/** Strokes drawn over the fill and not closed: a cylinder's lip, a subroutine's bars, a brace. */
	readonly lines: ReadonlyArray<ReadonlyArray<Point>>;
	/** What is filled in the edge's colour: a state's start dot, the dot in its end. */
	readonly solid: ReadonlyArray<ReadonlyArray<Point>>;
	readonly inset: Inset;
}

/** How an outline's box looks, beyond its silhouette. */
export interface Look {
	/** Drawn with no fill and no edge until it is selected or marked: a text block, a comment's brace. */
	readonly bare: boolean;
	/** Whether Mermaid draws its label: a state's dots, an hourglass and a bolt draw none. */
	readonly labelled: boolean;
	/** Whether its width and height are kept equal, as Mermaid keeps a circle's and a triangle's. */
	readonly square: boolean;
	/** The size Mermaid draws it at, where it draws it at one whatever its label (a dot, a bolt). */
	readonly fixed: { readonly width: number; readonly height: number } | undefined;
	/** Whether its label is centred, as Mermaid centres a label; the board's rectangles keep theirs at the left. */
	readonly centred: boolean;
}

/** The board's own label padding (spec §7.9): 14 at the left, 12 at the right, top and bottom. */
const PAD = { left: 14, right: 12, y: 12 } as const;

const NO_POINTS: ReadonlyArray<ReadonlyArray<Point>> = [];

/** A rectangle's corners. */
const rectangle = (x: number, y: number, width: number, height: number): Array<Point> => [
	{ x, y },
	{ x: x + width, y },
	{ x: x + width, y: y + height },
	{ x, y: y + height },
];

/**
 * Points along an ellipse round (`cx`, `cy`) from angle `from` to `to`, in degrees, 0 at the right
 * and 90 at the bottom, as Mermaid draws a curve: a run of points, `steps` apart, both ends among them.
 */
const arc = (
	cx: number,
	cy: number,
	rx: number,
	ry: number,
	from: number,
	to: number,
	steps = 24,
): Array<Point> =>
	Array.from({ length: steps + 1 }, (_, index) => {
		const angle = ((from + ((to - from) * index) / steps) * Math.PI) / 180;

		return { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) };
	});

/** A whole ellipse, its first point not repeated at its end. */
const ellipse = (cx: number, cy: number, rx: number, ry: number): Array<Point> =>
	arc(cx, cy, rx, ry, 0, 360, 48).slice(0, -1);

/** A rectangle with corners rounded to `r`. */
const rounded = (x: number, y: number, width: number, height: number, r: number): Array<Point> => [
	...arc(x + width - r, y + r, r, r, -90, 0, 6),
	...arc(x + width - r, y + height - r, r, r, 0, 90, 6),
	...arc(x + r, y + height - r, r, r, 90, 180, 6),
	...arc(x + r, y + r, r, r, 180, 270, 6),
];

/**
 * Mermaid's wave (`generateFullSineWavePoints`): from `x0` to `x1` round the line at `base`,
 * `amplitude` either side, `cycles` whole waves along it, 50 steps.
 */
const wave = (x0: number, x1: number, base: number, amplitude: number, cycles: number) =>
	Array.from({ length: 51 }, (_, index) => {
		const t = index / 50;

		return { x: x0 + (x1 - x0) * t, y: base + amplitude * Math.sin(2 * Math.PI * cycles * t) };
	});

/** A rectangle from its left, top, right and bottom, never less than nothing across or down. */
const between = (left: number, top: number, right: number, bottom: number): Inset => ({
	x: left,
	y: top,
	width: Math.max(0, right - left),
	height: Math.max(0, bottom - top),
});

/** The board's label room in a box: its padding in from each side. */
const board = (width: number, height: number): Inset =>
	between(PAD.left, PAD.y, width - PAD.right, height - PAD.y);

/** How far a round end of radius `r` comes in at `PAD.y` from the top: the room a label leaves it. */
const capAt = (r: number): number =>
	r <= PAD.y ? r : r - Math.sqrt(Math.max(0, r * r - (r - PAD.y) * (r - PAD.y)));

/** The square inside a circle of radius `r` round (`cx`, `cy`), 4 in from it. */
const inCircle = (cx: number, cy: number, r: number): Inset => {
	const half = Math.max(0, (r * Math.SQRT2) / 2 - 4);

	return between(cx - half, cy - half, cx + half, cy + half);
};

const plain = (edge: ReadonlyArray<Point>, inset: Inset): Drawing => ({
	edge,
	lines: NO_POINTS,
	solid: NO_POINTS,
	inset,
});

/** A label at the box's middle that takes no room: where Mermaid draws none. */
const unlabelled = (width: number, height: number): Inset =>
	between(width / 2, height / 2, width / 2, height / 2);

/**
 * Each offered outline as Mermaid 12.3.0 draws it (its `shapesDefs`, the classic look), fitted to a
 * box `w` by `h`: Mermaid sizes a shape round its label, the canvas a label inside its box, so each
 * proportion Mermaid takes from the label's height is taken here from the box's, and capped where a
 * long box would make it swallow the label (a slant, a cylinder's cap).
 */
const DRAWERS: ReadonlyMap<string, (w: number, h: number) => Drawing> = new Map([
	["rect", (w, h) => plain(rectangle(0, 0, w, h), board(w, h))],
	["rounded", (w, h) => plain(rounded(0, 0, w, h, Math.min(12, w / 2, h / 2)), board(w, h))],
	[
		"stadium",
		(w, h) => {
			const r = Math.min(h / 2, w / 2);
			const cap = capAt(r) + 8;

			return plain(
				[...arc(w - r, h / 2, r, r, -90, 90), ...arc(r, h / 2, r, r, 90, 270)],
				between(cap, PAD.y, w - cap, h - PAD.y),
			);
		},
	],
	[
		"fr-rect",
		(w, h) => ({
			edge: rectangle(0, 0, w, h),
			lines: [
				[
					{ x: 8, y: 0 },
					{ x: 8, y: h },
				],
				[
					{ x: w - 8, y: 0 },
					{ x: w - 8, y: h },
				],
			],
			solid: NO_POINTS,
			inset: between(8 + PAD.right, PAD.y, w - 8 - PAD.right, h - PAD.y),
		}),
	],
	["cyl", (w, h) => cylinder(w, h, 0)],
	[
		"circle",
		(w, h) => {
			const r = Math.min(w, h) / 2;

			return plain(ellipse(w / 2, h / 2, r, r), inCircle(w / 2, h / 2, r));
		},
	],
	[
		"odd",
		(w, h) => {
			const notch = Math.min(h / 4, w / 4);

			return plain(
				[...rectangle(0, 0, w, h), { x: notch, y: h / 2 }],
				between(notch + 10, PAD.y, w - PAD.right, h - PAD.y),
			);
		},
	],
	[
		"diam",
		(w, h) =>
			plain(
				[
					{ x: w / 2, y: 0 },
					{ x: w, y: h / 2 },
					{ x: w / 2, y: h },
					{ x: 0, y: h / 2 },
				],
				between(w / 4 + 2, h / 4 + 2, (w * 3) / 4 - 2, (h * 3) / 4 - 2),
			),
	],
	[
		"hex",
		(w, h) => {
			const m = Math.min(h / 4, w / 4);

			return plain(
				[
					{ x: m, y: 0 },
					{ x: w - m, y: 0 },
					{ x: w, y: h / 2 },
					{ x: w - m, y: h },
					{ x: m, y: h },
					{ x: 0, y: h / 2 },
				],
				between(m + 4, PAD.y, w - m - 4, h - PAD.y),
			);
		},
	],
	["lean-r", (w, h) => slanted(w, h, [1, 0, -1, 0])],
	["lean-l", (w, h) => slanted(w, h, [0, -1, 0, 1])],
	["trap-b", (w, h) => slanted(w, h, [1, -1, 0, 0])],
	["trap-t", (w, h) => slanted(w, h, [0, 0, -1, 1])],
	[
		"dbl-circ",
		(w, h) => {
			const r = Math.min(w, h) / 2;
			const inner = Math.max(0, r - 5);
			const ring = ellipse(w / 2, h / 2, inner, inner);

			return {
				edge: ellipse(w / 2, h / 2, r, r),
				lines: [[...ring, ...ring.slice(0, 1)]],
				solid: NO_POINTS,
				inset: inCircle(w / 2, h / 2, inner),
			};
		},
	],
	[
		"doc",
		(w, h) => {
			const amplitude = h / 8;

			return plain(
				[{ x: 0, y: 0 }, { x: w, y: 0 }, ...wave(0, w, h - amplitude, amplitude, 0.8).toReversed()],
				between(PAD.y, PAD.y, w - PAD.y, h - 2 * amplitude - 4),
			);
		},
	],
	[
		"docs",
		(w, h) => {
			const o = Math.min(10, w / 10, h / 10);
			const amplitude = (h - 2 * o) / 8;
			const bottom = wave(0, w - 2 * o, h - amplitude, amplitude, 0.8);
			const end = bottom.at(-1)?.y ?? h;

			return {
				edge: [
					{ x: 0, y: 2 * o },
					...bottom,
					{ x: w - 2 * o, y: end - o },
					{ x: w - o, y: end - o },
					{ x: w - o, y: end - 2 * o },
					{ x: w, y: end - 2 * o },
					{ x: w, y: 0 },
					{ x: 2 * o, y: 0 },
					{ x: 2 * o, y: o },
					{ x: o, y: o },
					{ x: o, y: 2 * o },
				],
				lines: [
					[
						{ x: o, y: 2 * o },
						{ x: w - 2 * o, y: 2 * o },
						{ x: w - 2 * o, y: end - o },
					],
					[
						{ x: 2 * o, y: o },
						{ x: w - o, y: o },
						{ x: w - o, y: end - 2 * o },
					],
				],
				solid: NO_POINTS,
				inset: between(PAD.y, 2 * o + 10, w - 2 * o - PAD.y, h - 2 * amplitude - 4),
			};
		},
	],
	[
		"notch-rect",
		(w, h) => {
			const notch = Math.min(12, w / 4, h / 4);

			return plain(
				[
					{ x: notch, y: 0 },
					{ x: w, y: 0 },
					{ x: w, y: h },
					{ x: 0, y: h },
					{ x: 0, y: notch },
				],
				board(w, h),
			);
		},
	],
	[
		"delay",
		(w, h) => {
			const r = Math.min(h / 2, w / 2);

			return plain(
				[{ x: 0, y: 0 }, ...arc(w - r, h / 2, r, r, -90, 90), { x: 0, y: h }],
				between(PAD.left, PAD.y, w - capAt(r) - 8, h - PAD.y),
			);
		},
	],
	[
		"h-cyl",
		(w, h) => {
			const ry = h / 2;
			const rx = Math.min(ry / (2.5 + h / 50), w / 6);

			return {
				edge: [...arc(rx, h / 2, rx, ry, 270, 90), ...arc(w - rx, h / 2, rx, ry, 90, -90)],
				lines: [arc(w - rx, h / 2, rx, ry, 270, 90)],
				solid: NO_POINTS,
				inset: between(rx + 8, PAD.y, w - 2 * rx - 8, h - PAD.y),
			};
		},
	],
	["lin-cyl", (w, h) => cylinder(w, h, h * 0.1)],
	[
		"curv-trap",
		(w, h) => {
			const r = Math.min(h / 2, w / 2);
			const slant = Math.min(h / 4, w / 4);

			return plain(
				[
					{ x: slant, y: 0 },
					{ x: 0, y: h / 2 },
					{ x: slant, y: h },
					...arc(w - r, h / 2, r, r, 90, -90),
				],
				between(slant + 6, PAD.y, w - capAt(r) - 8, h - PAD.y),
			);
		},
	],
	[
		"div-rect",
		(w, h) => {
			const divider = h / 6;

			return {
				edge: rectangle(0, 0, w, h),
				lines: [
					[
						{ x: 0, y: divider },
						{ x: w, y: divider },
					],
				],
				solid: NO_POINTS,
				inset: between(PAD.left, divider + 8, w - PAD.right, h - PAD.y),
			};
		},
	],
	[
		"tri",
		(w, h) =>
			plain(
				[
					{ x: w / 2, y: 0 },
					{ x: w, y: h },
					{ x: 0, y: h },
				],
				between(w / 4 + 6, h / 2 + 4, (w * 3) / 4 - 6, h - 8),
			),
	],
	[
		"tag-rect",
		(w, h) => {
			const tag = Math.min(0.2 * h, w / 5);

			return {
				edge: rectangle(0, 0, w, h),
				lines: [
					[
						{ x: w - tag, y: h },
						{ x: w, y: h - tag },
					],
				],
				solid: NO_POINTS,
				inset: board(w, h),
			};
		},
	],
	[
		"st-rect",
		(w, h) => {
			const o = Math.min(5, w / 10, h / 10);

			return {
				edge: [
					{ x: 0, y: 2 * o },
					{ x: 0, y: h },
					{ x: w - 2 * o, y: h },
					{ x: w - 2 * o, y: h - o },
					{ x: w - o, y: h - o },
					{ x: w - o, y: h - 2 * o },
					{ x: w, y: h - 2 * o },
					{ x: w, y: 0 },
					{ x: 2 * o, y: 0 },
					{ x: 2 * o, y: o },
					{ x: o, y: o },
					{ x: o, y: 2 * o },
				],
				lines: [
					[
						{ x: o, y: 2 * o },
						{ x: w - 2 * o, y: 2 * o },
						{ x: w - 2 * o, y: h - o },
					],
					[
						{ x: 2 * o, y: o },
						{ x: w - o, y: o },
						{ x: w - o, y: h - 2 * o },
					],
				],
				solid: NO_POINTS,
				inset: between(PAD.left, 2 * o + PAD.y, w - 2 * o - PAD.right, h - PAD.y),
			};
		},
	],
	[
		"sm-circ",
		(w, h) => {
			const r = Math.min(w, h) / 2;
			const dot = ellipse(w / 2, h / 2, r, r);

			return { edge: dot, lines: NO_POINTS, solid: [dot], inset: unlabelled(w, h) };
		},
	],
	[
		"fr-circ",
		(w, h) => {
			const r = Math.min(w, h) / 2;
			const inner = (Math.min(w, h) * 5) / 28;

			return {
				edge: ellipse(w / 2, h / 2, r, r),
				lines: NO_POINTS,
				solid: [ellipse(w / 2, h / 2, inner, inner)],
				inset: unlabelled(w, h),
			};
		},
	],
	["text", (w, h) => plain(rectangle(0, 0, w, h), board(w, h))],
	[
		"brace",
		(w, h) => {
			const r = Math.min(Math.max(5, h * 0.1), w / 8, h / 4);

			return {
				edge: rectangle(0, 0, w, h),
				lines: [
					[
						...arc(2 * r, r, r, r, 270, 180, 8),
						...arc(0, h / 2 - r, r, r, 0, 90, 8),
						...arc(0, h / 2 + r, r, r, 270, 360, 8),
						...arc(2 * r, h - r, r, r, 180, 90, 8),
					],
				],
				solid: NO_POINTS,
				inset: between(2 * r + 10, PAD.y, w - PAD.right, h - PAD.y),
			};
		},
	],
	[
		"bolt",
		(w, h) => {
			const gap = w * 0.2;
			const middle = h / 2;

			return plain(
				[
					{ x: w, y: 0 },
					{ x: 0, y: middle + gap / 2 },
					{ x: w - 2 * gap, y: middle + gap / 2 },
					{ x: 0, y: h },
					{ x: w, y: middle - gap / 2 },
					{ x: 2 * gap, y: middle - gap / 2 },
				],
				unlabelled(w, h),
			);
		},
	],
	[
		"hourglass",
		(w, h) =>
			plain(
				[
					{ x: 0, y: 0 },
					{ x: w, y: 0 },
					{ x: 0, y: h },
					{ x: w, y: h },
				],
				unlabelled(w, h),
			),
	],
	[
		"flag",
		(w, h) => {
			const amplitude = h / 8;

			return plain(
				[...wave(0, w, h - amplitude, amplitude, 1), ...wave(w, 0, amplitude, -amplitude, 1)],
				between(PAD.y, 2 * amplitude + 4, w - PAD.y, h - 2 * amplitude - 4),
			);
		},
	],
	[
		"cloud",
		(w, h) => {
			// Eight round puffs, the creases between them a seventh in from the box's edge.
			const least = 6 / 7;

			const edge = Array.from({ length: 96 }, (_, index) => {
				const angle = (index / 96) * 2 * Math.PI;
				const reach = least + (1 - least) * Math.abs(Math.cos(4 * angle));

				return {
					x: w / 2 + (w / 2) * reach * Math.cos(angle),
					y: h / 2 + (h / 2) * reach * Math.sin(angle),
				};
			});

			const half = (least * Math.SQRT2) / 2;

			return plain(
				edge,
				between(
					w / 2 - (w / 2) * half + 4,
					h / 2 - (h / 2) * half + 4,
					w / 2 + (w / 2) * half - 4,
					h / 2 + (h / 2) * half - 4,
				),
			);
		},
	],
]);

/**
 * A cylinder, as Mermaid draws `cyl` and `lin-cyl`: its cap an ellipse as wide as the box and as
 * deep as Mermaid makes it for that width (a fifth of the box at most), its lip the cap's front
 * half; a lined one has a second lip `lined` below the first.
 */
function cylinder(w: number, h: number, lined: number): Drawing {
	const rx = w / 2;
	const ry = Math.min(rx / (2.5 + w / 50), h / 5);
	const lip = arc(w / 2, ry, rx, ry, 180, 0);

	return {
		edge: [...arc(w / 2, ry, rx, ry, 180, 360), ...arc(w / 2, h - ry, rx, ry, 0, 180)],
		lines: lined === 0 ? [lip] : [lip, arc(w / 2, ry + lined, rx, ry, 180, 0)],
		solid: NO_POINTS,
		inset: between(PAD.y, 2 * ry + lined + 4, w - PAD.y, h - ry - 2),
	};
}

/**
 * A four-cornered outline whose sides slant, as Mermaid draws a lean and a trapezoid: each corner
 * (top left, top right, bottom right, bottom left) moved in by its share of the slant, Mermaid's
 * half the height, at most a fifth of the width. Its label keeps clear of the slant on both sides.
 */
function slanted(w: number, h: number, by: readonly [number, number, number, number]): Drawing {
	const slant = Math.min(h / 2, w / 5);
	const [topLeft, topRight, bottomRight, bottomLeft] = by;

	return plain(
		[
			{ x: topLeft * slant, y: 0 },
			{ x: w + topRight * slant, y: 0 },
			{ x: w + bottomRight * slant, y: h },
			{ x: bottomLeft * slant, y: h },
		],
		between(slant + 4, PAD.y, w - slant - 4, h - PAD.y),
	);
}

/** The board's box, radius 12: what every outline the canvas doesn't draw is drawn as. */
const BOARD = (w: number, h: number): Drawing =>
	plain(rounded(0, 0, w, h, Math.min(12, w / 2, h / 2)), board(w, h));

const drawingOf = (outline: Outline | undefined, width: number, height: number): Drawing =>
	(outline === undefined ? undefined : DRAWERS.get(outline.id))?.(width, height) ??
	BOARD(width, height);

/** A number as a path writes it: to two places, no more. */
const at = (value: number): string => String(Math.round(value * 100) / 100);

const run = (points: ReadonlyArray<Point>): string =>
	points.map((point, index) => `${index === 0 ? "M" : "L"}${at(point.x)} ${at(point.y)}`).join(" ");

/**
 * A box's silhouette at its size, as an SVG path in its pixels: the outline Mermaid draws, or the
 * board's box for one the canvas doesn't offer and for every box of another type (`undefined`).
 */
export const outlinePath = (outline: Outline | undefined, width: number, height: number): string =>
	`${run(drawingOf(outline, width, height).edge)} Z`;

/** The strokes inside a box's silhouette, not closed: empty where it has none. */
export const outlineLines = (outline: Outline | undefined, width: number, height: number): string =>
	drawingOf(outline, width, height)
		.lines.map((line) => run(line))
		.join(" ");

/** What a box fills in its edge's colour, closed: empty where it fills nothing. */
export const outlineMarks = (outline: Outline | undefined, width: number, height: number): string =>
	drawingOf(outline, width, height)
		.solid.map((dot) => `${run(dot)} Z`)
		.join(" ");

/** Where a box's label sits inside its silhouette: a diamond's or a hexagon's within it, not over it. */
export const labelInset = (outline: Outline | undefined, width: number, height: number): Inset =>
	drawingOf(outline, width, height).inset;

/** The outlines a label isn't drawn in, as Mermaid draws none in them, and the size each is drawn at. */
const FIXED: ReadonlyMap<string, { readonly width: number; readonly height: number }> = new Map([
	["sm-circ", { width: 24, height: 24 }],
	["fr-circ", { width: 24, height: 24 }],
	["hourglass", { width: 32, height: 32 }],
	["bolt", { width: 36, height: 72 }],
]);

const SQUARE = new Set(["circle", "dbl-circ", "sm-circ", "fr-circ", "tri"]);
const BARE = new Set(["text", "brace"]);
const AT_LEFT = new Set(["rect", "rounded", "brace"]);

/** How a box of `outline` looks beyond its silhouette; the board's box for none. */
export const lookOf = (outline: Outline | undefined): Look => {
	const id = outline === undefined || !DRAWERS.has(outline.id) ? undefined : outline.id;
	const fixed = id === undefined ? undefined : FIXED.get(id);

	return {
		bare: id !== undefined && BARE.has(id),
		labelled: fixed === undefined,
		square: id !== undefined && SQUARE.has(id),
		fixed,
		centred: id !== undefined && !AT_LEFT.has(id),
	};
};
