import { isElement } from "../guards.ts";
import { DOCK, OURS } from "../marks.ts";
import { ASIDE } from "../review/anchor.ts";

/**
 * Whether the words of a drawing can be read where they are drawn: none under another part of it, and
 * no two on each other. Worked out from where the page has laid everything out and the order it paints
 * it in, and not asked of `elementFromPoint`: that passes over what takes no mouse, as a line's label
 * does, and says nothing of what is past the window's edge. How the drawing is zoomed or moved changes
 * nothing here, nor does what floats over all of it.
 */

/** A rectangle of the screen. */
interface Box {
	readonly left: number;
	readonly top: number;
	readonly right: number;
	readonly bottom: number;
}

interface Point {
	readonly x: number;
	readonly y: number;
}

/**
 * When something is painted, among the rest: a level and a place in the tree for each stacking context
 * around it, the outermost first (CSS 2.1, appendix E). What compares higher lies over what is lower.
 */
type Order = ReadonlyArray<number>;

/**
 * The levels of what has no `z-index` in a stacking context, between its -1 and its 0: blocks' own
 * boxes, then lines of words and what is laid out as one letter among them.
 */
const LEVEL = { block: -0.75, line: -0.5 } as const;

/** Something that cuts off what it holds at its edges. */
interface Clip {
	readonly box: Box;
	/** Whether the person can scroll to the rest. */
	readonly scrolls: boolean;
}

/** What is painted in one go: a word's text, or a box or shape that may lie over one. */
interface Painted {
	readonly order: Order;
	readonly clips: ReadonlyArray<Clip>;
	/** What it is pinned with (`position: sticky`): the rest goes by under that as it is scrolled. */
	readonly pin: Element | null;
	/** How much of what is under it doesn't show through, from 0 to 1. */
	readonly solid: number;
}

/** A run of text, as it is drawn. */
interface Words extends Painted {
	readonly text: Text;
	readonly lines: ReadonlyArray<Box>;
	/** What of the drawing holds it: where that is a shadow root, the element it hangs on. */
	readonly holder: Element;
}

/** A box or a shape with something painted in it. */
interface Cover extends Painted {
	readonly box: Box;
	/** Whether it paints at a point of its box. */
	readonly paints: (at: Point) => boolean;
}

/** A letter's cell, which may be turned: its corner, and its two sides from there. */
interface Letter {
	readonly char: string;
	readonly corner: Point;
	readonly along: Point;
	readonly down: Point;
}

/**
 * Where in a letter's cell it is looked at: across it, and down where the letters without a stem have
 * their ink, as the rest of a cell is the room between lines.
 */
const ACROSS = [0.2, 0.5, 0.8] as const;
const DOWN = [0.42, 0.57, 0.73] as const;

/** How much of a cell's height its letter's ink takes, from its top. */
const INK = { from: 0.25, to: 0.82 } as const;

/**
 * Of a letter's nine places, how many can't be covered for it to be read: more than a line through it
 * takes, which is three, and as many as a box over half of it.
 */
const HIDDEN = 5;

/** How many of them another word's letters may lie on: a stem that touches the line above takes fewer. */
const WRITTEN_OVER = 3;

/** How much may lie over a place, from 0 to 1, for the word under it still to be read. */
const SEE_THROUGH = 0.5;

/** How far apart one letter drawn twice may be, as a word with an outline of its own is, in pixels. */
const TWICE = 1.5;

/** What paints nothing where it is written: a name, a rule, or what something else draws. */
const NOT_DRAWN =
	"title, desc, style, script, template, defs, symbol, marker, pattern, mask, clipPath, textarea";

/** What is painted as one picture. */
const PICTURES = "img, video, canvas, iframe, object, embed, image, use";

/** What paints as an outline does: its fill, its line, or both. */
const OUTLINES = "path, rect, circle, ellipse, polygon, polyline, line";

/** Whether what is painted at `one` lies over what is painted at `other`. */
const isOver = (one: Order, other: Order): boolean => {
	for (let at = 0; at < Math.max(one.length, other.length); at += 1) {
		const a = one[at] ?? Number.NEGATIVE_INFINITY;
		const b = other[at] ?? Number.NEGATIVE_INFINITY;

		if (a !== b) {
			return a > b;
		}
	}

	return false;
};

const holds = ({ left, top, right, bottom }: Box, { x, y }: Point): boolean =>
	x >= left && x <= right && y >= top && y <= bottom;

