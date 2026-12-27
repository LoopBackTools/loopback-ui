import { ChatCircle, Copy, DotsSixVertical, PencilSimple, Trash } from "@phosphor-icons/react";
import {
	useCallback,
	useEffect,
	useEffectEvent,
	useId,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent, ReactNode, Ref, RefObject } from "react";
import { LOADING, OURS } from "../../marks.ts";
import { Characters, markedText } from "../../unseen.tsx";
import { aloud, heard, SILENT } from "../aloud.ts";
import type { Aloud } from "../aloud.ts";
import { HELD } from "../canvas/edits.ts";
import type { Insets } from "../canvas/view.tsx";
import { editFailed } from "../failed.ts";
import { read } from "../mermaid.ts";
import type { GanttModel, GanttTask } from "../model.ts";
import { newTaskId, patch } from "../patch.ts";
import { NotePins, pinsOn } from "../pins.tsx";
import type { PartPin } from "../pins.tsx";
import type { GanttEdit } from "../patch.ts";
import { said as named } from "../patch/text.ts";
import { colorOf, NOTICE_MS, UNKNOWN_WORDS, useWho } from "../presence.tsx";
import type { Who } from "../room.ts";
import { ZOOM_LEVELS } from "../rail.tsx";
import type { Tool, Zoom } from "../rail.tsx";
import { statementMap, statementsOf } from "../statements.ts";
import type { Part, StatementMap } from "../statements.ts";
import type { Author, WorkingDocument } from "../working.ts";
import {
	dropped,
	endDropped,
	endStepped,
	ganttKeyOf,
	movable,
	rowKeysOf,
	rowMoved,
	sectionIn,
	startMoved,
	taskIn,
} from "./keys.ts";
import type { Found, Placing, RowKeys } from "./keys.ts";
import {
	afterWords,
	axisOf,
	AXIS,
	hairlinesOf,
	isoOf,
	LINE,
	linesOf,
	NAMES,
	PHONE_NAMES,
	spanOf,
	taskWords,
	timeOf,
	UNIT_WIDTH,
	unitMs,
} from "./layout.ts";
import type { Axis, Line } from "./layout.ts";

/**
 * The gantt editor (spec §7.5, board d3): a card on the stage with the axis of days across its top,
 * headed by the months it runs over; each section's heading and its tasks a line each, the names in a
 * column pinned at the left; each task's bar from Mermaid's own dates, a milestone as a diamond, a
 * hairline from the end of a task to the start of the one after it, and the days the chart excludes
 * shaded.
 *
 * The person drags a bar whose start is a date to move it in whole days, its length kept; a bar's end
 * to change its length, or its end date, as the source gives it; a row by its grip, into another
 * section where it is dropped. They edit a task's or a section's name in place, add a task in a
 * section's empty row, and use the task's toolbar and keys. Each edit is the family's patch of the
 * working source, one step of the one history; the chart is then read again, so its dates are
 * always Mermaid's arithmetic.
 */

/** The chart's model and statement map, for the source they were read from. */
interface Laid {
	readonly source: string;
	readonly model: GanttModel;
	readonly map: StatementMap;
}

/** A source read as a gantt chart, or `undefined` where Mermaid refuses it or it isn't one. */
const laidOf = async (source: string): Promise<Laid | undefined> => {
	const answer = await read(source);

	if (!answer.ok || answer.value.family !== "gantt") {
		return undefined;
	}

	const map = await statementMap(source, answer.type);

	return map.refused === undefined ? { source, model: answer.value, map } : undefined;
};

/**
 * What `source` draws, once Mermaid has read it: `undefined` until then. While a changed source is
 * read, the last one stays; one Mermaid refuses leaves it. `onUnlaid` is told where there is no last
 * one and none will come.
 */
const useLaid = (source: string, onUnlaid: () => void): Laid | undefined => {
	const [laid, setLaid] = useState<Laid | undefined>(undefined);
	const drew = useRef(false);

	useEffect(() => {
		let current = true;

		laidOf(source).then(
			(next) => {
				if (!current) {
					return;
				}

				if (next !== undefined) {
					drew.current = true;
					setLaid(next);
				} else if (!drew.current) {
					onUnlaid();
				}
			},
			() => {
				// Mermaid didn't load. A chart stays as it was, and the next change asks again; with none, this
				// view gives way to the source, until the ask is opened again.
				if (current && !drew.current) {
					onUnlaid();
				}
			},
		);

		return () => {
			current = false;
		};
	}, [source, onUnlaid]);

	return laid;
};

/** The model of the source the agent sent, what each edit is told apart from. */
const useSent = (sent: string | undefined): GanttModel | undefined => {
	const [model, setModel] = useState<{ readonly of: string; readonly model: GanttModel }>();

	useEffect(() => {
		let current = true;

		if (sent === undefined) {
			return undefined;
		}

		laidOf(sent).then(
			(laid) => {
				if (current && laid !== undefined) {
					setModel({ of: sent, model: laid.model });
				}
			},
			() => {},
		);

		return () => {
			current = false;
		};
	}, [sent]);

	return model !== undefined && model.of === sent ? model.model : undefined;
};

/**
 * What someone's edits did to a task, added it, or moved or resized its bar, and who made the last
 * change to its statement: drawn in their colour, the person's white, another's tone, or grey for no
 * one present.
 */
interface Mark {
	readonly how: "added" | "changed";
	readonly author: Author;
}

/** Mermaid's made-up id for a task that gives none: such a task is known by its name. */
const MADE_UP = /^task\d+$/;

const sameTask = (a: GanttTask, b: GanttTask): boolean =>
	MADE_UP.test(a.id) || MADE_UP.test(b.id) ? a.name === b.name : a.id === b.id;

/** A task's start and end as its statement writes them: `after` its tasks, or a date; a length, `until`, or a date. */
const written = (task: GanttTask) => [
	task.startsAfter === undefined ? task.start : `after ${task.startsAfter}`,
	task.duration ?? (task.endsUntil === undefined ? task.end : `until ${task.endsUntil}`),
];

/**
 * Each task the edits since the agent sent the chart added, or whose bar they moved or resized, by
 * who made the last change to its statement. A task whose dates moved only because the one it starts
 * after moved isn't marked: a mark means an edit.
 */
const marksOf = (
	laid: Laid,
	sent: GanttModel,
	authors: ReadonlyArray<{ readonly from: number; readonly to: number; readonly author: Author }>,
): ReadonlyMap<string, Mark> => {
	const was = sent.sections.flatMap((section) => section.tasks);
	const marks = new Map<string, Mark>();

	for (const task of laid.model.sections.flatMap((section) => section.tasks)) {
		const before = was.find((each) => sameTask(each, task));

		const changed = before === undefined ? false : written(before).join() !== written(task).join();

		if (before !== undefined && !changed) {
			continue;
		}

		const statement = statementsOf(laid.map, { kind: "task", id: task.id })[0];

		const author =
			statement === undefined
				? undefined
				: authors.findLast((run) => run.from < statement.to && run.to > statement.from)?.author;

		if (author !== undefined) {
			marks.set(task.id, { how: before === undefined ? "added" : "changed", author });
		}
	}

	return marks;
};

/** What a screen reader is told of an edit of a task, and whose it was: "Sam Rivera changed it." */
const markWords = (how: Mark["how"], by: Who): string => {
	switch (by.kind) {
		case "me":
			return how === "added" ? "You added it." : "You changed it.";
		case "peer":
			return markedText(`${by.name} ${how} it.`);
		case "unknown":
			return `${UNKNOWN_WORDS}.`;
	}
};

/** The person's own marks: white (spec §7.9). */
const WHITE = "var(--loopback-avatar-me)";

/**
 * The least room the names leave the days while they stay in place, in pixels: an upright phone's, 360
 * wide, has just over it.
 */
const LEAST_DAYS = 96;

