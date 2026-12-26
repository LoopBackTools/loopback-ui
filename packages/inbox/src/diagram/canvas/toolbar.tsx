import { Tooltip } from "@cloudflare/kumo";
import { ChatCircle, Copy, PencilSimple, SelectionSlash, Trash } from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";
import { useViewportStore } from "@xyflow/react";
import { createContext, use } from "react";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { NotePins, usePins } from "../pins.tsx";
import type { Part } from "../statements.ts";
import type { Rect } from "./layout.ts";
import { OURS } from "../../sight.ts";

/**
 * The toolbar on a selected part (spec §7.3, d1, d5): on a box, Edit, Duplicate and Delete; on a
 * group, Edit, Ungroup and Delete; on an arrow, Edit label and Delete. Comment follows a divider
 * where the canvas is given a way to comment, and nowhere else, so no button does nothing. One row,
 * on `#26272DEB` at radius 10, on a desktop and a phone alike.
 */

export interface ToolbarProps {
	readonly part: Part;
	readonly onEdit: () => void;
	readonly onDuplicate: () => void;
	readonly onUngroup: () => void;
	readonly onDelete: () => void;
	/** Opens the composer for a note on the part; without it, the toolbar has no Comment. */
	readonly onComment?: ((part: Part) => void) | undefined;
}

/** What a screen reader calls each toolbar. */
const NAMES = new Map([
	["box", "Box tools"],
	["group", "Group tools"],
	["arrow", "Arrow tools"],
]);

/** A button's press, kept from the part under it, which would take it as a click on itself. */
const only =
	(action: () => void) =>
	(event: MouseEvent<HTMLButtonElement>): void => {
		event.stopPropagation();
		action();
	};

function ToolButton({
	name,
	icon: Glyph,
	onPress,
	children,
}: {
	readonly name: string;
	readonly icon: Icon;
	readonly onPress: () => void;
	readonly children?: ReactNode;
}) {
	return (
		<Tooltip
			side="top"
			delay={150}
			content={<span className="text-[14px] leading-5 font-medium">{name}</span>}
			render={
				<button
					type="button"
					aria-label={name}
					onClick={only(onPress)}
					className={`flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md text-(--loopback-body) transition-colors hover:bg-[#FFFFFF14] hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-[#F5F5F5] ${
						children === undefined ? "w-8" : "px-2"
					}`}
				/>
			}
		>
			<Glyph size={16} />
			{children}
		</Tooltip>
	);
}

/** A part's toolbar: its actions, then Comment after a divider where there is a way to comment. */
export function PartToolbar({
	part,
	onEdit,
	onDuplicate,
	onUngroup,
	onDelete,
	onComment,
}: ToolbarProps) {
	const actions =
		part.kind === "arrow" ? (
			<>
				<ToolButton name="Edit label" icon={PencilSimple} onPress={onEdit} />
				<ToolButton name="Delete" icon={Trash} onPress={onDelete} />
			</>
		) : (
			<>
				<ToolButton name="Edit" icon={PencilSimple} onPress={onEdit} />
				{part.kind === "group" ? (
					<ToolButton name="Ungroup" icon={SelectionSlash} onPress={onUngroup} />
				) : (
					<ToolButton name="Duplicate" icon={Copy} onPress={onDuplicate} />
				)}
				<ToolButton name="Delete" icon={Trash} onPress={onDelete} />
			</>
		);

	return (
		<div
			{...{ [OURS]: "" }}
			role="toolbar"
			aria-label={NAMES.get(part.kind) ?? "Tools"}
			aria-orientation="horizontal"
			className="nodrag nopan nowheel flex h-10 w-max items-center gap-0.5 rounded-[10px] border border-[#FFFFFF1F] bg-[#26272DEB] p-1 whitespace-nowrap shadow-[0_8px_24px_#00000066]"
		>
			{actions}
			{onComment === undefined ? null : (
				<>
					<span
						role="separator"
						aria-orientation="vertical"
						className="mx-1 h-5 w-px shrink-0 bg-[#FFFFFF24]"
					/>
					<ToolButton name="Comment" icon={ChatCircle} onPress={() => onComment(part)}>
						<span className="text-[14px] leading-5 font-medium">Comment</span>
					</ToolButton>
				</>
			)}
		</div>
	);
}

/** What a part's toolbar does, by the part: what the canvas gives every toolbar it draws. */
export interface PartActions {
	readonly edit: (part: Part) => void;
	readonly duplicate: (part: Part) => void;
	readonly ungroup: (part: Part) => void;
	readonly remove: (part: Part) => void;
	/** One of a box's handles is taken hold of (design §7). */
	readonly resizeStart: (part: Part) => void;
	/**
	 * The box as its handle has it now: its size, and its place in its group as that was drawn when the
	 * handle was taken hold of, as React Flow gives them. It is shown at once.
	 */
	readonly resize: (part: Part, rect: Rect) => void;
	/** The handle is let go, or taken away: the box keeps the size it has. */
	readonly resizeEnd: () => void;
	readonly comment?: ((part: Part) => void) | undefined;
}