const meet = (one: Box, other: Box): boolean =>
	one.left < other.right &&
	other.left < one.right &&
	one.top < other.bottom &&
	other.top < one.bottom;

/** How solid a colour is, as a computed style writes it: 0 for none, 1 for a gradient or a pattern. */
export const solidOf = (colour: string): number => {
	const written = colour.trim();

	if (written === "" || written === "none" || written === "transparent") {
		return 0;
	}

	const alpha =
		/\/\s*([\d.]+%?)\s*\)$/.exec(written)?.[1] ??
		/^(?:rgb|hsl)a\((?:[^,]+,){3}\s*([\d.]+%?)\s*\)$/.exec(written)?.[1];

	if (alpha === undefined) {
		return 1;
	}

	return alpha.endsWith("%") ? Number.parseFloat(alpha) / 100 : Number.parseFloat(alpha);
};

/** A style's number, or `otherwise` where it says none, as a page that isn't laid out does. */
const numberIn = (value: string, otherwise: number): number => {
	const number = Number.parseFloat(value);

	return Number.isNaN(number) ? otherwise : number;
};

/** Whether a style sets anything for a property that is `none`, or `rest`, by default. */
const isSet = (value: string, rest = "none"): boolean => value !== "" && value !== rest;

/** Whether an element is laid out by its parent's flex or grid, whose items are painted one by one. */
const isItem = (parent: CSSStyleDeclaration | null): boolean =>
	parent !== null && /flex|grid/.test(parent.getPropertyValue("display"));

/** Whether an element paints all it holds in one go, whatever `z-index` that has. */
const stacksAlone = (style: CSSStyleDeclaration, item: boolean): boolean => {
	const position = style.getPropertyValue("position");
	const placed = isSet(position, "static");

	return (
		position === "fixed" ||
		position === "sticky" ||
		((placed || item) && isSet(style.getPropertyValue("z-index"), "auto")) ||
		numberIn(style.getPropertyValue("opacity"), 1) < 1 ||
		[
			"transform",
			"translate",
			"rotate",
			"scale",
			"perspective",
			"filter",
			"backdrop-filter",
			"clip-path",
			"mask-image",
		].some((name) => isSet(style.getPropertyValue(name))) ||
		style.getPropertyValue("isolation") === "isolate" ||
		isSet(style.getPropertyValue("mix-blend-mode"), "normal") ||
		/transform|opacity|filter|perspective/.test(style.getPropertyValue("will-change")) ||
		/paint|layout|strict|content/.test(style.getPropertyValue("contain"))
	);
};

/** Where the drawing is being read: what is painted there, and by what it is cut off. */
interface Around {
	/** The stacking context around, which what has a `z-index` of its own counts in. */
	readonly stack: Order;
	/** What is painted in one go around: the same, or something placed with no `z-index`. */
	readonly within: Order;
	readonly clips: ReadonlyArray<Clip>;
	readonly pin: Element | null;
	readonly opacity: number;
	readonly parent: CSSStyleDeclaration | null;
	/** Whether it is inside an SVG, which paints in the order it is written, whatever a style says. */
	readonly svg: boolean;
	/** In a shadow root, the element that hangs on. */
	readonly host: Element | null;
}

const SVG = "http://www.w3.org/2000/svg";

/** Whether an element is one an SVG draws, in units of its own: none is where a page has no layout. */
const isGraphic = (element: Element): element is SVGGraphicsElement => "getScreenCTM" in element;

/** Whether an element is one of an SVG's outlines, which say where they paint. */
const isOutline = (element: Element): element is SVGGeometryElement => "isPointInFill" in element;

const isText = (node: Node): node is Text => node.nodeType === Node.TEXT_NODE;

/** The matrix from an element's own units to the screen, where the page lays it out. */
const screenOf = (element: Element): DOMMatrix | null =>
	isGraphic(element) ? element.getScreenCTM() : null;

/**
 * Whether an outline paints at a point of the screen, in its fill or its line, by what `ask` names:
 * asked of the browser, in the outline's own units. Where it can't say, all of its box counts.
 */
const paintsIn = (
	element: Element,
	ask: "isPointInFill" | "isPointInStroke",
): ((at: Point) => boolean) => {
	const matrix = screenOf(element);

	if (matrix === null || !isOutline(element)) {
		return () => true;
	}

	const { a, b, c, d, e, f } = matrix;
	const size = a * d - b * c;

	if (size === 0) {
		return () => false;
	}

	return ({ x, y }) =>
		element[ask]({
			x: (d * (x - e) - c * (y - f)) / size,
			y: (a * (y - f) - b * (x - e)) / size,
		});
};

