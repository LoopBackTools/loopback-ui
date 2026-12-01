import type { Tool, Zoom } from "../rail.tsx";

/**
 * Diagram mode's keys (spec §7.3, §7.8): the rail's, which work while the stage or the rail has
 * focus, or nothing has; and a focused box's or arrow's own. Neither works while a field or the
 * source is typed in.
 */

/** What a key pressed on the stage or the rail asks for. */
export type RailKey =
	| { readonly kind: "tool"; readonly tool: Tool }
	| { readonly kind: "source" }
	| { readonly kind: "undo" }
	| { readonly kind: "redo" }
	| { readonly kind: "zoom"; readonly to: Zoom }
	| { readonly kind: "group" }
	| { readonly kind: "ungroup" }
	| { readonly kind: "escape" };

/** What a key pressed on a focused box or arrow asks of it. */
export type PartKey =
	| { readonly kind: "edit" }
	| { readonly kind: "move"; readonly x: number; readonly y: number }
	| { readonly kind: "delete" }
	| { readonly kind: "duplicate" }
	| { readonly kind: "connect" }
	| { readonly kind: "cancel" };

/** The parts of a key's event the keys are read from. */
export type Pressed = Pick<
	KeyboardEvent,
	"key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey"
>;

/** Each tool's key, as the rail says it. */
export const TOOL_KEYS = new Map<Tool, string>([
	["select", "V"],
	["pan", "H"],
	["box", "R"],
	["connect", "A"],
	["text", "T"],
	["group", "G"],
]);

/** The rail's other keys, as `aria-keyshortcuts` says them. */
export const RAIL_SHORTCUTS = {
	source: "S",
	undo: "Meta+Z",
	redo: "Shift+Meta+Z",
	in: "Meta+=",
	out: "Meta+-",
	reset: "Shift+0",
	fit: "Shift+1",
} as const;

const TOOLS_BY_KEY = new Map<string, Tool>(
	[...TOOL_KEYS].map(([tool, key]) => [key.toLowerCase(), tool]),
);

/** Whether ⌘ is held, or Ctrl where the platform's ⌘ is Ctrl. */
const commanded = (event: Pressed): boolean => event.metaKey || event.ctrlKey;

/**
 * Where a key goes into what is typed rather than to the stage or the rail: a field, a text area, a
 * menu's choice, anything editable (CodeMirror's content among them), or anything that says it is a
 * text box. Every key of diagram mode, S among them, is the field's there, wherever it is drawn.
 */
export const isTyping = (target: EventTarget | null): boolean => {
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	if (!(target instanceof Element)) {
		return false;
	}

	if (
		target.closest(
			"input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='textbox']",
		)
	) {
		return true;
	}

	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	return target instanceof HTMLElement && target.isContentEditable;
};

/** What a rail key asks for, or undefined for a key that is none (spec §7.3's table, and Esc). */
export const railKey = (event: Pressed): RailKey | undefined => {
	const key = event.key.toLowerCase();

	if (event.altKey) {
		return undefined;
	}

	if (commanded(event)) {
		if (key === "z") {
			return { kind: event.shiftKey ? "redo" : "undo" };
		}

		if (key === "g") {
			return { kind: event.shiftKey ? "ungroup" : "group" };
		}

		if (key === "=" || key === "+") {
			return { kind: "zoom", to: "in" };
		}

		if (key === "-" || key === "_") {
			return { kind: "zoom", to: "out" };
		}

		return undefined;
	}

	if (event.shiftKey && (event.code === "Digit0" || key === "0" || key === ")")) {
		return { kind: "zoom", to: "reset" };
	}

	if (event.shiftKey && (event.code === "Digit1" || key === "1" || key === "!")) {
		return { kind: "zoom", to: "fit" };
	}

	if (key === "escape") {
		return { kind: "escape" };
	}

	if (event.shiftKey) {
		return undefined;
	}

	if (key === "s") {
		return { kind: "source" };
	}

	const tool = TOOLS_BY_KEY.get(key);

	return tool === undefined ? undefined : { kind: "tool", tool };
};

/** How far an arrow key moves a focused box: 8px, or 40 with Shift (spec §7.8). */
const STEP = 8;
const LEAP = 40;

const DIRECTIONS: ReadonlyMap<string, { readonly x: number; readonly y: number }> = new Map([
	["ArrowLeft", { x: -1, y: 0 }],
	["ArrowRight", { x: 1, y: 0 }],
	["ArrowUp", { x: 0, y: -1 }],
	["ArrowDown", { x: 0, y: 1 }],
]);

/** Which way an arrow key points, or undefined for a key that is none. */
export const directionOf = (key: string): { readonly x: number; readonly y: number } | undefined =>
	DIRECTIONS.get(key);

/** What a key asks of a focused box or arrow, or undefined for a key that asks nothing of it. */
export const partKey = (event: Pressed): PartKey | undefined => {
	if (event.altKey) {
		return undefined;
	}

	if (commanded(event)) {
		return event.key.toLowerCase() === "d" && !event.shiftKey ? { kind: "duplicate" } : undefined;
	}

	if (event.key === "Enter") {
		return { kind: "edit" };
	}

	if (event.key === "Delete" || event.key === "Backspace") {
		return { kind: "delete" };
	}

	if (event.key === "Escape") {
		return { kind: "cancel" };
	}

	if (event.key.toLowerCase() === "a" && !event.shiftKey) {
		return { kind: "connect" };
	}

	const direction = directionOf(event.key);

	if (direction === undefined) {
		return undefined;
	}

	const step = event.shiftKey ? LEAP : STEP;

	return { kind: "move", x: direction.x * step, y: direction.y * step };
};
