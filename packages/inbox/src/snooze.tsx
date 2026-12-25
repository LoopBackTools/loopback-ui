import { DatePicker, DropdownMenu } from "@cloudflare/kumo";
import { Popover } from "@cloudflare/kumo/primitives/popover";
import { isSnoozed } from "@loopbacktools/client";
import type { ApiError, Ask } from "@loopbacktools/client";
import { WarningCircle } from "@phosphor-icons/react";
import { Cause, Effect, Exit } from "effect";
import type { Types } from "effect";
import { use, useId, useRef, useState } from "react";
import type { KnownAsk } from "./asks.ts";
import { busyButton } from "./busy.ts";
import { PutAway, useClient, useWallOver } from "./context.tsx";
import { useNow, useWide } from "./hooks.ts";
import { asker, useMe } from "./people.tsx";
import { reasonOf } from "./refusal.ts";
import { BottomSheet } from "./sheet.tsx";
import { snoozeChoices, untilLabel } from "./time.ts";
import { useWaiting, WaitingDot } from "./waiting.tsx";

/** The clock the boards draw on Snooze, on its button and in the phone's bar. */
function Clock({ size, stroke }: { readonly size: number; readonly stroke: number }) {
	return (
		<svg aria-hidden width={size} height={size} viewBox="0 0 24 24" className="shrink-0">
			<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth={stroke} />
			<path
				d="M12 7.5V12l3 2"
				fill="none"
				stroke="currentColor"
				strokeWidth={stroke}
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/** The calendar beside "Pick a date and time". */
function Calendar({ size }: { readonly size: number }) {
	return (
		<svg
			aria-hidden
			width={size}
			height={size}
			viewBox="0 0 24 24"
			className="shrink-0 text-(--loopback-header-button,#e4e4e7)"
		>
			<rect
				x="3.5"
				y="5"
				width="17"
				height="15"
				rx="3"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.9"
			/>
			<path
				d="M3.5 10h17M8 3v4M16 3v4"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.9"
				strokeLinecap="round"
			/>
		</svg>
	);
}

/** That a snoozed ask's menu opens, beside when it wakes, as EDG-0 draws it. */
function Caret() {
	return (
		<svg
			aria-hidden
			width="16"
			height="16"
			viewBox="0 0 24 24"
			className="shrink-0 text-kumo-subtle"
		>
			<path
				d="m6 9 6 6 6-6"
				fill="none"
				stroke="currentColor"
				strokeWidth="2.25"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/** The waiting dot, on the first line of the note that the agent keeps waiting. */
function NoteDot() {
	return (
		<span className="flex h-[22px] shrink-0 items-center">
			<WaitingDot />
		</span>
	);
}

/** Why a snooze or a wake didn't go, where the person asked for it; why sharing didn't, too. */
export function Failed({ failed }: { readonly failed: string | null }) {
	return failed === null ? null : (
		<span
			role="alert"
			className="flex min-w-0 items-center gap-1.5 text-[14px] leading-5 text-kumo-default"
		>
			<WarningCircle aria-hidden size={16} className="shrink-0" />
			<span>{failed}</span>
		</span>
	);
}

/** Snoozing an ask and waking it, for this person alone, and why the last try failed, if it did. */
interface Moves {
	readonly busy: boolean;
	readonly failed: string | null;
	/** Whether it went. */
	readonly snooze: (until: Date) => Promise<boolean>;
	readonly wake: () => Promise<boolean>;
}

/**
 * Snoozes and wakes `ask`. A snooze that went takes the person back to the inbox's home
 * (`PutAway`), however they snoozed it; one that failed leaves them on the ask, saying why. A
 * wake leaves them where they are, the card showing the ask awake as the inbox's feeds hear of it.
 */
const useMoves = (ask: KnownAsk): Moves => {
	const client = useClient();
	const home = use(PutAway);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);

	const run = async (call: Effect.Effect<Ask, ApiError>, undone: string): Promise<boolean> => {
		setBusy(true);
		setFailed(null);
		const exit = await Effect.runPromiseExit(call);
		setBusy(false);

		if (Exit.isSuccess(exit)) {
			return true;
		}

		setFailed(`It was not ${undone}. ${reasonOf(Cause.squash(exit.cause))}`);

		return false;
	};

	return {
		busy,
		failed,
		snooze: async (until) => {
			const went = await run(client.snooze(ask, until.toISOString()), "snoozed");

			if (went) {
				home();
			}

			return went;
		},
		wake: () => run(client.wake(ask), "unsnoozed"),
	};
};

/** What the menu and its phone sheet are drawn from. */
interface Parts {
	/** "Until Thu 09:00" while the ask is snoozed. */
	readonly until?: string;
	/** That the agent keeps waiting, while one does. */
	readonly note?: string;
	readonly moves: Moves;
}

/** A moment from a day and the time field's "HH:MM", in the person's own time zone. */
const momentOf = (day: Date, time: string): Date | undefined => {
	const found = /^(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(time);

	if (found === null) {
		return undefined;
	}

	return new Date(
		day.getFullYear(),
		day.getMonth(),
		day.getDate(),
		Number(found[1]),
		Number(found[2]),
	);
};

/** Midnight at the start of the day `moment` is in, `days` later. */
const dayOf = (moment: Date, days = 0) =>
	new Date(moment.getFullYear(), moment.getMonth(), moment.getDate() + days);

/**
 * "Pick a date and time": Kumo's calendar, from today on, and a time field, tomorrow at 09:00 to
 * start with. Snooze stays off while the moment picked is already past.
 */
function Picker({
	busy,
	onPick,
}: {
	readonly busy: boolean;
	readonly onPick: (until: Date) => void;
}) {
	const [today] = useState(() => dayOf(new Date()));
	const [day, setDay] = useState(() => dayOf(today, 1));
	const [time, setTime] = useState("09:00");
	const timeId = useId();
	const now = useNow();
	const until = momentOf(day, time);
	const ahead = until !== undefined && until.getTime() > now;

	return (
		<div className="flex flex-col gap-3 px-3 pt-1 pb-2">
			<DatePicker
				mode="single"
				required
				selected={day}
				onChange={setDay}
				disabled={{ before: today }}
				startMonth={today}
				defaultMonth={day}
				weekStartsOn={1}
				className="loopback-calendar self-center bg-transparent"
			/>
			<div className="flex items-center justify-between gap-3">
				<label htmlFor={timeId} className="text-[16px] leading-6 text-kumo-default">
					Time
				</label>
				<input
					id={timeId}
					type="time"
					required
					value={time}
					onChange={(event) => setTime(event.target.value)}
					className="h-10 rounded-lg border border-(--loopback-header-edge,#ffffff26) bg-(--loopback-button,#ffffff0d) px-3 text-[16px] leading-6 text-kumo-default tabular-nums [color-scheme:dark]"
				/>
			</div>
			<button
				type="button"
				{...busyButton({
					busy,
					disabled: !ahead,
					onClick: () => {
						if (until !== undefined && until.getTime() > Date.now()) {
							onPick(until);
						}
					},
				})}
				className={`${BUTTON} h-10 justify-center`}
			>
				Snooze
			</button>
		</div>
	);
}

/** The card header's buttons, as Archive is drawn and E8Q-0 and EDG-0 draw Snooze and Share. */
export const BUTTON =
	"flex shrink-0 items-center gap-2 rounded-lg border border-(--loopback-header-edge,#ffffff26) bg-(--loopback-button,#ffffff0d) px-3 text-[15px] leading-[22px] font-medium whitespace-nowrap text-(--loopback-header-button,#e4e4e7) transition-colors enabled:hover:bg-(--loopback-row-on,#ffffff17) disabled:opacity-60 aria-busy:opacity-60";

/**
 * Snooze while its menu is open, or the picker it opens, as E8Q-0 draws it: on a stronger fill with a
 * clearer edge. Each is a variant, so it outranks the button's own fill and edge.
 */
export const OPENED =
	"data-popup-open:border-(--loopback-header-open-edge,#ffffff4d) data-popup-open:bg-(--loopback-header-open,#ffffff1f) data-picking:border-(--loopback-header-open-edge,#ffffff4d) data-picking:bg-(--loopback-header-open,#ffffff1f)";

/** The menu's surface, and the picker's, as E8Q-0 draws it; the Share menu's, as EXI-0 does. */
export const MENU =
	"flex w-[340px] flex-col rounded-[14px] border border-(--loopback-snooze-edge,#ffffff1f) bg-(--loopback-snooze,#25262c) p-2 text-kumo-default shadow-[0_16px_48px_#00000099] ring-0 outline-none";

/** Keeps a menu inside a window too small for it, as a page zoomed far in is: it scrolls there. */
export const FITTED = "max-h-(--available-height) max-w-(--available-width) overflow-y-auto";

/** What the menu's times are for, at its top, as "Share with" heads the Share menu. */
export const MENU_TITLE =
	"px-3 pt-2 pb-1.5 text-[15px] leading-[22px] font-semibold text-kumo-subtle";

/** A row of the menu, Kumo's item set as E8Q-0 sets it; a choice's has its time on the right. */
const ITEM =
	"flex h-11 cursor-pointer items-center rounded-lg px-3 py-0 text-[16px] leading-6 text-kumo-default data-highlighted:bg-(--loopback-snooze-on,#ffffff14)";

export const RULE = "mx-1 my-1.5 h-px bg-(--loopback-rule,#ffffff14)";

/** When a choice wakes the ask, beside it. */
const WHEN = "shrink-0 text-[15px] leading-[22px] text-kumo-subtle tabular-nums";

const NOTE =
	"flex items-start gap-2.5 px-3 pt-2 pb-1.5 text-[15px] leading-[22px] text-(--loopback-snooze-note,#c4c4c8)";

/** A row of the phone's sheet, as EPD-0 sets it; a choice's has its time on the right. */
const SHEET_ITEM =
	"flex h-[52px] w-full shrink-0 cursor-pointer items-center gap-3 rounded-[10px] px-3 text-left text-[17px] leading-6 text-kumo-default transition-colors hover:bg-(--loopback-snooze-on,#ffffff14) disabled:opacity-60 aria-busy:opacity-60";

export const SHEET_RULE = "mx-3 my-1.5 h-px shrink-0 border-0 bg-(--loopback-rule,#ffffff14)";

/**
 * Snooze: the button in the card's header with its menu under it, as E8Q-0 draws it, and on a phone the
 * clock in the bar at the top with the menu as a sheet from the foot of the screen, with the same items,
 * as EPD-0 draws it. "Pick a date and time" closes the menu and opens the picker where it was; the sheet
 * holds it itself. While the ask is snoozed the button says until when.
 *
 * It is the same button in both, and what is open stays what it was opened as: somebody who zooms in to
 * read the menu, or turns their phone, still has it.
 */
function Snooze({ until, note, moves }: Parts) {
	const wide = useWide();
	const trigger = useRef<HTMLButtonElement>(null);
	const [open, setOpen] = useState<"menu" | "picker" | "sheet" | null>(null);
	/** Whether the sheet shows the picker. */
	const [picking, setPicking] = useState(false);
	// Whether something was open as the button was pressed: the press then only closes it.
	const wasOpen = useRef(false);
	const noteId = useId();
	// The times offered are from when they were opened.
	const [opened, setOpened] = useState(() => Date.now());
	const now = new Date(opened);

	const show = (what: "menu" | "sheet") => {
		setOpened(Date.now());
		setOpen(what);
	};

	/** Closes `what`, unless something else has opened since. */
	const shut = (what: "menu" | "picker") => setOpen((was) => (was === what ? null : was));

	const close = () => {
		setOpen(null);
		setPicking(false);
	};

	/** Closes the sheet once the move went; where it failed, the sheet says why. */
	const settle = (move: Promise<boolean>) => {
		void move.then((went) => {
			if (went) {
				close();
			}
		});
	};

	/** The menu closes as its item is pressed; on a phone, which has no room for why it failed, the sheet says it. */
	const fromMenu = (move: Promise<boolean>) => {
		void move.then((went) => {
			if (!went && !wide) {
				show("sheet");
			}
		});
	};

	return (
		<>
			{wide && open !== "sheet" ? <Failed failed={moves.failed} /> : null}
			<DropdownMenu
				open={open === "menu"}
				onOpenChange={(next) => {
					if (!next) {
						shut("menu");
					} else if (wide && !moves.busy) {
						show("menu");
					}
				}}
			>
				<DropdownMenu.Trigger>
					<button
						ref={trigger}
						type="button"
						// Its menu gives it the focus back as a choice is made, and it keeps it while that is
						// kept: it is said to be busy, not disabled (`busyButton`), and opens nothing.
						aria-busy={moves.busy || undefined}
						aria-disabled={moves.busy || undefined}
						aria-label={wide || until !== undefined ? undefined : "Snooze"}
						{...(wide ? {} : { "aria-haspopup": "dialog", "aria-expanded": open !== null })}
						data-picking={open === "picker" ? "" : undefined}
						onPointerDown={() => {
							wasOpen.current = open !== null;
						}}
						onKeyDown={() => {
							// A pointer that was dragged off the button before it was let go made no click.
							wasOpen.current = false;
						}}
						onClick={() => {
							if (!wide && !wasOpen.current && !moves.busy) {
								show("sheet");
							}

							wasOpen.current = false;
						}}
						className={
							wide
								? `${BUTTON} ${OPENED} h-9`
								: `flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-[10px] bg-(--loopback-bar-button,#ffffff1f) text-[15px] leading-[22px] font-medium whitespace-nowrap text-kumo-default aria-busy:opacity-60 ${
										until === undefined ? "" : "px-3"
									}`
						}
					>
						<Clock size={wide ? 16 : 22} stroke={wide ? 2 : 1.9} />
						{until ?? (wide ? "Snooze" : null)}
						{until === undefined || !wide ? null : <Caret />}
					</button>
				</DropdownMenu.Trigger>
				<DropdownMenu.Portal>
					<DropdownMenu.Positioner side="bottom" align="end" sideOffset={7} className="z-50">
						<DropdownMenu.Popup
							className={`${MENU} ${FITTED}`}
							{...(note === undefined ? {} : { "aria-describedby": noteId })}
						>
							{until === undefined ? null : (
								<>
									<DropdownMenu.Item className={ITEM} onClick={() => fromMenu(moves.wake())}>
										Unsnooze
									</DropdownMenu.Item>
									<DropdownMenu.Separator className={RULE} />
								</>
							)}
							<DropdownMenu.Group className="flex flex-col">
								<DropdownMenu.Label className={MENU_TITLE}>Snooze until</DropdownMenu.Label>
								{snoozeChoices(now).map((choice) => (
									<DropdownMenu.Item
										key={choice.label}
										className={`${ITEM} justify-between gap-3`}
										onClick={() => fromMenu(moves.snooze(choice.until))}
									>
										<span>{choice.label}</span>{" "}
										<span className={WHEN}>{untilLabel(choice.until.toISOString(), now)}</span>
									</DropdownMenu.Item>
								))}
							</DropdownMenu.Group>
							<DropdownMenu.Separator className={RULE} />
							<DropdownMenu.Item className={`${ITEM} gap-2.5`} onClick={() => setOpen("picker")}>
								<Calendar size={18} />
								Pick a date and time
							</DropdownMenu.Item>
							{note === undefined ? null : (
								<>
									<DropdownMenu.Separator className={RULE} />
									<p id={noteId} className={NOTE}>
										<NoteDot />
										{note}
									</p>
								</>
							)}
						</DropdownMenu.Popup>
					</DropdownMenu.Positioner>
				</DropdownMenu.Portal>
			</DropdownMenu>
			<Popover.Root
				open={open === "picker"}
				onOpenChange={(next) => {
					if (!next) {
						shut("picker");
					}
				}}
			>
				<Popover.Portal>
					<Popover.Positioner
						anchor={trigger}
						side="bottom"
						align="end"
						sideOffset={7}
						className="z-50"
					>
						<Popover.Popup className={`${MENU} ${FITTED}`}>
							<Popover.Title className={MENU_TITLE}>Pick a date and time</Popover.Title>
							{wide || moves.failed === null ? null : (
								<div className="px-3 pb-2">
									<Failed failed={moves.failed} />
								</div>
							)}
							<Picker
								busy={moves.busy}
								onPick={(at) => {
									void moves.snooze(at).then((went) => {
										if (went) {
											shut("picker");
										}
									});
								}}
							/>
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
			<BottomSheet
				menu
				open={open === "sheet"}
				onClose={close}
				title={picking ? "Pick a date and time" : (until ?? "Snooze until")}
			>
				{moves.failed === null ? null : (
					<div className="px-3 pb-2">
						<Failed failed={moves.failed} />
					</div>
				)}
				{picking ? (
					<Picker busy={moves.busy} onPick={(at) => settle(moves.snooze(at))} />
				) : (
					<div className="flex flex-col">
						{until === undefined ? null : (
							<>
								<button
									type="button"
									{...busyButton({
										busy: moves.busy,
										disabled: false,
										onClick: () => settle(moves.wake()),
									})}
									className={SHEET_ITEM}
								>
									Unsnooze
								</button>
								<hr className={SHEET_RULE} />
							</>
						)}
						{snoozeChoices(now).map((choice) => (
							<button
								key={choice.label}
								type="button"
								{...busyButton({
									busy: moves.busy,
									disabled: false,
									onClick: () => settle(moves.snooze(choice.until)),
								})}
								className={`${SHEET_ITEM} justify-between`}
							>
								<span>{choice.label}</span>{" "}
								<span className="shrink-0 text-[16px] leading-6 text-kumo-subtle tabular-nums">
									{untilLabel(choice.until.toISOString(), now)}
								</span>
							</button>
						))}
						<hr className={SHEET_RULE} />
						<button
							type="button"
							disabled={moves.busy}
							onClick={() => setPicking(true)}
							className={SHEET_ITEM}
						>
							<Calendar size={20} />
							Pick a date and time
						</button>
						{note === undefined ? null : (
							<>
								<hr className={SHEET_RULE} />
								<p className="flex items-start gap-2.5 px-3 pt-2.5 text-[15px] leading-[22px] text-(--loopback-snooze-note,#c4c4c8)">
									<NoteDot />
									{note}
								</p>
							</>
						)}
					</div>
				)}
			</BottomSheet>
		</>
	);
}

/**
 * Snooze, for the person alone: "Snooze", or "Until Thu 09:00" while the ask is snoozed, which wakes
 * then without a reload. Its menu (a sheet on a phone) offers the board's times, "Pick a date and
 * time", and while an agent waits on the ask the note that it keeps waiting; while the ask is
 * snoozed, Unsnooze first, which wakes it now. Once a snooze goes, the person is back at the inbox's
 * home: on a phone the list, on a wide screen the list beside whatever the home opens by itself.
 */
export function SnoozeButton({ ask }: { readonly ask: KnownAsk }) {
	const walled = useWallOver(ask) !== null;
	const me = useMe();
	const now = useNow([ask]);
	const moves = useMoves(ask);
	const waiting = useWaiting(ask);
	const said: Types.Mutable<Pick<Parts, "until" | "note">> = {};

	if (isSnoozed(ask, now) && ask.snoozedUntil !== undefined) {
		said.until = `Until ${untilLabel(ask.snoozedUntil, new Date(now))}`;
	}

	if (waiting !== null) {
		said.note = `${asker(ask, me)} keeps waiting while it's snoozed.`;
	}

	const parts: Parts = { ...said, moves };

	// Nothing moves on a walled ask.
	if (walled) {
		return null;
	}

	return <Snooze {...parts} />;
}