/** What a drawing paints, in no order: its words, and what may lie over them. */
interface Paint {
	readonly words: ReadonlyArray<Words>;
	readonly covers: ReadonlyArray<Cover>;
}

/** The boxes the browser draws a range in: none where it lays nothing out. */
export const boxesOf = (range: Range): ReadonlyArray<DOMRect> =>
	"getClientRects" in range
		? [...range.getClientRects()].filter(({ width, height }) => width > 0 && height > 0)
		: [];

/** Reads what `root` paints but for `beside`, its shadow roots' own included. */
const paintOf = (root: Element, beside: string | null): Paint => {
	const skipped = beside === null ? NOT_DRAWN : `${NOT_DRAWN}, ${beside}`;
	const words: Array<Words> = [];
	const covers: Array<Cover> = [];
	const range = document.createRange();
	let place = 0;

	const readText = (text: Text, style: CSSStyleDeclaration, around: Around) => {
		if ((text.nodeValue ?? "").trim() === "" || text.parentElement === null) {
			return;
		}

		const colour = style.getPropertyValue(around.svg ? "fill" : "color");
		// A page that lays nothing out says no colour: its words are there all the same.
		const ink = colour === "" ? 1 : solidOf(colour);

		const solid =
			ink * around.opacity * (around.svg ? numberIn(style.getPropertyValue("fill-opacity"), 1) : 1);

		if (solid === 0) {
			return;
		}

		range.selectNodeContents(text);
		const lines = boxesOf(range);
		place += 1;

		if (lines.length > 0) {
			words.push({
				text,
				lines,
				holder: around.host ?? text.parentElement,
				order: [...around.within, around.svg ? 0 : LEVEL.line, place],
				clips: around.clips,
				pin: around.pin,
				solid,
			});
		}
	};

	const readOutline = (
		outline: Element,
		style: CSSStyleDeclaration,
		painted: Omit<Painted, "solid">,
	) => {
		const box = outline.getBoundingClientRect();
		// A line across has no height to its box, as wide as it may be painted.
		const wide = numberIn(style.getPropertyValue("stroke-width"), 1);
		const matrix = screenOf(outline);
		const edge = (wide * (matrix === null ? 1 : Math.hypot(matrix.a, matrix.b))) / 2;
		const opacity = numberIn(style.getPropertyValue("opacity"), 1);

		const fill =
			opacity *
			solidOf(style.getPropertyValue("fill")) *
			numberIn(style.getPropertyValue("fill-opacity"), 1);

		const line =
			opacity *
			solidOf(style.getPropertyValue("stroke")) *
			numberIn(style.getPropertyValue("stroke-opacity"), 1);

		if (fill > 0) {
			covers.push({ ...painted, box, solid: fill, paints: paintsIn(outline, "isPointInFill") });
		}

		if (line > 0 && wide > 0 && isOutline(outline)) {
			covers.push({
				...painted,
				box: {
					left: box.left - edge,
					top: box.top - edge,
					right: box.right + edge,
					bottom: box.bottom + edge,
				},
				solid: line,
				paints: paintsIn(outline, "isPointInStroke"),
			});
		}
	};

	const read = (element: Element, outer: Around) => {
		if (element.matches(skipped)) {
			return;
		}

		const style = getComputedStyle(element);
		const display = style.getPropertyValue("display");

		if (display === "none") {
			return;
		}

		place += 1;
		const opacity = outer.opacity * numberIn(style.getPropertyValue("opacity"), 1);

		if (opacity === 0) {
			return;
		}

		const shown = !/hidden|collapse/.test(style.getPropertyValue("visibility"));
		const isSvg = element.namespaceURI === SVG;
		const position = style.getPropertyValue("position");
		const item = isItem(outer.parent);
		const inline = display.startsWith("inline");
		let { stack, within } = outer;
		let own: Order;

		if (outer.svg) {
			own = [...within, 0, place];

			// Whatever it holds of the page's own is painted in its place, by the page's own order.
			if (element.localName === "foreignObject") {
				stack = own;
				within = own;
			}
		} else if (stacksAlone(style, item)) {
			own = [...stack, numberIn(style.getPropertyValue("z-index"), 0), place];
			stack = own;
			within = own;
		} else if (isSet(position, "static")) {
			own = [...stack, 0, place];
			within = own;
		} else if (isSvg || item || /^inline-/.test(display)) {
			own = [...within, LEVEL.line, place];
			within = own;
		} else {
			own = [...within, inline ? LEVEL.line : LEVEL.block, place];
		}

		const pin = position === "sticky" ? element : outer.pin;
		const box = element.getBoundingClientRect();

		if (shown) {
			const painted = { order: own, clips: outer.clips, pin };

			if (element.matches(PICTURES)) {
				covers.push({ ...painted, box, solid: opacity, paints: () => true });
			} else if (isSvg && element.matches(OUTLINES)) {
				readOutline(element, style, painted);
			} else if (!isSvg) {
				const solid =
					opacity *
					(isSet(style.getPropertyValue("background-image"))
						? 1
						: solidOf(style.getPropertyValue("background-color")));

				if (solid > 0) {
					covers.push({ ...painted, box, solid, paints: () => true });
				}
			}
		}

		const overflow = `${style.getPropertyValue("overflow-x")} ${style.getPropertyValue("overflow-y")}`;
		// Of what is written in an SVG, only an SVG of its own and the page's own content are cut off.
		const cuts = (!isSvg || /^(svg|foreignObject)$/.test(element.localName)) && !inline;

		const clips =
			cuts && /auto|scroll|hidden|clip/.test(overflow)
				? [...outer.clips, { box, scrolls: /auto|scroll/.test(overflow) }]
				: outer.clips;

		const around: Around = {
			stack,
			within,
			clips,
			pin,
			opacity,
			parent: style,
			svg: isSvg && element.localName !== "foreignObject",
			host: outer.host,
		};

		const into = (parent: Element | ShadowRoot, inner: Around) => {
			for (const node of parent.childNodes) {
				if (isText(node)) {
					if (shown) {
						readText(node, style, inner);
					}
				} else if (isElement(node)) {
					read(node, inner);
				}
			}
		};

		if (element.shadowRoot === null) {
			into(element, around);
		} else {
			into(element.shadowRoot, { ...around, host: around.host ?? element });
		}
	};

	read(root, {
		stack: [],
		within: [],
		clips: [],
		pin: null,
		opacity: 1,
		parent: null,
		svg: false,
		host: null,
	});

	return { words, covers };
};

