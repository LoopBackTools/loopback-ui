import { createContext, use, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, MouseEvent, PointerEvent, ReactNode } from "react";
import { personTone } from "../people.tsx";
import { OURS } from "../sight.ts";
import type { Part } from "./statements.ts";

/**
 * A note's pin on a diagram (spec §7.3, d1, d2): its number, in its author's colours, on the part it
 * is on. Pressing it shows the note: in the card, scrolled to and ringed, or on a phone, in the
 * comments' sheet.
 */
export interface Pin {
	/** The note's id (`n1`), or the person's draft's key (`d1`). */
	readonly id: string;
	readonly number: number;
	/** Whether the person wrote it: their pin is white, anyone else's blue. */
	readonly mine: boolean;
}

/** A pin on a part of the stage. */
export interface PartPin extends Pin {
	readonly part: Part;
}

/** A pin on a line of the source, its first. */
export interface LinePin extends Pin {
	readonly line: number;
}

/** Whether two parts are the same part: the same box, arrow, row or task, whatever order its fields are in. */
export const samePart = (a: Part, b: Part): boolean => {
	switch (a.kind) {
		case "box":
		case "group":
		case "column":
		case "task":
			return b.kind === a.kind && "id" in b && b.id === a.id;
		case "arrow":
			return b.kind === "arrow" && b.from === a.from && b.to === a.to && b.nth === a.nth;
		case "row":
			return b.kind === "row" && b.nth === a.nth;
		case "cell":
			return b.kind === "cell" && b.row === a.row && b.column === a.column;
	}
};

/** The pins on `part`, in their numbers' order. */
export const pinsOn = (pins: ReadonlyArray<PartPin>, part: Part): ReadonlyArray<PartPin> =>
	pins.filter((pin) => samePart(pin.part, part));

/** A press kept from the part under the pin, which would take it as its own. */
const kept = (event: MouseEvent | PointerEvent) => {
	event.stopPropagation();
};

/** One pin: a 24px circle with the note's number, 14px and bold, white for the person's own. */
export function NotePin({
	pin,
	onPress,
}: {
	readonly pin: Pin;
	readonly onPress: (id: string) => void;
}) {
	return (
		<button
			type="button"
			aria-label={`Comment ${pin.number}`}
			onPointerDown={kept}
			onMouseDown={kept}
			onDoubleClick={kept}
			onClick={(event) => {
				event.stopPropagation();
				onPress(pin.id);
			}}
			className={`nodrag nopan pointer-events-auto flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[14px] leading-5 font-bold shadow-[0_2px_8px_#00000066] outline-none focus-visible:ring-2 focus-visible:ring-[#F5F5F5] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0B0D] ${personTone(
				pin.mine,
			)}`}
		>
			{pin.number}
		</button>
	);
}

/** The pins on one part, side by side. Nothing where it has none. */
export function NotePins({
	pins,
	onPress,
	className = "",
	style,
}: {
	readonly pins: ReadonlyArray<Pin>;
	readonly onPress: (id: string) => void;
	readonly className?: string;
	readonly style?: CSSProperties;
}) {
	if (pins.length === 0) {
		return null;
	}

	return (
		<span {...{ [OURS]: "" }} className={`flex items-center gap-1 ${className}`} style={style}>
			{pins.map((pin) => (
				<NotePin key={pin.id} pin={pin} onPress={onPress} />
			))}
		</span>
	);
}

/** What a family's parts read of the notes' pins: each part's, and what a press does. */
export interface Pinned {
	readonly pins: ReadonlyArray<PartPin>;
	readonly onPress: (id: string) => void;
}

const unpinned = () => {};

const NONE: Pinned = { pins: [], onPress: unpinned };

/** The pins a stage's parts draw, where diagram mode gives any. */
const PinsContext = createContext<Pinned>(NONE);

/**
 * The pins a stage's parts read (`usePins`), the same while they say the same, with a press that
 * runs the latest `onPress`: each part's pins are drawn again only when they change, not with every
 * edit drawn around them.
 */
export function PinsProvider({
	pins,
	onPress = unpinned,
	children,
}: {
	readonly pins: ReadonlyArray<PartPin>;
	readonly onPress?: ((id: string) => void) | undefined;
	readonly children: ReactNode;
}) {
	const key = JSON.stringify(pins);
	const [kept, keep] = useState({ key, pins });

	if (kept.key !== key) {
		keep({ key, pins });
	}

	const pressing = useRef(onPress);
	useLayoutEffect(() => {
		pressing.current = onPress;
	});

	const press = useCallback((id: string) => pressing.current(id), []);
	const value = useMemo(() => ({ pins: kept.pins, onPress: press }), [kept, press]);

	return <PinsContext value={value}>{children}</PinsContext>;
}

/** The pins on `part`, and what a press does, where a part reads them. */
export const usePins = (part: Part): Pinned => {
	const { pins, onPress } = use(PinsContext);

	return { pins: pinsOn(pins, part), onPress };
};