/** How far a task's tools stand from the middle of its line, above it and under it, in pixels. */
const TOOLS_ABOVE = 14;
const TOOLS_UNDER = 16;

/**
 * A chosen task's tools: above its bar, as d3 draws them, and under it where the axis would cover them.
 * The axis stays at the top as the chart scrolls, so that can be any line, and changes as it does.
 */
function TaskTools({
	chart,
	axis,
	across,
	children,
}: {
	readonly chart: RefObject<HTMLElement | null>;
	readonly axis: RefObject<HTMLElement | null>;
	readonly across: { readonly left: number } | { readonly right: number };
	readonly children: ReactNode;
}) {
	const tools = useRef<HTMLDivElement>(null);
	const [above, setAbove] = useState(true);

	const place = useEffectEvent(() => {
		const line = tools.current?.parentElement?.getBoundingClientRect();
		const covered = axis.current?.getBoundingClientRect().bottom;

		if (tools.current !== null && line !== undefined && covered !== undefined) {
			const middle = (line.top + line.bottom) / 2;
			setAbove(middle - TOOLS_ABOVE - tools.current.offsetHeight >= covered);
		}
	});

	// At each drawing too: the task may have moved to another line.
	useLayoutEffect(() => place());

	useEffect(() => {
		const scrolls = chart.current;
		const placed = () => place();
		scrolls?.addEventListener("scroll", placed, { passive: true });

		return () => scrolls?.removeEventListener("scroll", placed);
	}, [chart]);

	return (
		<div
			ref={tools}
			{...{ [OURS]: "" }}
			role="toolbar"
			aria-label="Task"
			onPointerDown={(event) => event.stopPropagation()}
			className="absolute z-20 flex h-10 items-center gap-0.5 rounded-[10px] bg-[#26272DEB] px-1 shadow-[0_8px_24px_#00000066] ring-1 ring-[#FFFFFF1F]"
			style={{
				...across,
				...(above
					? { bottom: `calc(50% + ${TOOLS_ABOVE}px)` }
					: { top: `calc(50% + ${TOOLS_UNDER}px)` }),
			}}
		>
			{children}
		</div>
	);
}

/** The card's ground, under the names and the axis, so the bars scroll beneath them. */
const GROUND = "#0E0E11";
const GROUND_ON = "#18181B";
const HAIRLINE = "#FFFFFF0F";
const COLUMN_EDGE = "#FFFFFF0A";
const EXCLUDED = "#FFFFFF08";
const DEPENDENCY = "#FFFFFF38";

/** A bar's fill by its tags (d3): `done` grey, `active` brighter, the rest a blue grey. */
const fillOf = (task: GanttTask): string => {
	if (task.tags.includes("active")) {
		return "#768EBE";
	}

	return task.tags.includes("done") ? "#34353A" : "#3E4A61";
};

const CRIT = "#FF6B5E";
const CHOSEN_RING = "#FFFFFF26";

/**
 * A bar's edges, inside out: `crit`'s red; a hairline on a bar that is neither done nor active; the
 * edit's, in the colour of who changed it (`changed`); the selection's faint ring.
 */
const edgesOf = (task: GanttTask, changed: string | undefined, chosen: boolean): string => {
	const crit = task.tags.includes("crit");
	const plain = !task.tags.includes("done") && !task.tags.includes("active");

	return [
		crit ? `inset 0 0 0 1.5px ${CRIT}` : plain ? "inset 0 0 0 1px #FFFFFF1F" : "",
		changed === undefined ? "" : `0 0 0 2px ${changed}`,
		chosen ? `0 0 0 ${changed === undefined ? 3 : 5}px ${CHOSEN_RING}` : "",
	]
		.filter(Boolean)
		.join(", ");
};

/** A drag under way: a bar's body or end, a row by its grip, on the chart it began on, or the chart panned. */
type Dragging =
	| {
			readonly kind: "start" | "end";
			readonly on: GanttModel;
			readonly id: string;
			readonly x: number;
			readonly moved: boolean;
			readonly by: number;
	  }
	| {
			readonly kind: "row";
			readonly on: GanttModel;
			readonly id: string;
			readonly line: number;
			readonly y: number;
			readonly moved: boolean;
			readonly to: number;
	  }
	| {
			readonly kind: "pan";
			readonly x: number;
			readonly y: number;
			readonly left: number;
			readonly top: number;
	  };

/** A name being edited in place: a task's, or a section's, on the chart it was opened on. */
type Naming = { readonly on: GanttModel; readonly name: string } & (
	| { readonly kind: "task"; readonly id: string }
	| { readonly kind: "section"; readonly section: number }
);

/** An edit made on the chart as it is: the edit, or why there is none, which the person is told; or nothing. */
type Made = GanttEdit | { readonly kind: "say"; readonly words: string } | null;

/** What the live region says: an edit, or why one wasn't made, which shows too. */
interface Said extends Aloud {
	readonly refused: boolean;
}

const TOO_LARGE = "That change would make the diagram larger than a review can send.";

/** Said of an edit that someone's changes overtook: again and again, or so that it can't be told whose it was. */
const MOVING = "The diagram kept changing: try that again.";

/** Said of an edit of a task or a section that someone's change took off the chart meanwhile. */
const gone = (name: string | undefined): string =>
	`${named(name ?? "") || "That part"} is no longer in the chart.`;

const nameIn = (model: GanttModel, id: string): string | undefined =>
	model.sections.flatMap((section) => section.tasks).find((task) => task.id === id)?.name;

const capitalised = (words: string): string =>
	words === "" ? words : `${words[0]?.toUpperCase() ?? ""}${words.slice(1)}`;

/** The least and the most the chart zooms its days to, as the rail's levels go. */
const LEAST = ZOOM_LEVELS[0];
const MOST = ZOOM_LEVELS.at(-1) ?? 2;

const clamp = (value: number, least: number, most: number) =>
	Math.min(Math.max(value, least), most);

/** What the rail asks of the chart: a step in or out, back to 100%, or to fit. */
export interface GanttControls {
	readonly zoom: (to: Zoom) => void;
}

export interface GanttViewProps {
	/** The source to draw: the last one Mermaid took. */
	readonly source: string;
	/** The diagram's working document, which every edit goes to: none where nothing can be changed. */
	readonly working: WorkingDocument | undefined;
	/** Whether the person can change the chart now: it is theirs to answer, and its source parses. */
	readonly editable: boolean;
	readonly caption: string | undefined;
	/** Told where nothing is drawn and nothing will be, as when what lays it out didn't load. */
	readonly onUnlaid: () => void;
	/** Whether what is typed doesn't parse: this is its last good drawing, at half opacity. */
	readonly faded: boolean;
	readonly insets: Insets;
	readonly tool: Tool;
	readonly onTool: (tool: Tool) => void;
	readonly selected: ReadonlyArray<Part>;
	readonly onSelect: (parts: ReadonlyArray<Part>) => void;
	/** Hears the zoom as it changes, 1 for 100%. */
	readonly onZoomed: (zoom: number) => void;
	readonly controls: Ref<GanttControls>;
	/** Takes the stage's element: where the diagram mode's keys work. */
	readonly stage: RefObject<HTMLDivElement | null>;
	readonly phone: boolean;
	/** Starts a note on a task: the toolbar's Comment, drawn only where it is given. */
	readonly onComment?: ((part: Part) => void) | undefined;
	/** The notes' pins on tasks, each right of its bar. */
	readonly pins?: ReadonlyArray<PartPin>;
	/** A pin pressed: its note shown. */
	readonly onPin?: (id: string) => void;
}

const UNMEASURED = { width: 0, height: 0 } as const;

const NO_PINS: ReadonlyArray<PartPin> = [];
const unpinned = () => {};

/** A task's row in the chart, by its id. */
const rowIn = (chart: HTMLElement | null, id: string): HTMLElement | undefined =>
	[...(chart?.querySelectorAll<HTMLElement>("[data-task]") ?? [])].find(
		(row) => row.dataset["task"] === id,
	);