/** How a run of text is turned on the screen, and how high a letter's cell is in it. */
const turnOf = (
	text: Text,
): { readonly cos: number; readonly sin: number; readonly high: number } | null => {
	const parent = text.parentElement;
	const matrix = parent === null || parent.namespaceURI !== SVG ? null : screenOf(parent);

	if (
		parent === null ||
		matrix === null ||
		(Math.abs(matrix.b) < 1e-6 && Math.abs(matrix.c) < 1e-6)
	) {
		return null;
	}

	const scale = Math.hypot(matrix.a, matrix.b);
	const size = numberIn(getComputedStyle(parent).getPropertyValue("font-size"), 16);

	return { cos: matrix.a / scale, sin: matrix.b / scale, high: 1.2 * size * scale };
};

/**
 * Each letter of a run of text, where it is drawn. The browser gives the upright box around a letter:
 * one that is turned is worked back out of it, from its middle and from how high its line is.
 */
const lettersOf = ({ text }: Words): ReadonlyArray<Letter> => {
	const range = document.createRange();
	const turn = turnOf(text);
	const letters: Array<Letter> = [];
	let at = 0;

	for (const char of text.nodeValue ?? "") {
		const from = at;
		at += char.length;

		if (char.trim() === "") {
			continue;
		}

		range.setStart(text, from);
		range.setEnd(text, at);
		const box = boxesOf(range).at(-1);

		if (box === undefined) {
			continue;
		}

		if (turn === null) {
			letters.push({
				char,
				corner: { x: box.left, y: box.top },
				along: { x: box.width, y: 0 },
				down: { x: 0, y: box.height },
			});

			continue;
		}

		const { cos, sin, high } = turn;

		const wide = Math.max(
			0,
			Math.abs(cos) > Math.abs(sin)
				? (box.width - high * Math.abs(sin)) / Math.abs(cos)
				: (box.height - high * Math.abs(cos)) / Math.abs(sin),
		);

		const along = { x: wide * cos, y: wide * sin };
		const down = { x: -high * sin, y: high * cos };

		letters.push({
			char,
			corner: {
				x: (box.left + box.right - along.x - down.x) / 2,
				y: (box.top + box.bottom - along.y - down.y) / 2,
			},
			along,
			down,
		});
	}

	return letters;
};

