import { DropdownMenu, Tooltip } from "@cloudflare/kumo";
import {
	ArrowsHorizontal,
	ArrowUUpLeft,
	ArrowUUpRight,
	Article,
	BoundingBox,
	CalendarPlus,
	CornersOut,
	Cursor,
	Hand,
	LineSegment,
	Minus,
	NotePencil,
	Plus,
	PlusSquare,
	TextT,
	UserPlus,
} from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";
import { Fragment, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { RailDivider, railItem } from "../list.tsx";
import { RAIL_SHORTCUTS, TOOL_KEYS } from "./canvas/keys.ts";
import { OutlineIcon } from "./canvas/outline-icon.tsx";
import { OFFERED } from "./canvas/outlines.ts";
import type { Family } from "./types.ts";

/** What the person is doing on the stage: one tool is in use at a time, Select until they pick another. */
export type Tool =
	| "select"
	| "pan"
	| "box"
	| "connect"
	| "text"
	| "group"
	| "participant"
	| "message"
	| "note"
	| "task";

/** A tool as the rail draws it: its name, its icon, and whether using it changes the diagram. */
interface ToolSpec {
	readonly tool: Tool;
	readonly name: string;
	readonly icon: Icon;
	readonly edits: boolean;
}

const SELECT: ToolSpec = { tool: "select", name: "Select", icon: Cursor, edits: false };
const PAN: ToolSpec = { tool: "pan", name: "Pan", icon: Hand, edits: false };

/**
 * Each family's tools, in the groups the rail sets apart (spec §7.3 to §7.6): how the person moves
 * about the stage, then what they add or change. Every family's rail then has Source, Undo and Redo,
 * and the view tools at its foot. A family whose source is its only editor (§2.5) moves about as a
 * chart does.
 */
export const TOOLS: Readonly<Record<Family, ReadonlyArray<ReadonlyArray<ToolSpec>>>> = {
	canvas: [
		[SELECT, PAN],
		[
			{ tool: "box", name: "Add a box", icon: PlusSquare, edits: true },
			{ tool: "connect", name: "Connect", icon: LineSegment, edits: true },
			{ tool: "text", name: "Text", icon: TextT, edits: true },
			{ tool: "group", name: "Group", icon: BoundingBox, edits: true },
		],
	],
	sequence: [
		[SELECT, PAN],
		[
			{ tool: "participant", name: "Add a participant", icon: UserPlus, edits: true },
			{ tool: "message", name: "Add a message", icon: ArrowsHorizontal, edits: true },
			{ tool: "note", name: "Add a note", icon: NotePencil, edits: true },
		],
	],
	gantt: [[SELECT, PAN], [{ tool: "task", name: "Add a task", icon: CalendarPlus, edits: true }]],
	chart: [[SELECT]],
	source: [[SELECT]],
};

/** How the view tools move the drawing: a step in or out, back to 100%, or to fit the stage. */
export type Zoom = "in" | "out" | "reset" | "fit";

/** The levels Zoom in and Zoom out step through: 50% to 200% (spec §7.3). */
export const ZOOM_LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export interface RailProps {
	/** Whether it lies across, in rows as wide as they fit, where a narrow window has it under the stage. */
	readonly across?: boolean;
	/** The diagram's family, once Mermaid has said its type; until then, the tools every family has. */
	readonly family: Family | undefined;
	/**
	 * Why the person can't change the diagram, which each editing tool says, greyed: `null` while
	 * they can.
	 */
	readonly readOnly: string | null;
	/**
	 * Why the drawing's own tools can't be used while the source can still be typed in, which each
	 * says, greyed: the source doesn't parse. Undo and Redo stay, as a way back to one that does.
	 * `null` while they can be used.
	 */
	readonly held: string | null;
	/** Why Group can't be used, where the diagram's type has no groups (er): `null` where it has. */
	readonly noGroups?: string | null;
	readonly tool: Tool;
	readonly onTool: (tool: Tool) => void;
	/** Whether the source panel is open. */
	readonly source: boolean;
	readonly onSource: () => void;
	/** Undoes the person's last step, or `null` while they have none. */
	readonly onUndo: (() => void) | null;
	readonly onRedo: (() => void) | null;
	/** The zoom the drawing is at, 1 for 100%. */
	readonly zoom: number;
	readonly onZoom: (to: Zoom) => void;
	readonly phone: boolean;
	/**
	 * The outline Add a box adds a box in, by its short name (`canvas/outlines.ts`), where the
	 * diagram's boxes have outlines to choose: a flowchart's. With `onOutline`, the rail offers the
	 * choice under Add a box; without, it offers none.
	 */
	readonly outline?: string | undefined;
	/** Hears the outline the person chose for the boxes they add, by its short name. */
	readonly onOutline?: ((outline: string) => void) | undefined;
}

/** A button that does nothing now: its icon fades and not the button, whose focus ring stays clear. */
const GREYED =
	"relative flex shrink-0 cursor-default items-center justify-center rounded-xl text-(--loopback-body) *:opacity-40";

/** The menu of outlines' popup and its items, as the inbox's other menus set theirs. */
const MENU =
	"flex max-h-[min(480px,var(--available-height))] w-[248px] flex-col overflow-y-auto rounded-[14px] border border-(--loopback-menu-edge,#ffffff26) bg-(--loopback-menu,#26272d) p-2 text-kumo-default shadow-[0_16px_48px_#00000099] ring-0 outline-none";

const MENU_ITEM =
	"flex h-9 shrink-0 cursor-pointer items-center gap-3 rounded-lg px-2.5 text-[14px] leading-5 text-kumo-default focus-visible:outline-solid data-[checked]:bg-(--loopback-row-on,#ffffff1f) data-[highlighted]:bg-(--loopback-row-hover,#ffffff14)";

/**
 * The outline Add a box adds a box in: a rail button showing its small silhouette, which opens the
 * outlines the canvas offers, each its silhouette and its name, its purpose its title. Choosing one
 * takes up Add a box with it. Greyed, and saying why, while the person can't add.
 */
function OutlineButton({
	outline,
	onOutline,
	onAdd,
	phone,
	greyed,
	why,
}: {
	readonly outline: string;
	readonly onOutline: (outline: string) => void;
	readonly onAdd: () => void;
	readonly phone: boolean;
	readonly greyed: boolean;
	readonly why: { readonly id: string; readonly words: string } | undefined;
}) {
	const chosen = OFFERED.find((each) => each.id === outline) ?? OFFERED[0];
	const size = phone ? "size-11" : "h-11 w-12";

	if (chosen === undefined) {
		return null;
	}

	const name = `Box outline: ${chosen.name}`;

	if (greyed) {
		return (
			<button
				type="button"
				aria-label={name}
				aria-disabled
				{...(why === undefined ? {} : { "aria-describedby": why.id })}
				className={`${GREYED} ${size}`}
			>
				<OutlineIcon outline={chosen} />
			</button>
		);
	}

	return (
		<DropdownMenu>
			<DropdownMenu.Trigger>
				<button
					type="button"
					aria-label={name}
					title={chosen.purpose}
					className={`${railItem(false)} ${size}`}
				>
					<OutlineIcon outline={chosen} />
				</button>
			</DropdownMenu.Trigger>
			<DropdownMenu.Portal>
				<DropdownMenu.Positioner side="left" align="start" sideOffset={12} className="z-50">
					<DropdownMenu.Popup className={MENU}>
						<DropdownMenu.Group>
							<DropdownMenu.Label className="px-2.5 pt-1 pb-1.5 text-[14px] leading-5 font-semibold text-kumo-subtle">
								Box outline
							</DropdownMenu.Label>
							<DropdownMenu.RadioGroup
								value={chosen.id}
								onValueChange={(value: string) => {
									onOutline(value);
									onAdd();
								}}
							>
								{OFFERED.map((each) => (
									<DropdownMenu.RadioItem
										key={each.id}
										value={each.id}
										aria-label={each.name}
										title={each.purpose}
										className={MENU_ITEM}
									>
										<OutlineIcon outline={each} />
										<span>{each.name}</span>
									</DropdownMenu.RadioItem>
								))}
							</DropdownMenu.RadioGroup>
						</DropdownMenu.Group>
					</DropdownMenu.Popup>
				</DropdownMenu.Positioner>
			</DropdownMenu.Portal>
		</DropdownMenu>
	);
}

/** A rail's button: 48×44 on a wide screen, as board 1's rail sets them; 44×44, a thumb's, on a phone. */
function RailButton({
	name,
	phone,
	on,
	greyed,
	why,
	keys,
	onClick,
	children,
}: {
	readonly name: string;
	readonly phone: boolean;
	/** Its key, as `aria-keyshortcuts` says it (spec §7.3's table). */
	readonly keys?: string | undefined;
	/** Whether it is a switch, and on: the tool in use, or the source panel open. */
	readonly on?: boolean;
	/** Whether it does nothing now. */
	readonly greyed: boolean;
	/** Why it is greyed, where it says: the words, and the id of the element holding them. */
	readonly why?: { readonly id: string; readonly words: string } | undefined;
	readonly onClick: () => void;
	readonly children: ReactNode;
}) {
	const size = phone ? "size-11" : "h-11 w-12";

	return (
		<Tooltip
			side="left"
			delay={150}
			content={
				<span className="flex max-w-72 flex-col gap-0.5 py-0.5 text-[14px] leading-5">
					<span className="font-semibold">{name}</span>
					{greyed && why !== undefined ? (
						<span className="[color:color-mix(in_srgb,currentColor_75%,transparent)]">
							{why.words}
						</span>
					) : null}
				</span>
			}
			render={
				<button
					type="button"
					aria-label={name}
					{...(keys === undefined ? {} : { "aria-keyshortcuts": keys })}
					{...(on === undefined ? {} : { "aria-pressed": on })}
					{...(greyed ? { "aria-disabled": true } : {})}
					{...(greyed && why !== undefined ? { "aria-describedby": why.id } : {})}
					onClick={greyed ? undefined : onClick}
					className={greyed ? `${GREYED} ${size}` : `${railItem(on === true)} ${size}`}
				/>
			}
		>
			{children}
		</Tooltip>
	);
}

/** The size every phone rail's button and the room between them come to, in pixels. */
const PHONE = { button: 44, gap: 4, divider: 9, padding: 12 } as const;

/**
 * How tall a phone's rail of `groups` is in `columns`: its padding, each group's rows of buttons
 * and the gaps between them, and a divider between each two groups.
 */
const phoneHeight = (groups: ReadonlyArray<number>, columns: 1 | 2): number =>
	PHONE.padding +
	groups.reduce((sum, count) => {
		const rows = Math.ceil(count / columns);

		return sum + rows * PHONE.button + (rows - 1) * PHONE.gap;
	}, 0) +
	(groups.length - 1) * PHONE.divider;

/**
 * How many columns a phone's rail takes: one where every tool fits in the room it has, else two,
 * so every tool is on screen without scrolling (d5). The room is its holder's height, between the
 * card and the dock; until it is laid out, two.
 */
const useColumns = (
	rail: RefObject<HTMLDivElement | null>,
	groups: ReadonlyArray<number>,
	phone: boolean,
): 1 | 2 => {
	const [room, setRoom] = useState(0);
	useLayoutEffect(() => {
		const holder = rail.current?.parentElement;

		if (!phone || holder === null || holder === undefined) {
			return undefined;
		}

		const measure = () => setRoom(holder.clientHeight);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(holder);

		return () => observer.disconnect();
	}, [rail, phone]);

	return room >= phoneHeight(groups, 1) ? 1 : 2;
};

/**
 * Diagram mode's tools, on the right of the stage: the list's rail mirrored (`AskRail`), a card 72
 * wide, 12 from the stage's edges. On a phone, between the ask's card and the dock, with buttons a
 * thumb's size, in one column (56 wide) where the family's tools fit, else two (104 wide).
 *
 * From the top: how the person moves about (Select, and Pan where the stage pans), the family's
 * editing tools (a flowchart's Add a box with the outline it adds in under it), Source, Undo and Redo; at the foot, the view tools: Zoom in, the zoom level (100%
 * again), Zoom out and Fit. While the person can't change the diagram, each editing tool, Undo and
 * Redo among them, is greyed and says why (`readOnly`); the rest still work, as what can't be
 * changed can still be looked at, and the source read. While the source doesn't parse, the drawing's
 * own tools are greyed and say so (`held`), and Undo and Redo stay.
 */
export function DiagramRail({
	family,
	readOnly,
	held,
	noGroups = null,
	tool,
	onTool,
	source,
	onSource,
	onUndo,
	onRedo,
	zoom,
	onZoom,
	phone,
	across = false,
	outline,
	onOutline,
}: RailProps) {
	const rail = useRef<HTMLDivElement>(null);
	const why = useId();
	const whyGroups = useId();
	const tools = TOOLS[family ?? "source"];
	const greyed = readOnly !== null;
	const stopped = readOnly ?? held;
	const whyOf = stopped === null ? undefined : { id: why, words: stopped };

	const tooled = tools.map((group) =>
		group.flatMap((each) => {
			const ToolIcon = each.icon;
			const groupless = each.tool === "group" && stopped === null && noGroups !== null;

			// Add a box's outline goes under it, where the host takes one.
			const outlined =
				each.tool === "box" && outline !== undefined && onOutline !== undefined ? (
					<OutlineButton
						key="outline"
						outline={outline}
						onOutline={onOutline}
						onAdd={() => onTool("box")}
						phone={phone}
						greyed={stopped !== null}
						why={whyOf}
					/>
				) : null;

			return [
				<RailButton
					key={each.tool}
					name={each.name}
					phone={phone}
					keys={TOOL_KEYS.get(each.tool)}
					on={tool === each.tool}
					greyed={each.edits && (stopped !== null || groupless)}
					why={groupless ? { id: whyGroups, words: noGroups } : whyOf}
					onClick={() => onTool(each.tool)}
				>
					<ToolIcon size={20} weight={each.tool === "select" ? "fill" : "regular"} />
				</RailButton>,
				...(outlined === null ? [] : [outlined]),
			];
		}),
	);

	const histories = [
		<RailButton
			key="undo"
			name="Undo"
			phone={phone}
			keys={RAIL_SHORTCUTS.undo}
			greyed={greyed || onUndo === null}
			why={greyed ? whyOf : undefined}
			onClick={() => onUndo?.()}
		>
			<ArrowUUpLeft size={20} />
		</RailButton>,
		<RailButton
			key="redo"
			name="Redo"
			phone={phone}
			keys={RAIL_SHORTCUTS.redo}
			greyed={greyed || onRedo === null}
			why={greyed ? whyOf : undefined}
			onClick={() => onRedo?.()}
		>
			<ArrowUUpRight size={20} />
		</RailButton>,
	];

	const views = [
		<RailButton
			key="in"
			name="Zoom in"
			phone={phone}
			keys={RAIL_SHORTCUTS.in}
			greyed={false}
			onClick={() => onZoom("in")}
		>
			<Plus size={20} />
		</RailButton>,
		<RailButton
			key="level"
			name="Zoom to 100%"
			phone={phone}
			keys={RAIL_SHORTCUTS.reset}
			greyed={false}
			onClick={() => onZoom("reset")}
		>
			<span className="text-[14px] leading-5 font-semibold tabular-nums">
				{Math.round(zoom * 100)}%
			</span>
		</RailButton>,
		<RailButton
			key="out"
			name="Zoom out"
			phone={phone}
			keys={RAIL_SHORTCUTS.out}
			greyed={false}
			onClick={() => onZoom("out")}
		>
			<Minus size={20} />
		</RailButton>,
		<RailButton
			key="fit"
			name="Fit"
			phone={phone}
			keys={RAIL_SHORTCUTS.fit}
			greyed={false}
			onClick={() => onZoom("fit")}
		>
			<CornersOut size={20} />
		</RailButton>,
	];

	const sourceButton = (
		<RailButton
			key="source"
			name="Source"
			phone={phone}
			keys={RAIL_SHORTCUTS.source}
			on={source}
			greyed={false}
			onClick={onSource}
		>
			<Article size={20} />
		</RailButton>
	);

	const groups: ReadonlyArray<{
		readonly key: string;
		readonly buttons: ReadonlyArray<ReactNode>;
	}> = [
		...tooled.map((buttons, index) => ({ key: `tools-${index}`, buttons })),
		{ key: "source", buttons: [sourceButton] },
		{ key: "history", buttons: histories },
		{ key: "view", buttons: views },
	];

	const columns = useColumns(
		rail,
		groups.map((group) => group.buttons.length),
		phone,
	);

	const groupClass = across
		? "contents"
		: phone && columns === 2
			? "grid grid-cols-2 gap-1"
			: "flex flex-col gap-1";

	return (
		<div
			ref={rail}
			role="toolbar"
			aria-label="Diagram tools"
			aria-orientation={across ? "horizontal" : "vertical"}
			className={
				across
					? "surface-card flex w-full flex-wrap justify-center gap-1 p-1.5"
					: phone
						? // Its buttons just fill it, so a scroll bar that takes room would cut them.
							`surface-card flex max-h-full flex-col items-center overflow-y-auto p-1.5 [scrollbar-width:none] ${
								columns === 2 ? "w-[104px]" : "w-14"
							}`
						: "surface-card flex h-full w-[72px] flex-col items-center px-3 py-3"
			}
		>
			{groups.map((group, index) => (
				<Fragment key={group.key}>
					{index === 0 || across ? null : group.key === "view" && !phone ? (
						// The view tools sit at the rail's foot.
						<div aria-hidden className="min-h-2 flex-1" />
					) : (
						<RailDivider />
					)}
					<div className={groupClass}>{group.buttons}</div>
				</Fragment>
			))}
			{stopped === null ? null : (
				<span id={why} hidden>
					{stopped}
				</span>
			)}
			{noGroups === null ? null : (
				<span id={whyGroups} hidden>
					{noGroups}
				</span>
			)}
		</div>
	);
}