const noChange = () => () => {};

/** What is said where the task or the section an edit was begun on isn't there to be edited. */
const lostWords = (lost: "gone" | "untold", name: string | undefined): string =>
	lost === "gone" ? gone(name) : MOVING;

/** The name being edited, on the chart as it is `now`. */
const namingIn = (naming: Naming, now: GanttModel): Found<Naming> => {
	if (naming.kind === "task") {
		const found = taskIn(naming.on, now, naming.id);

		return found.now === undefined ? found : { now: { ...naming, on: now, id: found.now.id } };
	}

	const found = sectionIn(naming.on, now, naming.section);

	return found.now === undefined ? found : { now: { ...naming, on: now, section: found.now } };
};

/**
 * A gantt chart, drawn from Mermaid's own dates and edited on them (spec §7.5). It opens fitted to
 * the room the floating parts leave, never above 100%, its days zoomed and its words at 14px; on a
 * phone its names are 120 wide and the axis scrolls sideways.
 */
export function GanttView({
	source,
	working,
	editable: allowed,
	caption,
	faded,
	onUnlaid,
	insets,
	tool,
	onTool,
	selected,
	onSelect,
	onZoomed,
	controls,
	stage: stageRef,
	phone,
	onComment,
	pins = NO_PINS,
	onPin = unpinned,
}: GanttViewProps) {
	const live = useSyncExternalStore(
		useCallback((changed: () => void) => working?.subscribe(changed) ?? noChange(), [working]),
		() => working?.source() ?? source,
	);

	// The source the person's own last edit left: drawn at once, without waiting for typing to settle.
	const [mine, setMine] = useState<string | undefined>(undefined);
	const laid = useLaid(mine !== undefined && mine === live ? mine : source, onUnlaid);
	const sent = useSent(working?.sent);
	const editable = allowed && working !== undefined;
	const names = phone ? PHONE_NAMES : NAMES;
	const [zoom, setZoom] = useState(1);
	const scale = UNIT_WIDTH * zoom;
	const adding = editable && tool === "task";

	const [stage, setStage] = useState<{ readonly width: number; readonly height: number }>(
		UNMEASURED,
	);

	// The names stay at the left as the days scroll by under them, for as long as that leaves the days
	// their least room. On a window narrower still, they scroll along: next to nowhere would be left to
	// see the days.
	const pinsNames = stage.width - insets.left - insets.right - names >= LEAST_DAYS;
	const nameCell = `${pinsNames ? "sticky left-0" : "relative"} z-10 flex shrink-0 items-center border-r border-[#FFFFFF14]`;

	const [dragging, setDraggingState] = useState<Dragging | null>(null);
	// The drag as the pointer last left it, for the next pointer event, which may come before a draw.
	const draggingNow = useRef<Dragging | null>(null);

	const setDragging = useCallback((next: Dragging | null) => {
		draggingNow.current = next;
		setDraggingState(next);
	}, []);

	// A drag let go, drawn where it was let go until the chart is read again: while what is drawn is
	// the chart it was let go on.
	const [settling, setSettling] = useState<{
		readonly drag: Dragging;
		readonly on: Laid | undefined;
	} | null>(null);

	const [hovered, setHovered] = useState<string | null>(null);
	const [naming, setNaming] = useState<Naming | null>(null);
	const [keys, setKeys] = useState<RowKeys | undefined>(undefined);

	if (laid !== undefined && keys?.model !== laid.model) {
		setKeys(rowKeysOf(keys, laid.model));
	}

	const [said, setSaid] = useState<Said>({ ...SILENT, refused: false });

	// Who each author is in the room: what their marks are drawn in.
	const who = useWho();

	const [marked, setMarked] = useState<{
		readonly of: Laid | undefined;
		readonly marks: ReadonlyMap<string, Mark>;
	}>({ of: undefined, marks: new Map() });

	const scroller = useRef<HTMLDivElement>(null);
	const axisLine = useRef<HTMLDivElement>(null);
	const queue = useRef<Promise<unknown>>(Promise.resolve());
	const laidNow = useRef(laid);
	const laidBefore = useRef(laid);
	// The task to focus, by its id on the chart it was on, and the task to name, once the chart is read again.
	const focusing = useRef<{ readonly on: GanttModel; readonly id: string } | null>(null);

	// A task deleted with the focus in its row: the row, by its key, and those the focus may go to, the
	// nearest first. By their keys, as Mermaid may number them anew, and others may add and take away some.
	const leaving = useRef<{
		readonly on: GanttModel;
		readonly row: string;
		readonly next: ReadonlyArray<string>;
	} | null>(null);

	const toName = useRef<string | null>(null);
	const fitted = useRef(false);
	const chartId = useId();

	useLayoutEffect(() => {
		laidNow.current = laid;
	}, [laid]);

	const measured = useCallback(
		(element: HTMLDivElement | null) => {
			stageRef.current = element;

			if (element === null) {
				return undefined;
			}

			const measure = () => {
				const next = { width: element.clientWidth, height: element.clientHeight };
				setStage((was) => (was.width === next.width && was.height === next.height ? was : next));
			};

			measure();
			const observer = new ResizeObserver(measure);
			observer.observe(element);

			return () => {
				observer.disconnect();
				stageRef.current = null;
			};
		},
		[stageRef],
	);

	const axis: Axis | undefined = useMemo(
		() => (laid === undefined ? undefined : axisOf(laid.model)),
		[laid],
	);

	const lines: ReadonlyArray<Line> = useMemo(
		() => (laid === undefined ? [] : linesOf(laid.model, adding)),
		[laid, adding],
	);

	// How high each line stands: `LINE`, or as much more as a long name takes, on more lines than one.
	const [highs, setHighs] = useState<ReadonlyArray<number>>([]);
	const column = useRef<HTMLDivElement>(null);

	useLayoutEffect(() => {
		const next = Array.from(column.current?.children ?? [], (line) =>
			Math.max(line.getBoundingClientRect().height, LINE),
		);

		setHighs((was) =>
			was.length === next.length && was.every((high, line) => high === next[line]) ? was : next,
		);
	}, [lines, names]);

	const topOf = (line: number): number =>
		Array.from({ length: line }, (_, before) => highs[before] ?? LINE).reduce(
			(sum, high) => sum + high,
			0,
		);

	const middleOf = (line: number): number => topOf(line) + (highs[line] ?? LINE) / 2;

	/** The line whose middle is nearest to a height in the chart. */
	const lineAt = (y: number): number =>
		lines.reduce(
			(nearest, _, line) =>
				Math.abs(middleOf(line) - y) < Math.abs(middleOf(nearest) - y) ? line : nearest,
			0,
		);

	// What the person's own edits marked, worked out as the chart is drawn, while what is drawn is the
	// working source (the authors' offsets are its); else the last marks stay.
	if (
		laid !== undefined &&
		laid !== marked.of &&
		sent !== undefined &&
		working !== undefined &&
		laid.source === working.source()
	) {
		setMarked({ of: laid, marks: marksOf(laid, sent, working.authors()) });
	}

	const { marks } = marked;

	/** How zoomed the chart's days fit the room left beside the names, between 50% and 100%. */
	const fitZoom = useCallback(
		(width: number) => {
			const units = axis?.ticks.length ?? 0;
			const room = width - insets.left - insets.right - names - 2;

			return units === 0 ? 1 : clamp(room / (units * UNIT_WIDTH), LEAST, 1);
		},
		[axis, insets.left, insets.right, names],
	);

	// The first view: fitted to the room, at no more than 100% (spec §7.1).
	useLayoutEffect(() => {
		if (!fitted.current && axis !== undefined && stage.width > 0) {
			fitted.current = true;
			setZoom(fitZoom(stage.width));
		}
	}, [axis, stage.width, fitZoom]);

	useEffect(() => {
		onZoomed(zoom);
	}, [zoom, onZoomed]);

	useImperativeHandle(
		controls,
		() => ({
			zoom: (to: Zoom) => {
				if (to === "fit") {
					setZoom(fitZoom(stage.width));
				} else if (to === "reset") {
					setZoom(1);
				} else if (to === "in") {
					setZoom(
						(was) => ZOOM_LEVELS.find((level) => level > was + 0.001) ?? clamp(was, LEAST, MOST),
					);
				} else {
					setZoom(
						(was) =>
							ZOOM_LEVELS.findLast((level) => level < was - 0.001) ?? clamp(was, LEAST, MOST),
					);
				}
			},
		}),
		[fitZoom, stage.width],
	);

	const say = useCallback((words: string, refused = false) => {
		setSaid((was) => ({ ...aloud(was, words), refused }));
	}, []);

	/**
	 * An edit, made on the working source as it is now, read first where the chart drawn is behind
	 * it; `make` gives the edit on that model, or why there is none. Edits run one at a time, in the
	 * order they were made.
	 */
	const commit = useCallback(
		(make: (model: GanttModel) => Made): Promise<"applied" | "not"> => {
			const run = async (): Promise<"applied" | "not"> => {
				if (working === undefined) {
					return "not";
				}

				let now = working.source();
				let at = laidNow.current?.source === now ? laidNow.current : await laidOf(now);

				// Someone's change landed while the chart was read for this edit: read it again, as the
				// canvas does, and say so if it keeps changing.
				for (let tries = 1; tries < 3 && at !== undefined && working.source() !== now; tries += 1) {
					now = working.source();
					at = await laidOf(now);
				}

				if (at === undefined) {
					say(HELD, true);

					return "not";
				}

				if (working.source() !== now) {
					say(MOVING, true);

					return "not";
				}

				const edit = make(at.model);

				if (edit === null) {
					return "not";
				}

				if (edit.kind === "say") {
					say(edit.words, true);

					return "not";
				}

				const result = patch(now, at.map, edit);

				if ("refused" in result) {
					say(result.refused, true);

					return "not";
				}

				if (working.edit({ changes: result.changes, says: result.says }) === "too-large") {
					say(TOO_LARGE, true);

					return "not";
				}

				setMine(working.source());
				say(capitalised(result.says));

				return "applied";
			};

			// One that fails is said, and the next still runs.
			const next = queue.current.then(async (): Promise<"applied" | "not"> => {
				try {
					return await run();
				} catch (error) {
					say(editFailed(error), true);

					return "not";
				}
			});

			queue.current = next;

			return next;
		},
		[working, say],
	);

	// A task added, or moved by a key, is named or focused once the chart is read again.
	useLayoutEffect(() => {
		if (laid === undefined) {
			return;
		}

		const tasks = laid.model.sections.flatMap((section) => section.tasks);
		const naming = toName.current;
		const added = naming === null ? undefined : tasks.find((task) => task.id === naming);

		if (added !== undefined) {
			toName.current = null;
			onSelect([{ kind: "task", id: added.id }]);
			setNaming({ kind: "task", on: laid.model, id: added.id, name: added.name });
		}

		const focus = focusing.current;
		const focused = focus === null ? undefined : taskIn(focus.on, laid.model, focus.id).now;
		const row = focused === undefined ? undefined : rowIn(scroller.current, focused.id);

		if (row !== undefined) {
			focusing.current = null;
			row.focus({ preventScroll: true });
			// Moved with the focus in it, it may be out of the chart's window, and gets no focus to be brought back.
			row.scrollIntoView({ block: "nearest" });
		}
	}, [laid, onSelect]);

	// Once a deleted task's row has gone, and the focus with it, the focus goes to the task that has taken
	// its place, to the one before where it was the last, and to the chart where it was the only one.
	useLayoutEffect(() => {
		const left = leaving.current;

		if (laid === undefined || left === null || keys?.model !== laid.model) {
			return;
		}

		const ids = new Map([...keys.tasks].map(([id, row]) => [row, id]));

		if (ids.has(left.row)) {
			return;
		}

		leaving.current = null;

		if (document.activeElement !== null && document.activeElement !== document.body) {
			return;
		}

		const next = left.next.map((row) => ids.get(row)).find((id) => id !== undefined);
		const row = next === undefined ? undefined : rowIn(scroller.current, next);

		(row ?? scroller.current)?.focus();
	}, [laid, keys]);

	// A delete stepped back before it was drawn leaves its row where it is: nothing waits for it to go.
	useEffect(
		() =>
			working?.onStepped(() => {
				leaving.current = null;
			}),
		[working],
	);

	// A refusal is seen for a while, as it can stand over a task. The words stay as they are, so that it
	// isn't said again.
	useEffect(() => {
		if (!said.refused) {
			return undefined;
		}

		const timer = setTimeout(
			() => setSaid((was) => (was === said ? { ...was, refused: false } : was)),
			NOTICE_MS,
		);

		return () => clearTimeout(timer);
	}, [said]);

	// What was selected on the chart drawn before stays so, where Mermaid numbers its task anew.
	useLayoutEffect(() => {
		const was = laidBefore.current;
		laidBefore.current = laid;

		if (was === undefined || laid === undefined || was === laid) {
			return;
		}

		const next = selected.flatMap((each): ReadonlyArray<Part> => {
			if (each.kind !== "task") {
				return [each];
			}

			const { now } = taskIn(was.model, laid.model, each.id);

			if (now === undefined) {
				return [];
			}

			return [now.id === each.id ? each : { ...each, id: now.id }];
		});

		if (next.length !== selected.length || next.some((each, at) => each !== selected[at])) {
			onSelect(next);
		}
	}, [laid, selected, onSelect]);

	// The task under the person's hand, or whose name they are editing, may go from the chart with
	// someone's change, and its row with it: the drag or the edit is over, and they are told. A bar whose
	// task only has another number now is dragged on, as its row went along. A row that was dragged isn't:
	// where it was taken hold of is another's place now.
	useLayoutEffect(() => {
		if (laid === undefined) {
			return;
		}

		const drag = draggingNow.current;

		if (drag !== null && drag.kind !== "pan") {
			const found = taskIn(drag.on, laid.model, drag.id);

			if (found.now === undefined) {
				setDragging(null);
				say(lostWords(found.lost, nameIn(drag.on, drag.id)), true);
			} else if (found.now.id !== drag.id) {
				if (drag.kind === "row") {
					setDragging(null);
					say(MOVING, true);
				} else {
					setDragging({ ...drag, on: laid.model, id: found.now.id });
				}
			}
		}

		if (naming !== null && naming.on !== laid.model) {
			const found = namingIn(naming, laid.model);

			setNaming(found.now ?? null);

			if (found.now === undefined) {
				say(lostWords(found.lost, naming.name), true);
			}
		}
	}, [laid, naming, setDragging, say]);

	const chosen = useMemo(
		() => new Set(selected.flatMap((each) => (each.kind === "task" ? [each.id] : []))),
		[selected],
	);

	const only = chosen.size === 1 ? [...chosen][0] : undefined;
	const drawnYet = laid !== undefined;

	// A task picked, here or by the caret in its statement, is scrolled into view beside the names:
	// as it is picked, and once the chart is first drawn.
	useLayoutEffect(() => {
		const chart = scroller.current;

		const bar =
			only === undefined
				? undefined
				: rowIn(chart, only)?.querySelector<HTMLElement>("[data-bar], [data-milestone]");

		if (chart === null || bar === null || bar === undefined) {
			return;
		}

		const left = bar.offsetLeft + (pinsNames ? 0 : names);
		const right = left + bar.offsetWidth;
		const room = chart.clientWidth - (pinsNames ? names : 0);

		if (left < chart.scrollLeft || right > chart.scrollLeft + room) {
			chart.scrollLeft = Math.max(left - 24, 0);
		}
	}, [only, names, pinsNames, drawnYet]);

	const choose = (id: string) => {
		if (!(chosen.size === 1 && chosen.has(id))) {
			onSelect([{ kind: "task", id }]);
		}
	};

	if (laid === undefined || axis === undefined) {
		return <div ref={measured} {...{ [LOADING]: "" }} className="absolute inset-0" />;
	}

	const { model } = laid;
	const size = unitMs(axis.unit);
	const xOf = (time: number) => ((time - axis.from) / size) * scale;
	const width = axis.ticks.length * scale;
	const coarse = phone ? 8 : 3;

	// ---------------------------------------------------------------------------------------------
	// Edits.
	// ---------------------------------------------------------------------------------------------

	/** An edit of the task `id` of the chart `on`, made on it as it is by now; or that it has gone. */
	const commitTask = (
		on: GanttModel,
		id: string,
		make: (now: GanttModel, task: GanttTask) => Made,
	) =>
		commit((now) => {
			const found = taskIn(on, now, id);

			return found.now === undefined
				? { kind: "say", words: lostWords(found.lost, nameIn(on, id)) }
				: make(now, found.now);
		});

	const moveStart = (on: GanttModel, id: string, by: number) =>
		commitTask(on, id, (now, task) => {
			if (by === 0) {
				return null;
			}

			if (!movable(task)) {
				const words = afterWords(now, task);

				return words === undefined ? null : { kind: "say", words };
			}

			return {
				kind: "move-start",
				model: now,
				id: task.id,
				start: startMoved(task, by, axis.unit),
			};
		});

	const moveEnd = (on: GanttModel, id: string, by: number, how: "dropped" | "stepped") =>
		commitTask(on, id, (now, task) => {
			if (by === 0 || task.tags.includes("milestone")) {
				return null;
			}

			const end =
				how === "dropped"
					? endDropped(now, task, by, axis.unit)
					: endStepped(now, task, by, axis.unit);

			return timeOf(end) === timeOf(task.end)
				? null
				: { kind: "move-end", model: now, id: task.id, end };
		});

	const moveRow = (
		on: GanttModel,
		id: string,
		place: (now: GanttModel, id: string) => Placing | null,
	) =>
		commitTask(on, id, (now, task) => {
			const to = place(now, task.id);

			return to === null ? null : { kind: "move-task", model: now, id: task.id, ...to };
		});

	const rename = (naming: Naming, name: string) => {
		if (naming.kind === "task") {
			return commitTask(naming.on, naming.id, (now, task) => ({
				kind: "rename-task",
				model: now,
				id: task.id,
				name,
			}));
		}

		return commit((now) => {
			const found = sectionIn(naming.on, now, naming.section);

			return found.now === undefined
				? { kind: "say", words: lostWords(found.lost, naming.name) }
				: { kind: "rename-section", model: now, section: found.now, name };
		});
	};

	const duplicate = (id: string) => {
		focusing.current = { on: model, id };
		void commitTask(model, id, (now, task) => ({
			kind: "duplicate-task",
			model: now,
			id: task.id,
		}));
	};

	const remove = (id: string) => {
		const row = keys?.tasks.get(id);

		// Pressed again on this same chart, the row is going already. In a newer one its key may be another's.
		if (row !== undefined && leaving.current?.row === row && leaving.current.on === model) {
			return;
		}

		if (
			row !== undefined &&
			rowIn(scroller.current, id)?.contains(document.activeElement) === true
		) {
			const rows = model.sections.flatMap((section) =>
				section.tasks.flatMap((task) => keys?.tasks.get(task.id) ?? []),
			);

			const at = rows.indexOf(row);

			leaving.current = {
				on: model,
				row,
				next: [...rows.slice(at + 1), ...rows.slice(0, at).toReversed()],
			};
		}

		void commitTask(model, id, (now, task) => ({
			kind: "delete-task",
			model: now,
			id: task.id,
		})).then((done) => {
			if (done === "applied") {
				onSelect([]);
			} else {
				leaving.current = null;
			}
		});
	};

	const add = (section: number, time: number) => {
		onTool("select");
		void commit((now) => {
			const found = sectionIn(model, now, section);

			if (found.now === undefined) {
				return { kind: "say", words: lostWords(found.lost, model.sections[section]?.name) };
			}

			toName.current = newTaskId(now);

			return {
				kind: "add-task",
				model: now,
				section: found.now,
				name: "New task",
				start: isoOf(time, axis.unit === "hour"),
				duration: axis.unit === "hour" ? "1h" : "1d",
			};
		}).then((done) => {
			if (done !== "applied") {
				toName.current = null;
			}
		});
	};

	// ---------------------------------------------------------------------------------------------
	// Pointers.
	// ---------------------------------------------------------------------------------------------

	const begin = (event: PointerEvent<HTMLElement>, drag: Dragging) => {
		event.stopPropagation();
		event.currentTarget.setPointerCapture(event.pointerId);
		setDragging(drag);
	};

	const follow = (event: PointerEvent<HTMLElement>) => {
		const drag = draggingNow.current;

		if (drag === null || drag.kind === "pan") {
			return;
		}

		if (drag.kind === "row") {
			const dy = event.clientY - drag.y;
			const moved = drag.moved || Math.abs(dy) > coarse;

			setDragging({ ...drag, moved, to: lineAt(middleOf(drag.line) + dy) });

			return;
		}

		const dx = event.clientX - drag.x;
		const moved = drag.moved || Math.abs(dx) > coarse;

		setDragging({ ...drag, moved, by: Math.round(dx / scale) });
	};

	const end = (event: PointerEvent<HTMLElement>) => {
		const drag = draggingNow.current;
		setDragging(null);

		if (drag === null || drag.kind === "pan" || !drag.moved) {
			return;
		}

		event.stopPropagation();
		setSettling({ drag, on: laid });
		focusing.current = drag.kind === "row" ? { on: drag.on, id: drag.id } : null;

		const done = letGo(drag);

		void done.then((answer) => {
			if (answer !== "applied") {
				setSettling(null);
			}
		});
	};

	/** The edit a drag let go makes: a row moved, a bar's start or its end. */
	const letGo = (drag: Exclude<Dragging, { readonly kind: "pan" }>) => {
		if (drag.kind === "row") {
			return moveRow(drag.on, drag.id, (now, id) =>
				dropped(now, linesOf(now, adding), id, drag.to),
			);
		}

		return drag.kind === "start"
			? moveStart(drag.on, drag.id, drag.by)
			: moveEnd(drag.on, drag.id, drag.by, "dropped");
	};

	const cancel = () => {
		setDragging(null);
	};

	const pan = {
		onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
			if (tool !== "pan") {
				return;
			}

			const element = event.currentTarget;
			element.setPointerCapture(event.pointerId);
			setDragging({
				kind: "pan",
				x: event.clientX,
				y: event.clientY,
				left: element.scrollLeft,
				top: element.scrollTop,
			});
		},
		onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
			const drag = draggingNow.current;

			if (drag?.kind !== "pan") {
				return;
			}

			event.currentTarget.scrollLeft = drag.left - (event.clientX - drag.x);
			event.currentTarget.scrollTop = drag.top - (event.clientY - drag.y);
		},
		onPointerUp: () => {
			if (draggingNow.current?.kind === "pan") {
				setDragging(null);
			}
		},
	};

	/** The drag drawn now: the one under way, else one let go and waiting for the chart to be read. */
	const shown = dragging ?? (settling !== null && settling.on === laid ? settling.drag : null);

	// ---------------------------------------------------------------------------------------------
	// Keys.
	// ---------------------------------------------------------------------------------------------

	const onTaskKey = (event: KeyboardEvent<HTMLElement>, task: GanttTask) => {
		if (event.target !== event.currentTarget) {
			return;
		}

		if (event.key === "Escape") {
			event.stopPropagation();

			if (tool !== "select") {
				onTool("select");
			} else {
				onSelect([]);
			}

			return;
		}

		if (!editable) {
			return;
		}

		const key = ganttKeyOf(event, axis.unit);

		if (key === null) {
			return;
		}

		event.preventDefault();
		event.stopPropagation();
		choose(task.id);

		switch (key.kind) {
			case "edit":
				setNaming({ kind: "task", on: model, id: task.id, name: task.name });
				break;
			case "start":
				void moveStart(model, task.id, key.by);
				break;
			case "end":
				void moveEnd(model, task.id, key.by, "stepped");
				break;
			case "row":
				focusing.current = { on: model, id: task.id };
				void moveRow(model, task.id, (now, id) => rowMoved(now, id, key.by));
				break;
			case "delete":
				// Held down, it is one press: the focus is on the next task by the time it repeats.
				if (!event.repeat) {
					remove(task.id);
				}

				break;
			case "duplicate":
				duplicate(task.id);
				break;
		}
	};

	const onSectionKey = (event: KeyboardEvent<HTMLElement>, section: number, name: string) => {
		if (event.target !== event.currentTarget || !editable || event.key !== "Enter") {
			return;
		}

		event.preventDefault();
		event.stopPropagation();
		setNaming({ kind: "section", on: model, section, name });
	};

	// ---------------------------------------------------------------------------------------------
	// Drawing.
	// ---------------------------------------------------------------------------------------------

	/** Where a task's bar is drawn now: from Mermaid's dates, or where a drag has it. */
	const barOf = (task: GanttTask) => {
		const span = spanOf(model, task);
		let left = xOf(span.from);
		let right = xOf(span.to);

		if (shown !== null && shown.kind !== "pan" && shown.kind !== "row" && shown.id === task.id) {
			if (shown.kind === "start") {
				left += shown.by * scale;
				right += shown.by * scale;
			} else {
				right = Math.max(right + shown.by * scale, left + scale);
			}
		}

		return { left, width: Math.max(right - left, 0), milestone: span.milestone };
	};

	const sectionName = (section: number) => model.sections[section]?.name ?? "";

	const rowDrop =
		shown?.kind === "row" && shown.moved ? clamp(shown.to, 0, lines.length - 1) : null;

	const rowFrom = shown?.kind === "row" ? shown.line : null;

	/** Focus back on the task whose name was being edited, as it was. */
	const refocus = (target: Naming) => {
		if (target.kind === "task") {
			rowIn(scroller.current, target.id)?.focus();
		}
	};

	// As drawn on this chart: the row of its task, whichever number that has now.
	const open = naming === null ? undefined : namingIn(naming, model).now;

	const nameField = (target: Naming) => (
		<NameField
			kind={target.kind}
			name={target.name}
			onDone={(name) => {
				setNaming(null);

				if (name === target.name) {
					refocus(target);
				} else {
					focusing.current = target.kind === "task" ? { on: target.on, id: target.id } : null;
					void rename(target, name);
				}
			}}
			onCancel={() => {
				setNaming(null);
				refocus(target);
			}}
		/>
	);

	/**
	 * Where something floating by a bar sits along the axis: from the bar's start, or for a bar in the
	 * axis's right half, back from its end, so it stays in the card.
	 */
	const alongside = (bar: { readonly left: number; readonly width: number }) =>
		bar.left > width / 2
			? { right: Math.max(width - bar.left - bar.width, 0) }
			: { left: Math.max(bar.left, 0) };

	const toolbarFor = (task: GanttTask, bar: { readonly left: number; readonly width: number }) => {
		if (naming !== null || (dragging !== null && dragging.kind !== "pan")) {
			return null;
		}

		const buttons: Array<ReactNode> = [];

		if (editable) {
			buttons.push(
				<ToolButton
					key="edit"
					name="Edit"
					onClick={() => setNaming({ kind: "task", on: model, id: task.id, name: task.name })}
				>
					<PencilSimple size={18} />
				</ToolButton>,
				<ToolButton key="duplicate" name="Duplicate" onClick={() => duplicate(task.id)}>
					<Copy size={18} />
				</ToolButton>,
				<ToolButton key="delete" name="Delete" onClick={() => remove(task.id)}>
					<Trash size={18} />
				</ToolButton>,
			);
		}

		if (onComment !== undefined) {
			if (buttons.length > 0) {
				buttons.push(<span key="divider" aria-hidden className="mx-1 h-5 w-px bg-[#FFFFFF1F]" />);
			}

			buttons.push(
				<button
					key="comment"
					type="button"
					onClick={() => onComment({ kind: "task", id: task.id })}
					className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[14px] leading-5 font-medium text-kumo-default hover:bg-(--loopback-row-hover)"
				>
					<ChatCircle size={18} />
					Comment
				</button>,
			);
		}

		if (buttons.length === 0) {
			return null;
		}

		return (
			<TaskTools chart={scroller} axis={axisLine} across={alongside(bar)}>
				{buttons}
			</TaskTools>
		);
	};

	const taskLine = (line: Extract<Line, { readonly kind: "task" }>, index: number) => {
		const { task } = line;
		const on = chosen.has(task.id);
		const mark = marks.get(task.id);
		// Who made the edit, and the colour it is drawn in.
		const by = mark === undefined ? undefined : who(mark.author);
		const edited = by === undefined ? undefined : colorOf(by);
		const changed = mark?.how === "changed" ? edited : undefined;
		const bar = barOf(task);
		const after = afterWords(model, task);
		const draggable = editable && tool === "select";
		const startDrags = draggable && movable(task) && !bar.milestone;
		const lifted = shown?.kind === "row" && shown.moved && shown.id === task.id;
		const hint = `${chartId}-hint-${task.id}`;

		const status = [
			task.tags.includes("done") ? "Done." : "",
			task.tags.includes("active") ? "Active." : "",
			task.tags.includes("crit") ? "Critical." : "",
			after === undefined ? "" : `${after}.`,
			mark === undefined || by === undefined ? "" : markWords(mark.how, by),
		]
			.filter(Boolean)
			.join(" ");

		return (
			<div
				key={keys?.tasks.get(task.id)}
				role="group"
				aria-roledescription="task"
				aria-label={markedText(taskWords(model, task))}
				aria-describedby={status === "" ? undefined : hint}
				tabIndex={0}
				data-task={task.id}
				{...(mark?.how === "added" && by !== undefined ? { "data-added": by.kind } : {})}
				onKeyDown={(event) => onTaskKey(event, task)}
				onPointerDown={(event) => {
					if (tool === "select" && event.button === 0) {
						choose(task.id);
					}
				}}
				onDoubleClick={(event) => {
					if (editable && event.target === event.currentTarget) {
						setNaming({ kind: "task", on: model, id: task.id, name: task.name });
					}
				}}
				className={`group relative flex shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-[#FFFFFF99] focus-visible:ring-inset ${
					lifted ? "opacity-60" : ""
				}`}
				style={{
					minHeight: LINE,
					width: names + width,
					background: on ? "#FFFFFF0B" : undefined,
				}}
			>
				{status === "" ? null : (
					<span id={hint} hidden>
						{status}
					</span>
				)}
				<div
					className={nameCell}
					style={{
						width: names,
						background: on ? GROUND_ON : GROUND,
						boxShadow: mark?.how === "added" ? `inset 3px 0 0 ${edited}` : undefined,
					}}
					onDoubleClick={() => {
						if (editable) {
							setNaming({ kind: "task", on: model, id: task.id, name: task.name });
						}
					}}
				>
					{editable ? (
						<span
							data-grip=""
							aria-hidden
							onPointerDown={(event) => {
								if (tool !== "select" || event.button !== 0) {
									return;
								}

								choose(task.id);
								begin(event, {
									kind: "row",
									on: model,
									id: task.id,
									line: index,
									y: event.clientY,
									moved: false,
									to: index,
								});
							}}
							onPointerMove={follow}
							onPointerUp={end}
							onPointerCancel={cancel}
							className={`absolute left-1 flex size-6 cursor-grab touch-none items-center justify-center rounded text-kumo-subtle active:cursor-grabbing ${
								on ? "opacity-100" : "opacity-0 group-hover:opacity-100"
							}`}
						>
							<DotsSixVertical size={16} weight="bold" />
						</span>
					) : null}
					<span
						title={markedText(task.name)}
						className={`min-w-0 py-2 text-[14px] leading-5 wrap-anywhere text-(--loopback-body) ${phone ? "pr-2 pl-7" : "pr-3 pl-8"}`}
					>
						<Characters words={task.name} />
					</span>
					{open?.kind === "task" && open.id === task.id ? nameField(open) : null}
				</div>
				<div className="relative shrink-0" style={{ width }}>
					{bar.milestone ? (
						<span
							data-milestone=""
							aria-hidden
							onPointerDown={(event) => {
								if (startDrags && event.button === 0) {
									choose(task.id);
									begin(event, {
										kind: "start",
										on: model,
										id: task.id,
										x: event.clientX,
										moved: false,
										by: 0,
									});
								}
							}}
							onPointerMove={follow}
							onPointerUp={end}
							onPointerCancel={cancel}
							onPointerEnter={() => setHovered(task.id)}
							onPointerLeave={() => setHovered(null)}
							className={`absolute top-1/2 size-0 touch-none ${startDrags ? "cursor-grab" : ""}`}
							style={{ left: bar.left }}
						>
							<span
								className="absolute -top-2 -left-2 size-4 rotate-45 rounded-[2px] bg-[#BEBEC2]"
								style={{ boxShadow: edgesOf(task, changed, on) || undefined }}
							/>
						</span>
					) : (
						<span
							data-bar=""
							data-tags={task.tags.filter((tag) => tag !== "milestone").join(" ")}
							{...(mark?.how === "changed" && by !== undefined ? { "data-edited": by.kind } : {})}
							aria-hidden
							onPointerDown={(event) => {
								if (tool !== "select" || event.button !== 0) {
									return;
								}

								choose(task.id);

								if (startDrags) {
									begin(event, {
										kind: "start",
										on: model,
										id: task.id,
										x: event.clientX,
										moved: false,
										by: 0,
									});
								}
							}}
							onPointerMove={follow}
							onPointerUp={end}
							onPointerCancel={cancel}
							onPointerEnter={() => setHovered(task.id)}
							onPointerLeave={() => setHovered(null)}
							className={`absolute top-[calc(50%-12px)] h-6 touch-none rounded-md ${startDrags ? "cursor-grab active:cursor-grabbing" : ""}`}
							style={{
								left: bar.left,
								width: bar.width,
								background: fillOf(task),
								boxShadow: edgesOf(task, changed, on) || undefined,
							}}
						>
							{draggable ? (
								<span
									data-end=""
									onPointerDown={(event) => {
										if (event.button !== 0) {
											return;
										}

										choose(task.id);
										begin(event, {
											kind: "end",
											on: model,
											id: task.id,
											x: event.clientX,
											moved: false,
											by: 0,
										});
									}}
									onPointerMove={follow}
									onPointerUp={end}
									onPointerCancel={cancel}
									className="absolute top-0 -right-1.5 flex h-6 w-3 cursor-ew-resize items-center justify-center"
								>
									{on ? (
										<span className="h-3.5 w-[3px] rounded-full" style={{ background: WHITE }} />
									) : null}
								</span>
							) : null}
						</span>
					)}
					<NotePins
						pins={pinsOn(pins, { kind: "task", id: task.id })}
						onPress={onPin}
						className="absolute top-[calc(50%-12px)] z-10"
						style={{ left: bar.milestone ? bar.left + 14 : bar.left + bar.width + 6 }}
					/>
					{hovered === task.id && after !== undefined && dragging === null ? (
						<span
							className="pointer-events-none absolute z-20 rounded-lg bg-[#26272DEB] px-2.5 py-1 text-[14px] leading-5 whitespace-nowrap text-kumo-default shadow-[0_8px_24px_#00000066] ring-1 ring-[#FFFFFF1F]"
							style={{ ...alongside(bar), bottom: "calc(50% + 16px)" }}
						>
							{after}
						</span>
					) : null}
					{on && chosen.size === 1 ? toolbarFor(task, bar) : null}
				</div>
			</div>
		);
	};

	const sectionLine = (line: Extract<Line, { readonly kind: "section" }>, index: number) => (
		<div
			key={keys?.sections.get(line.section)}
			role="group"
			aria-roledescription="section"
			aria-label={markedText(line.name)}
			tabIndex={editable ? 0 : -1}
			onKeyDown={(event) => onSectionKey(event, line.section, line.name)}
			className="relative flex shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-[#FFFFFF99] focus-visible:ring-inset"
			style={{
				minHeight: LINE,
				width: names + width,
				borderTop: index === 0 ? undefined : `1px solid ${HAIRLINE}`,
			}}
		>
			<div
				className={nameCell}
				style={{ width: names, background: GROUND }}
				onDoubleClick={() => {
					if (editable) {
						setNaming({ kind: "section", on: model, section: line.section, name: line.name });
					}
				}}
			>
				<span
					title={markedText(line.name)}
					className="min-w-0 py-2 pr-3 pl-4 text-[15px] leading-[22px] font-semibold wrap-anywhere text-kumo-strong"
				>
					<Characters words={line.name} />
				</span>
				{open?.kind === "section" && open.section === line.section ? nameField(open) : null}
			</div>
		</div>
	);

	const emptyLine = (line: Extract<Line, { readonly kind: "empty" }>) => {
		const section = model.sections[line.section];
		const last = section?.tasks.at(-1);

		const pick = (event: MouseEvent<HTMLElement>) => {
			// A click on the row is its day; Enter or Space, the day after the section's last task.
			if (event.detail === 0) {
				return last === undefined ? axis.from : spanOf(model, last).to;
			}

			const x = event.clientX - event.currentTarget.getBoundingClientRect().left;

			return axis.from + Math.floor(x / scale) * size;
		};

		return (
			<div
				key={`empty:${line.section}`}
				className="relative flex shrink-0"
				style={{ height: LINE, width: names + width }}
			>
				<div className={nameCell} style={{ width: names, background: GROUND }}>
					{adding ? (
						<span
							className={`truncate text-[14px] leading-5 text-kumo-subtle ${phone ? "pl-7" : "pl-8"}`}
						>
							Add a task
						</span>
					) : null}
				</div>
				{adding ? (
					<button
						type="button"
						aria-label={`Add a task to ${sectionName(line.section) || "the chart"}`}
						onClick={(event) => add(line.section, pick(event))}
						className="relative shrink-0 cursor-copy outline-none hover:bg-[#FFFFFF08] focus-visible:ring-2 focus-visible:ring-[#FFFFFF99] focus-visible:ring-inset"
						style={{ width }}
					/>
				) : null}
			</div>
		);
	};

	const lineView = (line: Line, index: number) => {
		switch (line.kind) {
			case "section":
				return sectionLine(line, index);
			case "task":
				return taskLine(line, index);
			case "empty":
				return emptyLine(line);
		}
	};

	const drawnLines = lines.map(lineView);

	const hairlines = hairlinesOf(model, lines).map((hairline) => {
		const x1 = xOf(hairline.from.at);
		const x2 = xOf(hairline.to.at);
		const y1 = middleOf(hairline.from.line);
		const y2 = middleOf(hairline.to.line);
		const down = y2 >= y1;

		const d =
			Math.abs(x1 - x2) < 1
				? `M ${x1} ${y1 + (down ? 12 : -12)} V ${y2 + (down ? -12 : 12)}`
				: x2 > x1
					? `M ${x1} ${y1} H ${x1 + (x2 - x1) / 2} V ${y2} H ${x2}`
					: `M ${x1} ${y1} H ${x1 + 8} V ${y2 + (down ? -16 : 16)} H ${x2 - 8} V ${y2} H ${x2}`;

		return (
			<path
				key={hairline.id}
				data-after={hairline.id}
				d={d}
				fill="none"
				stroke={DEPENDENCY}
				strokeWidth={1}
			/>
		);
	});

	const labelWidth = Math.max(...axis.ticks.map((tick) => tick.label.length)) * 8 + 12;
	const every = Math.max(1, Math.ceil(labelWidth / scale));

	const rowIndicator =
		rowDrop === null || rowFrom === null || rowDrop === rowFrom
			? null
			: topOf(rowDrop > rowFrom ? rowDrop + 1 : rowDrop);

	return (
		<div ref={measured} className={`absolute inset-0 ${phone ? "canvas-dots" : ""}`}>
			<div
				className="absolute flex items-center-safe justify-center-safe"
				style={{ top: insets.top, right: insets.right, bottom: insets.bottom, left: insets.left }}
			>
				<div
					ref={scroller}
					role="figure"
					aria-label={caption ?? "A gantt chart"}
					tabIndex={-1}
					onKeyDown={(event) => {
						if (event.key === "Escape" && naming === null) {
							if (tool !== "select") {
								onTool("select");
							} else if (chosen.size > 0) {
								onSelect([]);
							}
						}
					}}
					{...pan}
					className={`relative max-h-full max-w-full overflow-auto rounded-xl border border-[#FFFFFF17] shadow-[0_8px_32px_#00000066] outline-none select-none focus-visible:ring-2 focus-visible:ring-[#FFFFFF99] ${
						faded ? "opacity-50" : ""
					} ${tool === "pan" ? "cursor-grab active:cursor-grabbing" : ""}`}
					// What is brought into view goes under the axis, which stays at the top.
					style={{ background: GROUND, scrollPaddingTop: AXIS }}
				>
					<div className="relative" style={{ width: names + width }}>
						<div
							ref={axisLine}
							aria-hidden
							className="sticky top-0 z-30 flex"
							style={{ minHeight: AXIS, background: GROUND, borderBottom: `1px solid ${HAIRLINE}` }}
						>
							<div className={nameCell} style={{ width: names, background: GROUND }}>
								<span className="min-w-0 py-1 pr-3 pl-4 text-[14px] leading-5 text-kumo-subtle">
									{axis.heading}
								</span>
							</div>
							<div className="relative shrink-0" style={{ width }}>
								{axis.ticks.map((tick, index) =>
									index % every === 0 ? (
										<span
											key={tick.at}
											data-tick=""
											className="absolute top-0 flex h-full items-center pl-1.5 text-[14px] leading-5 whitespace-nowrap text-(--loopback-body) tabular-nums"
											style={{ left: index * scale }}
										>
											{tick.label}
										</span>
									) : null,
								)}
							</div>
						</div>
						<div className="relative" style={{ height: topOf(lines.length) }}>
							<div aria-hidden className="absolute top-0 bottom-0" style={{ left: names, width }}>
								{axis.ticks.map((tick, index) => (
									<span
										key={tick.at}
										{...(tick.excluded ? { "data-excluded": isoOf(tick.at, false) } : {})}
										className="absolute top-0 bottom-0"
										style={{
											left: index * scale,
											width: scale,
											borderLeft: index === 0 ? undefined : `1px solid ${COLUMN_EDGE}`,
											background: tick.excluded ? EXCLUDED : undefined,
										}}
									/>
								))}
							</div>
							<svg
								aria-hidden
								className="pointer-events-none absolute top-0 overflow-visible"
								style={{ left: names }}
								width={width}
								height={topOf(lines.length)}
							>
								{hairlines}
							</svg>
							<div ref={column} className="relative flex flex-col">
								{drawnLines}
							</div>
							{rowIndicator === null ? null : (
								<span
									aria-hidden
									className="pointer-events-none absolute left-0 z-20 h-0.5"
									style={{ top: rowIndicator - 1, width: names + width, background: WHITE }}
								/>
							)}
						</div>
					</div>
				</div>
			</div>
			<p
				{...{ [OURS]: "" }}
				role="status"
				aria-label="Chart edits"
				className={
					said.refused
						? "pointer-events-none absolute z-20 mx-auto w-fit max-w-[480px] rounded-lg bg-[#26272DEB] px-3 py-1.5 text-center text-[14px] leading-5 text-kumo-default ring-1 ring-[#FFFFFF1F]"
						: "sr-only"
				}
				// Centred over the chart alone, so it lies on none of the tools: Undo is what one goes for next.
				style={
					said.refused
						? { left: insets.left, right: insets.right, bottom: insets.bottom + 8 }
						: undefined
				}
			>
				{heard(said)}
			</p>
		</div>
	);
}

