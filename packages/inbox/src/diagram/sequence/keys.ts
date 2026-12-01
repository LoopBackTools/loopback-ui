/**
 * The sequence editor's keys (spec §7.8): on a row, Enter edits it, ⌥↑ and ⌥↓ move it, Delete
 * deletes it and ⌘D duplicates it; on a header, ⌥← and ⌥→ move its column; on an arrow's end, ⌥←
 * and ⌥→ move it a lifeline. Each is read off the part that has focus, never a field in it.
 */

export type SequenceKey =
	| { readonly kind: "edit" }
	| { readonly kind: "move"; readonly by: -1 | 1 }
	| { readonly kind: "delete" }
	| { readonly kind: "duplicate" };

/** A key as it was pressed, with the keys held with it. */
export interface Pressed {
	readonly key: string;
	readonly altKey: boolean;
	readonly metaKey: boolean;
	readonly ctrlKey: boolean;
	readonly shiftKey: boolean;
}

const EDIT: SequenceKey = { kind: "edit" };
const DELETE: SequenceKey = { kind: "delete" };
const DUPLICATE: SequenceKey = { kind: "duplicate" };
const BACK: SequenceKey = { kind: "move", by: -1 };
const ON: SequenceKey = { kind: "move", by: 1 };

const plain = (pressed: Pressed): boolean =>
	!pressed.altKey && !pressed.metaKey && !pressed.ctrlKey && !pressed.shiftKey;

const withOption = (pressed: Pressed): boolean =>
	pressed.altKey && !pressed.metaKey && !pressed.ctrlKey && !pressed.shiftKey;

/** ⌘ on a Mac, Ctrl elsewhere. */
const withCommand = (pressed: Pressed): boolean =>
	(pressed.metaKey || pressed.ctrlKey) && !pressed.altKey && !pressed.shiftKey;

const edits = (pressed: Pressed): SequenceKey | null => {
	if (!plain(pressed)) {
		return null;
	}

	if (pressed.key === "Enter") {
		return EDIT;
	}

	return pressed.key === "Delete" || pressed.key === "Backspace" ? DELETE : null;
};

/** ⌥ with the arrows along `back` and `on`. */
const moves = (pressed: Pressed, back: string, on: string): SequenceKey | null => {
	if (!withOption(pressed)) {
		return null;
	}

	if (pressed.key === back) {
		return BACK;
	}

	return pressed.key === on ? ON : null;
};

/** A focused row's key: Enter, ⌥↑ and ⌥↓, Delete or Backspace, and ⌘D. */
export const rowKey = (pressed: Pressed): SequenceKey | null =>
	edits(pressed) ??
	moves(pressed, "ArrowUp", "ArrowDown") ??
	(withCommand(pressed) && pressed.key.toLowerCase() === "d" ? DUPLICATE : null);

/** A focused header's key: Enter, ⌥← and ⌥→, Delete or Backspace. */
export const headerKey = (pressed: Pressed): SequenceKey | null =>
	edits(pressed) ?? moves(pressed, "ArrowLeft", "ArrowRight");

/** A focused arrow end's key: ⌥← and ⌥→. */
export const endKey = (pressed: Pressed): SequenceKey | null =>
	moves(pressed, "ArrowLeft", "ArrowRight");
