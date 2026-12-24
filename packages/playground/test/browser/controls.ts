/**
 * What the focus's test asks of a page of the playground, from inside it: its controls, the focus on
 * each in turn, and how much of a control two pictures say changed.
 */

/** A control of the page. */
export interface Found {
	/** What it is and where: the list beside every ask is one list. */
	readonly key: string;
	readonly words: string;
	/** What it is called in a window of any width, to hold two looks at a page against each other. */
	readonly called: string;
	/** On a diagram's canvas, where only the dark theme's colours are drawn. */
	readonly drawn: boolean;
}

/** Where something stands in the window, in CSS pixels. */
export interface Place {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

/** A control as it stands with the focus on it. */
export interface Standing extends Place {
	/** A part of a drawing, or a line that sets a width: not a box with four sides to go round. */
	readonly unboxed: boolean;
	/** Outside the free part of its canvas: under what floats over it, or beyond its edge. */
	readonly beyond: boolean;
	/** Whether it had to be brought out from under what floats over its page, as the dock does. */
	readonly brought: boolean;
	/** Its boxes: one, or one on each line for a link that goes over lines, each with a ring round it. */
	readonly boxes: ReadonlyArray<Place>;
}

/** A control's box in its pictures, in CSS pixels, and how its pictures were taken. */
export interface Taken extends Place {
	readonly unboxed: boolean;
	/** How far round a control its ring may be, and how deep into it. */
	readonly around: number;
	readonly within: number;
	/** How many pixels a CSS pixel is drawn with. */
	readonly scale: number;
}

declare global {
	interface FocusOptions {
		focusVisible?: boolean;
	}

	interface Window {
		/** Stills the page and finds its controls. */
		controls: () => ReadonlyArray<Found>;
		/** What each of the page's controls that open a menu or a dialog says of itself. */
		openers: () => ReadonlyArray<string>;
		/** Presses what is called by each name in turn, and finds the controls that came with the last. */
		opened: (names: ReadonlyArray<string>) => Promise<ReadonlyArray<Found>>;
		/** How many diagrams the page has drawn. */
		drawings: () => number;
		/** Whether the page has a control called by a name. */
		has: (name: string) => boolean;
		/** Puts the focus on the nth control, as the keyboard does. Null where it doesn't stay there. */
		focusOn: (nth: number) => Promise<Standing | null>;
		focusOff: () => Promise<true>;
		changed: (without: string, withIt: string, taken: Taken) => Promise<number>;
	}
}

/** What is written in: its caret shows the place, so it is left out. */
const WRITTEN = 'textarea, [contenteditable="true"], input:not([type="radio"], [type="checkbox"])';

const REACHED = "a[href], button, select, input, summary, [tabindex]";

/** A menu's items: the arrow keys reach each, though Tab reaches one. */
const ITEM = '[role^="menuitem"]';

/** Where a menu catches the focus as it leaves, and passes it on: nothing anybody stops at. */
const GUARD = "[data-base-ui-focus-guard]";

let controls: ReadonlyArray<HTMLElement | SVGElement> = [];
let focused: HTMLElement | SVGElement | undefined;

/** Resolves once what has changed is drawn. */
const settled = () =>
	new Promise<true>((done) => {
		requestAnimationFrame(() => {
			requestAnimationFrame(() => {
				done(true);
			});
		});
	});

const reached = () =>
	[...document.querySelectorAll<HTMLElement | SVGElement>(`${REACHED}, ${ITEM}`)].filter(
		(each) =>
			(each.tabIndex >= 0 || each.matches(ITEM)) &&
			!each.matches(`:disabled, ${GUARD}, ${WRITTEN}`) &&
			each.closest("[inert]") === null &&
			each.checkVisibility({ visibilityProperty: true }),
	);

window.controls = () => {
	const style = document.createElement("style");
	style.textContent =
		"*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }";
	document.head.append(style);

	controls = reached();

	return controls.map(find);
};

const nameOf = (control: Element) =>
	(control.getAttribute("aria-label") ?? control.textContent).trim();

window.openers = () =>
	reached()
		.filter((each) => each.matches("[aria-haspopup]"))
		.map(nameOf);

window.drawings = () =>
	// A stage's parts are boxes and arrows, or one picture. A picture in the text has no stage.
	[...document.querySelectorAll("[data-staged]")].filter(
		(stage) => stage.querySelector('[role="group"], [data-drawn]') !== null,
	).length +
	[...document.querySelectorAll("[data-drawn]")].filter(
		(picture) => picture.closest("[data-staged]") === null,
	).length;

window.has = (name) => reached().some((each) => nameOf(each) === name);

window.opened = async (names) => {
	for (const name of names) {
		const before = new Set(reached());
		const opener = reached().find((each) => nameOf(each) === name);
		controls = [];

		if (opener === undefined) {
			break;
		}

		// The keyboard is on it before it's pressed, which brings it into view.
		opener.focus({ focusVisible: true });
		await still(opener);

		// A box of a diagram opens its editor by Enter, which nothing presses for it as for a button.
		if ("click" in opener && roleOf(opener) !== "group") {
			opener.click();
		} else {
			opener.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		}

		let count = -1;

		// What it opens comes when it comes: the same number of controls twice over.
		for (
			let tries = 0;
			tries < 40 && (controls.length === 0 || controls.length !== count);
			tries += 1
		) {
			count = controls.length;
			await new Promise((done) => {
				setTimeout(done, 100);
			});
			controls = reached().filter((each) => !before.has(each));
		}
	}

	return controls.map(find);
};

/** Whether something else, or nothing, is drawn somewhere along a box's edge, where a ring is. */
const isCovered = (
	{ left, top, right, bottom }: DOMRect,
	isOurs: (at: Element) => boolean,
): boolean => {
	const isHidden = (x: number, y: number) => {
		const at = document.elementFromPoint(x, y);

		return at === null || !isOurs(at);
	};

	for (let x = left + 1; x < right; x += 8) {
		if (isHidden(x, top + 1) || isHidden(x, bottom - 1)) {
			return true;
		}
	}

	for (let y = top + 1; y < bottom; y += 8) {
		if (isHidden(left + 1, y) || isHidden(right - 1, y)) {
			return true;
		}
	}

	return false;
};

/** A control's box once it stands still, its pictures loaded: a canvas may be moving its view to it. */
const still = async (control: Element): Promise<DOMRect> => {
	await Promise.all(
		[...control.querySelectorAll("img")].map((image) =>
			image.decode().catch(() => {
				// One that can't be read is as large as it will be.
			}),
		),
	);
	let last = control.getBoundingClientRect();

	for (let tries = 0; tries < 60; tries += 1) {
		await settled();
		const now = control.getBoundingClientRect();

		if (JSON.stringify(now) === JSON.stringify(last)) {
			return now;
		}

		last = now;
	}

	throw new Error("A control that never stands still.");
};

const placeOf = ({ x, y, width, height }: DOMRect): Place => ({ x, y, width, height });

const roleOf = (control: Element) => control.getAttribute("role") ?? control.localName;

/**
 * A link by where it leads in its workspace: the list folded to a rail has shorter words for it, and two
 * workspaces list the same asks. Anything else by its words, without the keys a wide window shows beside
 * them: a shortcut's, and an option's number.
 */
const calledOf = (control: Element) => {
	const leads = control.getAttribute("href");

	if (leads !== null) {
		return `link ${leads.replace(/^\/w\/[^/]+/, "")}`;
	}

	if (control.hasAttribute("aria-label")) {
		return `${roleOf(control)} ${nameOf(control)}`;
	}

	const bare = document.createElement("div");
	bare.append(...[...control.childNodes].map((each) => each.cloneNode(true)));

	for (const key of bare.querySelectorAll('kbd, [id$="-number"]')) {
		key.remove();
	}

	return `${roleOf(control)} ${bare.textContent.trim()}`;
};

const find = (control: HTMLElement | SVGElement): Found => {
	const { x, y, width, height } = control.getBoundingClientRect();
	const role = roleOf(control);
	const words = nameOf(control);
	const state = control.ariaChecked === null ? "" : ` (${control.ariaChecked})`;

	return {
		key: [role, words, state, x, y, width, height].join("|"),
		words: `${role} "${words.slice(0, 40)}"${state}`,
		called: calledOf(control),
		drawn: control.closest(".loopback-canvas") !== null,
	};
};

/**
 * The nth control, or the one that stands for it now: the page changes as the focus goes through it,
 * as a folded card opens, and may draw a part of itself anew somewhere else.
 */
const standing = (nth: number) => {
	const control = controls[nth];

	return control === undefined || control.isConnected
		? control
		: reached().find(
				(each) => roleOf(each) === roleOf(control) && nameOf(each) === nameOf(control),
			);
};

window.focusOn = async (nth) => {
	const control = standing(nth);

	if (control === undefined) {
		return null;
	}

	control.focus({ focusVisible: true });
	focused = control;
	let place = await still(control);

	// Gone with the focus on it, which nobody can see any more.
	if (document.activeElement !== control) {
		return null;
	}

	const canvas = control.closest(".loopback-canvas");

	// The browser brings what has the focus into its scroller, and knows nothing of the dock over it.
	const brought =
		canvas === null && isCovered(place, (at) => at.contains(control) || control.contains(at));

	if (brought) {
		control.scrollIntoView({ block: "center", inline: "center" });
		place = await still(control);
	}

	const role = roleOf(control);
	const lines = getComputedStyle(control).display === "inline" ? control.getClientRects() : [place];

	return {
		unboxed: role === "group" || role === "separator",
		beyond: canvas !== null && isCovered(place, (at) => at.closest(".loopback-canvas") === canvas),
		brought,
		boxes: Array.from(lines, placeOf),
		...placeOf(place),
	};
};

window.focusOff = () => {
	focused?.blur();

	return settled();
};

const read = async (png: string): Promise<ImageData> => {
	const bytes = Uint8Array.from(atob(png), (each) => each.codePointAt(0) ?? 0);
	const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
	const context = new OffscreenCanvas(image.width, image.height).getContext("2d");

	if (context === null) {
		throw new Error("No canvas to read a picture with.");
	}

	context.drawImage(image, 0, 0);

	return context.getImageData(0, 0, image.width, image.height);
};

/** A channel's light, and a pixel's, as WCAG reckons contrast. */
const linear = (channel: number) => {
	const value = channel / 255;

	return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

const luminance = ({ data }: ImageData, at: number) =>
	0.2126 * linear(data[at] ?? 0) +
	0.7152 * linear(data[at + 1] ?? 0) +
	0.0722 * linear(data[at + 2] ?? 0);

/** The part of a side along which something changes, somewhere across it. */
const along = (
	[from, to]: readonly [number, number],
	[near, far]: readonly [number, number],
	at: (along: number, across: number) => boolean,
) => {
	let shown = 0;

	for (let i = from; i < to; i += 1) {
		for (let j = near; j < far; j += 1) {
			if (at(i, j)) {
				shown += 1;
				break;
			}
		}
	}

	// None of a side in the picture is none of it seen.
	return to > from ? shown / (to - from) : 0;
};

/**
 * How much of a control shows its focus, from 0 to 1: of the side that shows least, the part along
 * which something changes by 3:1. Of a control that is no box, how long a line all that changes
 * would make, one CSS pixel wide, against its longest side.
 */
window.changed = async (without, withIt, taken) => {
	const [a, b] = await Promise.all([read(without), read(withIt)]);
	const { around, within, scale } = taken;

	const changes = (x: number, y: number) => {
		const at = (y * a.width + x) * 4;
		const [one, other] = [luminance(a, at), luminance(b, at)];

		return (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05) >= 3;
	};

	if (taken.unboxed) {
		let count = 0;

		for (let y = 0; y < a.height; y += 1) {
			for (let x = 0; x < a.width; x += 1) {
				count += changes(x, y) ? 1 : 0;
			}
		}

		return Math.min(1, count / scale ** 2 / Math.max(taken.width, taken.height));
	}

	const left = Math.max(0, Math.round(taken.x * scale));
	const top = Math.max(0, Math.round(taken.y * scale));
	const right = Math.min(a.width, Math.round((taken.x + taken.width) * scale));
	const bottom = Math.min(a.height, Math.round((taken.y + taken.height) * scale));
	const out = around * scale;
	// A small control's sides stay apart, so one side's ring isn't taken for the other's.
	const deep = Math.min(within * scale, Math.floor((bottom - top) / 3));
	const wide = Math.min(within * scale, Math.floor((right - left) / 3));
	const upright = (y: number, x: number) => changes(x, y);

	return Math.min(
		along([left, right], [Math.max(0, top - out), top + deep], changes),
		along([left, right], [bottom - deep, Math.min(a.height, bottom + out)], changes),
		along([top, bottom], [Math.max(0, left - out), left + wide], upright),
		along([top, bottom], [right - wide, Math.min(a.width, right + out)], upright),
	);
};