/** A button of the task's toolbar: its icon, named. */
function ToolButton({
	name,
	onClick,
	children,
}: {
	readonly name: string;
	readonly onClick: () => void;
	readonly children: ReactNode;
}) {
	return (
		<button
			type="button"
			aria-label={name}
			title={name}
			onClick={onClick}
			className="flex size-8 items-center justify-center rounded-lg text-kumo-default hover:bg-(--loopback-row-hover)"
		>
			{children}
		</button>
	);
}

/**
 * A name edited in place, over its cell: Enter or Done keeps it, Esc leaves it as it was. An empty
 * name is refused before anything is written: Done stays disabled, and the field says why.
 */
function NameField({
	kind,
	name,
	onDone,
	onCancel,
}: {
	readonly kind: "task" | "section";
	readonly name: string;
	readonly onDone: (name: string) => void;
	readonly onCancel: () => void;
}) {
	const [text, setText] = useState(name);
	const why = useId();
	const field = useRef<HTMLInputElement>(null);
	const finished = useRef(false);
	const empty = text.trim() === "";

	useLayoutEffect(() => {
		field.current?.focus();
		field.current?.select();
	}, []);

	const finish = (keep: boolean) => {
		if (finished.current) {
			return;
		}

		if (keep && empty) {
			return;
		}

		finished.current = true;

		if (keep) {
			onDone(text.trim());
		} else {
			onCancel();
		}
	};

	return (
		<div
			{...{ [OURS]: "" }}
			className="absolute top-[calc(50%-16px)] left-2 z-30 flex h-8 items-center gap-1"
			style={{ width: "max(calc(100% - 16px), 248px)" }}
			onPointerDown={(event) => event.stopPropagation()}
			onDoubleClick={(event) => event.stopPropagation()}
		>
			<input
				ref={field}
				type="text"
				aria-label={kind === "task" ? "Task name" : "Section name"}
				aria-invalid={empty}
				aria-describedby={empty ? why : undefined}
				value={text}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					// Typing here is the field's: no key reaches the chart or the diagram mode's shortcuts.
					event.stopPropagation();

					if (event.key === "Enter") {
						event.preventDefault();
						finish(true);
					} else if (event.key === "Escape") {
						event.preventDefault();
						finish(false);
					}
				}}
				onBlur={() => finish(!empty)}
				className="h-8 min-w-0 flex-1 rounded-lg border border-[#FFFFFF33] bg-[#18191D] px-2 text-[14px] leading-5 text-kumo-strong outline-none focus:border-[#FFFFFF99]"
			/>
			<button
				type="button"
				disabled={empty}
				onMouseDown={(event) => event.preventDefault()}
				onClick={() => finish(true)}
				className="h-8 shrink-0 rounded-lg bg-(--loopback-avatar-me) px-2.5 text-[14px] leading-5 font-medium text-(--loopback-avatar-me-text) disabled:opacity-40"
			>
				Done
			</button>
			{empty ? (
				<span
					id={why}
					className="absolute top-9 left-0 rounded-lg bg-[#26272DEB] px-2.5 py-1 text-[14px] leading-5 whitespace-nowrap text-kumo-default ring-1 ring-[#FFFFFF1F]"
				>
					{kind === "task" ? "A task needs a name." : "A section needs a name."}
				</span>
			) : null}
		</div>
	);
}