const pointIn = ({ corner, along, down }: Letter, across: number, high: number): Point => ({
	x: corner.x + across * along.x + high * down.x,
	y: corner.y + across * along.y + high * down.y,
});

/** Whether a letter's ink may be at a point. */
const isInked = ({ corner, along, down }: Letter, { x, y }: Point): boolean => {
	const size = along.x * down.y - along.y * down.x;

	if (size === 0) {
		return false;
	}

	const across = ((x - corner.x) * down.y - (y - corner.y) * down.x) / size;
	const high = ((y - corner.y) * along.x - (x - corner.x) * along.y) / size;

	return across >= 0 && across <= 1 && high >= INK.from && high <= INK.to;
};

/** Whether two letters are one, drawn twice. */
const isSame = (one: Letter, other: Letter): boolean => {
	const a = pointIn(one, 0.5, 0.5);
	const b = pointIn(other, 0.5, 0.5);

	return one.char === other.char && Math.hypot(a.x - b.x, a.y - b.y) <= TWICE;
};

/** Whether what cuts `one` off leaves a point of it, but for a box `other` is scrolled in as well. */
const isLeft = (at: Point, one: Painted, other: Painted): boolean =>
	one.clips.every((clip) => (clip.scrolls && other.clips.includes(clip)) || holds(clip.box, at));

/** Whether two things are both painted at a point, however the person scrolls what holds the two. */
const isShownAt = (at: Point, one: Painted, other: Painted): boolean =>
	isLeft(at, one, other) && isLeft(at, other, one);

/**
 * The parts of a drawing with a word that can't be read, as another part of it lies on one of its
 * letters: a filled box or shape painted over it, or another word, whichever of the two is on top. A
 * line across a word hides none of it, and neither does what can be seen through. What `beside` selects
 * is left out, as the inbox's own on a drawing goes again, and what is pinned while the rest scrolls
 * lies over nothing for good.
 */
export const coveredIn = (root: Element, beside: string | null = null): ReadonlySet<Element> => {
	const { words, covers } = paintOf(root, beside);
	const known = new Map<Words, ReadonlyArray<Letter>>();
	const covered = new Set<Element>();

	const lettersIn = (each: Words): ReadonlyArray<Letter> => {
		const letters = known.get(each) ?? lettersOf(each);
		known.set(each, letters);

		return letters;
	};

	for (const word of words) {
		const over = covers.filter(
			(cover) =>
				cover.pin === word.pin &&
				isOver(cover.order, word.order) &&
				word.lines.some((line) => meet(line, cover.box)),
		);

		const others = words.filter(
			(other) =>
				other !== word &&
				other.pin === word.pin &&
				other.lines.some((line) => word.lines.some((own) => meet(own, line))),
		);

		if (over.length === 0 && others.length === 0) {
			continue;
		}

		const isRead = lettersIn(word).every((letter) => {
			let hidden = 0;
			let written = 0;

			for (const high of DOWN) {
				for (const across of ACROSS) {
					const at = pointIn(letter, across, high);

					const through = over.reduce(
						(left, cover) =>
							holds(cover.box, at) && isShownAt(at, word, cover) && cover.paints(at)
								? left * (1 - cover.solid)
								: left,
						1,
					);

					hidden += through < SEE_THROUGH ? 1 : 0;

					written += others.some(
						(other) =>
							isShownAt(at, word, other) &&
							lettersIn(other).some((each) => isInked(each, at) && !isSame(each, letter)),
					)
						? 1
						: 0;
				}
			}

			return hidden < HIDDEN && written < WRITTEN_OVER;
		});

		if (!isRead) {
			covered.add(word.holder);
		}
	}

	return covered;
};

/** What the inbox puts over a drawing, for good or for a while: a selected part's tools, and where the others are. */
const OVER_IT = `[${ASIDE}], [${OURS}], [${DOCK}], .surface-dock, [data-phone-bar], [data-note], [role="toolbar"], [data-peer-ring], [data-peer-cursor]`;

/**
 * Whether a drawing on its stage has a word that can't be read, however it is moved: something of the
 * drawing lies on it. What the inbox puts over it goes again, so that isn't asked.
 */
export const hasCovered = (drawing: Element): boolean => coveredIn(drawing, OVER_IT).size > 0;