/**
 * What the canvas tells its boxes, frames and arrows of editing: whether the person may edit, where
 * an arrow is dragged from, which part's toolbar shows, which part's editor is open and which arrow
 * the keyboard is on (by React Flow id), the editor itself, and what each toolbar's buttons do.
 */
export interface Editing {
	readonly editable: boolean;
	/** Where a line is dragged from: a box's dots (Select), anywhere on it (Connect), or nowhere. */
	readonly arrowsFrom: "dots" | "anywhere" | undefined;
	readonly toolbar: string | undefined;
	readonly editing: string | undefined;
	readonly editor: ReactNode;
	readonly ringed: string | undefined;
	readonly actions: PartActions | undefined;
}

export const EditingContext = createContext<Editing>({
	editable: false,
	arrowsFrom: undefined,
	toolbar: undefined,
	editing: undefined,
	editor: null,
	ringed: undefined,
	actions: undefined,
});

/** What the canvas says of editing, where a part reads it. */
export const useEditing = (): Editing => use(EditingContext);

/** The view's zoom, to keep what floats over a part at its own size whatever the zoom. */
const useZoom = (): number => useViewportStore((state) => state.transform[2]);

/**
 * The notes' pins on an arrow (d1): right of its label's pill, or where it has no label, at its
 * middle, at their own size whatever the zoom.
 */
export function ArrowPins({
	part,
	at,
}: {
	readonly part: Part;
	/** Its label's middle, on the canvas, where it has no label: the pins sit there. */
	readonly at?: { readonly x: number; readonly y: number };
}) {
	const { pins, onPress } = usePins(part);
	const zoom = useZoom();

	if (pins.length === 0) {
		return null;
	}

	return (
		<span
			className="nodrag nopan pointer-events-auto absolute"
			style={
				at === undefined
					? {
							left: "100%",
							top: "50%",
							transform: `translate(6px, -50%) scale(${1 / zoom})`,
							transformOrigin: "left center",
						}
					: {
							left: 0,
							top: 0,
							transform: `translate(${at.x}px, ${at.y}px) scale(${1 / zoom}) translate(-50%, -50%)`,
							transformOrigin: "0 0",
							zIndex: 1001,
						}
			}
		>
			<NotePins pins={pins} onPress={onPress} />
		</span>
	);
}

/**
 * What floats over a part: its toolbar above it (d1) and its editor under it, at their own size
 * whatever the zoom. A box's and a frame's sit at its left edge, inside it, so they come next in
 * the tab order after it; an arrow's sit over and under its label. A box's and a frame's notes'
 * pins sit on its top right corner (d1).
 */
export function PartChrome({
	id,
	part,
	arrow,
}: {
	/** The part's React Flow id. */
	readonly id: string;
	readonly part: Part;
	/** An arrow's label's middle and height, on the canvas, where an arrow's toolbar and editor go. */
	readonly arrow?: { readonly x: number; readonly y: number; readonly high: number };
}) {
	const { toolbar, editing, editor, actions } = useEditing();
	const { pins, onPress } = usePins(part);
	const zoom = useZoom();
	const tools = toolbar === id && actions !== undefined;
	const editorHere = editing === id && editor !== null;
	const scale = 1 / zoom;
	// Clear of the label, however many lines it goes over.
	const past = Math.max(20, ((arrow?.high ?? 0) * zoom) / 2 + 8);

	const pinned =
		arrow === undefined && pins.length > 0 ? (
			<span
				className="nodrag nopan absolute top-0 right-0 z-10"
				style={{ transform: `translate(50%, -50%) scale(${scale})` }}
			>
				<NotePins pins={pins} onPress={onPress} />
			</span>
		) : null;

	if (!tools && !editorHere) {
		return pinned;
	}

	const above: CSSProperties =
		arrow === undefined
			? { transform: `scale(${scale})`, transformOrigin: "bottom left" }
			: {
					transform: `translate(${arrow.x}px, ${arrow.y}px) scale(${scale}) translate(-50%, calc(-100% - ${past}px))`,
					transformOrigin: "0 0",
				};

	const below: CSSProperties =
		arrow === undefined
			? { transform: `scale(${scale})`, transformOrigin: "top left" }
			: {
					transform: `translate(${arrow.x}px, ${arrow.y}px) scale(${scale}) translate(-50%, ${past}px)`,
					transformOrigin: "0 0",
				};

	return (
		<>
			{pinned}
			{tools ? (
				<div
					className={
						arrow === undefined
							? "nodrag nopan absolute bottom-full left-0 z-10 pb-2"
							: "nodrag nopan pointer-events-auto absolute top-0 left-0 z-[1002]"
					}
					style={above}
				>
					<PartToolbar
						part={part}
						onEdit={() => actions.edit(part)}
						onDuplicate={() => actions.duplicate(part)}
						onUngroup={() => actions.ungroup(part)}
						onDelete={() => actions.remove(part)}
						onComment={actions.comment}
					/>
				</div>
			) : null}
			{editorHere ? (
				<div
					className={
						arrow === undefined
							? "nodrag nopan absolute top-full left-0 z-10 pt-4"
							: "nodrag nopan pointer-events-auto absolute top-0 left-0 z-[1002]"
					}
					style={below}
				>
					{editor}
				</div>
			) : null}
		</>
	);
}
