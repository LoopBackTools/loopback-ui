import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { DropdownMenu } from "@cloudflare/kumo";
import { askKey } from "@loopbacktools/client";
import type { ApiError, Audience, Group, GroupList } from "@loopbacktools/client";
import { Cause, Effect, Exit, Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { use, useId, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { isPermission, isPlan, refOf } from "./asks.ts";
import type { KnownAsk } from "./asks.ts";
import { TellAsk, useClient, useGroupsAgain, useSignInAgainPort } from "./context.tsx";
import { useWide } from "./hooks.ts";
import { useMoves } from "./people.tsx";
import { BottomSheet } from "./sheet.tsx";
import { BUTTON, Failed, MENU, MENU_TITLE, OPENED, RULE, SHEET_RULE } from "./snooze.tsx";
import { groupsAtom, peopleAtom } from "./state.ts";

/** Whom the owner shares an ask with, and whether they may answer it, as the Share menu holds it. */
export interface Chosen {
	/** Everyone in the workspace. */
	readonly everyone: boolean;
	/** Groups, by id. */
	readonly groups: ReadonlyArray<string>;
	/** Whether they may give it a final answer, or only see it and ask back. */
	readonly canDecide: boolean;
}

const chosenOf = (audience: Audience): Chosen => ({
	everyone: audience.workspace,
	groups: audience.groups,
	canDecide: audience.canDecide,
});

/**
 * The audience the menu's choices send: the groups `/groups` still lists (`known`), each once, as a
 * group since removed would have Loopback refuse the whole of it; and on a hook's ask, a permission
 * prompt or a plan, never `canDecide`, as only the owner answers what their Claude Code asks.
 */
export const audienceOf = (
	chosen: Chosen,
	known: ReadonlyArray<Group>,
	hook: boolean,
): Audience => {
	const listed = new Set(known.map((group) => group.id));

	return {
		workspace: chosen.everyone,
		groups: [...new Set(chosen.groups)].filter((id) => listed.has(id)),
		canDecide: chosen.canDecide && !hook,
	};
};

/**
 * An audience as the wire takes it, its lists copied mutable, `people` kept out where the audience
 * leaves it out.
 */
export const writableAudience = (audience: Audience) => {
	const copy = {
		workspace: audience.workspace,
		groups: [...audience.groups],
		canDecide: audience.canDecide,
	};

	if (audience.people === undefined) {
		return copy;
	}

	return { ...copy, people: [...audience.people] };
};

/** Whom an audience reaches, in a word or two, or `null` for no one: as `shareLabel` names it. */
const sharedWith = (audience: Audience, groups: ReadonlyArray<Group>): string | null => {
	if (audience.workspace) {
		return "Everyone";
	}

	const names = audience.groups.flatMap((id) => {
		const group = groups.find((each) => each.id === id);

		return group === undefined ? [] : [group.name];
	});

	const [first, ...rest] = names;

	if (first === undefined) {
		return null;
	}

	return rest.length === 0 ? first : `${first} +${rest.length}`;
};

/**
 * What the Share button says: "Share" while the ask is shared with no one; otherwise "Everyone", its
 * one group's name, or its first group's and how many more ("Design +2"). A group `groups` doesn't
 * list, one since removed, names no one.
 */
export const shareLabel = (audience: Audience, groups: ReadonlyArray<Group>): string =>
	sharedWith(audience, groups) ?? "Share";

/** Whether two audiences reach the same people the same way. */
const sameAudience = (a: Audience, b: Audience): boolean =>
	a.workspace === b.workspace &&
	a.canDecide === b.canDecide &&
	a.groups.length === b.groups.length &&
	a.groups.every((id) => b.groups.includes(id));

/** Whether an audience reaches no one. */
const nobody = (audience: Audience): boolean => !audience.workspace && audience.groups.length === 0;

/** The groups of a workspace not asked for: nothing on screen needs their names. */
const UNREAD = Atom.make(AsyncResult.initial<GroupList, ApiError>());

/** The workspace's groups as the Share control reads them. */
interface Groups {
	/** Once `/groups` has listed them. */
	readonly groups: ReadonlyArray<Group> | undefined;
	/** Why they didn't load, where they didn't. */
	readonly failed: string | null;
	/** Asks for them afresh. */
	readonly refresh: () => void;
}

/**
 * The workspace's groups, once `/groups` has listed them (the last list while it is asked again), or
 * why it couldn't. Asked for only while `wanted`: an ask shared with no group needs no names, so
 * most asks open without the request.
 */
const useGroups = (wanted: boolean): Groups => {
	const client = useClient();
	const registry = use(RegistryContext);
	const result = useAtomValue(wanted ? groupsAtom(client) : UNREAD);
	// Through the registry, not `useAtomRefresh`, which would ask for them whether wanted or not.
	const refresh = () => registry.refresh(groupsAtom(client));
	const groups = Option.getOrUndefined(AsyncResult.value(result))?.groups;

	const failed =
		groups === undefined && AsyncResult.isFailure(result)
			? `The groups didn't load: ${Option.match(AsyncResult.error(result), {
					onNone: () => "no reason given",
					onSome: (error) => error.message,
				})}`
			: null;

	return { groups, failed, refresh };
};

/** How many people the workspace lists, as the Share control reads it. */
interface Listed {
	/** Whether `/people` has answered, or failed. */
	readonly settled: boolean;
	/** How many it lists; -1 until it says. */
	readonly count: number;
}

/**
 * How many people the workspace lists, once it says, and whether it lists none at all: a deployment
 * whose gate names no one up front has no one to put in a group, so it has no groups to offer.
 */
const usePeople = (): Listed => {
	const result = useAtomValue(peopleAtom(useClient()));

	if (AsyncResult.isSuccess(result)) {
		return { settled: true, count: result.value.people.length };
	}

	// Where it can't say, groups are offered as on any deployment: only a list of no one rules them out.
	return { settled: AsyncResult.isFailure(result), count: -1 };
};

/** An ask's sharing, as the Share menu and its phone sheet are drawn from it. */
interface Sharing {
	/** What the button says (`shareLabel`). */
	readonly label: string;
	/** Whether the ask is shared with anyone. */
	readonly shared: boolean;
	/** The choices as the person last made them, or as Loopback last said. */
	readonly chosen: Chosen;
	/** Whether a hook opened the ask: those it is shared with can only see it. */
	readonly hook: boolean;
	/** The workspace's groups, once listed. */
	readonly groups: ReadonlyArray<Group> | undefined;
	/** Why the groups didn't load, where they didn't. */
	readonly groupsFailed: string | null;
	/** While a change is on its way. */
	readonly busy: boolean;
	/** Why the last change didn't go, where it didn't. */
	readonly failed: string | null;
	/** Makes a change, sent at once. */
	readonly change: (next: Chosen) => void;
	/** Whether the menu, or the phone's sheet, is open. */
	readonly open: boolean;
	/** Opens it, asking for the groups afresh, or closes it. */
	readonly setOpen: (open: boolean) => void;
}

/**
 * Shares `ask` as the person chooses, each change sent as they make it, through the host's
 * sign-in-again: changing who may answer it needs a recent sign-in. Each send reads `/groups` again
 * first, for the menu too, and drops the groups it no longer lists, one removed while the menu was
 * open among them. A stale sign-in has the host ask the person to sign in again, and
 * changes nothing here, saying nothing: the menu closes for the host's prompt, to be opened again
 * once they have signed in. Any other refusal says why, in one line. Whether they may
 * answer means nothing while the ask is shared with no one, so a choice of it then is held until
 * someone is chosen.
 */
const useSharing = (ask: KnownAsk): Sharing => {
	const client = useClient();
	const signInAgain = useSignInAgainPort();
	const groupsAgain = useGroupsAgain();
	const tell = use(TellAsk);
	const hook = isPermission(ask) || isPlan(ask);
	const [open, setOpenState] = useState(false);
	// Whether the menu has been opened: its groups are read from then on, as it closes too.
	const [opened, setOpened] = useState(false);
	// The audience as Loopback last said, by the inbox's feeds or a change's answer.
	const [current, setCurrent] = useState<Audience>(ask.audience);
	const [heard, setHeard] = useState<Audience>(ask.audience);
	const [pending, setPending] = useState<Chosen | null>(null);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);

	if (!sameAudience(heard, ask.audience)) {
		setHeard(ask.audience);
		setCurrent(ask.audience);
		setPending(null);
	}

	// Names for the button where the ask is shared with groups, and the choices once the menu opens.
	const wanted = opened || current.groups.length > 0;
	const { groups, failed: groupsFailed, refresh } = useGroups(wanted);

	const known = groups ?? [];
	const label = sharedWith(current, known);
	const chosen = pending ?? chosenOf(current);

	const change = (next: Chosen) => {
		if (groups === undefined || busy) {
			return;
		}

		const shown = audienceOf(next, groups, hook);

		if (nobody(shown) && nobody(audienceOf(chosenOf(current), groups, hook))) {
			setPending(next);

			return;
		}

		setPending(next);
		setBusy(true);
		setFailed(null);

		// What is sent names only the groups `/groups` lists now, read as it is sent.
		const sending = Effect.flatMap(groupsAgain, (fresh) => {
			const audience = audienceOf(next, fresh.groups, hook);

			return Effect.map(
				signInAgain(client.setAudience(refOf(ask), writableAudience(audience))),
				(answer) => ({ audience, answer }),
			);
		});

		void Effect.runPromiseExit(sending).then((exit) => {
			setBusy(false);
			setPending(null);

			if (Exit.isFailure(exit)) {
				const failure = Cause.squash(exit.cause);

				setFailed(
					`It was not ${nobody(shown) ? "unshared" : "shared"}: ${
						failure instanceof Error ? failure.message : "no reason given"
					}`,
				);

				return;
			}

			const { audience, answer } = exit.value;

			// None: the sign-in was stale, and the host is asking the person to sign in again.
			if (Option.isNone(answer)) {
				setOpenState(false);

				return;
			}

			const answered = answer.value;
			setCurrent("audience" in answered ? answered.audience : audience);
			tell(answered);
		});
	};

	const setOpen = (next: boolean) => {
		// Asked for afresh as the menu opens, so groups removed since aren't offered: by a request of
		// its own where they weren't wanted until now.
		if (next && wanted) {
			refresh();
		}

		if (next) {
			setOpened(true);
		}

		setOpenState(next);
	};

	return {
		label: label ?? "Share",
		shared: label !== null,
		chosen,
		hook,
		groups,
		groupsFailed,
		busy,
		failed,
		change,
		open,
		setOpen,
	};
};

/** The people the boards draw on Share, on its button, in the phone's bar and beside a closed ask. */
function People({ size, stroke }: { readonly size: number; readonly stroke: number }) {
	return (
		<svg aria-hidden width={size} height={size} viewBox="0 0 24 24" className="shrink-0">
			<circle cx="9" cy="8.5" r="3.5" fill="none" stroke="currentColor" strokeWidth={stroke} />
			<path
				d="M2.5 19.5c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5"
				fill="none"
				stroke="currentColor"
				strokeWidth={stroke}
				strokeLinecap="round"
			/>
			<path
				d="M15.5 4.6a3.5 3.5 0 0 1 0 7.8M18.2 14.8c1.7.8 2.9 2.4 3.3 4.7"
				fill="none"
				stroke="currentColor"
				strokeWidth={stroke}
				strokeLinecap="round"
			/>
		</svg>
	);
}

/** A choice's box, ticked or empty, as EXI-0 draws it at 18 and FDW-0 on a phone at 22. */
function Box({ on, phone }: { readonly on: boolean; readonly phone: boolean }) {
	const box = phone ? "size-[22px] rounded-md" : "size-[18px] rounded-[5px]";

	return on ? (
		<span
			aria-hidden
			className={`flex shrink-0 items-center justify-center bg-(--loopback-box-on,#f5f5f5) ${box}`}
		>
			<svg width={phone ? 14 : 12} height={phone ? 14 : 12} viewBox="0 0 24 24">
				<path
					d="M5 12.5l4.5 4.5L19 7.5"
					fill="none"
					stroke="var(--loopback-box-tick,#121215)"
					strokeWidth="3.2"
					strokeLinecap="round"
					strokeLinejoin="round"
				/>
			</svg>
		</span>
	) : (
		<span
			aria-hidden
			className={`shrink-0 border-[1.5px] border-(--loopback-box-edge,#ffffff4d) ${box}`}
		/>
	);
}

/** The magnifier in "Find a group". */
function Magnifier({ size }: { readonly size: number }) {
	return (
		<svg
			aria-hidden
			width={size}
			height={size}
			viewBox="0 0 24 24"
			className="shrink-0 text-(--loopback-find-hint,#8b8b93)"
		>
			<circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
			<path
				d="m16 16 4 4"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
			/>
		</svg>
	);
}

/** How many groups the list shows, and how many more "Show N more" adds. */
const PAGE = 20;

/** What a list of choices shows: the groups to offer, filtered, a page at a time. */
interface Offered {
	/** Whether the menu's choices can be made: the groups are listed, and whether anyone is. */
	readonly ready: boolean;
	/** How many people the workspace lists, beside Everyone; none where it lists no one. */
	readonly everyone: number | undefined;
	/** Whether to offer groups at all: not where the workspace lists no one. */
	readonly offer: boolean;
	readonly query: string;
	readonly setQuery: (query: string) => void;
	/** The groups shown, of those the search matches. */
	readonly shown: ReadonlyArray<Group>;
	/** How many "Show N more" adds, or 0 where every match is shown. */
	readonly more: number;
	readonly showMore: () => void;
}

/**
 * The groups a menu or sheet offers: those whose name holds what the person typed into "Find a
 * group", in any case, 20 at a time. None at all where the workspace lists no one.
 */
const useOffered = (sharing: Sharing): Offered => {
	const people = usePeople();
	const [query, setQueryState] = useState("");
	const [pages, setPages] = useState(1);
	const words = query.trim().toLowerCase();

	const matched = (sharing.groups ?? []).filter((group) =>
		group.name.toLowerCase().includes(words),
	);

	const shown = matched.slice(0, pages * PAGE);

	return {
		ready: sharing.groups !== undefined && people.settled && !sharing.busy,
		everyone: people.count > 0 ? people.count : undefined,
		offer: people.settled && people.count !== 0 && (sharing.groups ?? []).length > 0,
		query,
		setQuery: (next) => {
			setQueryState(next);
			setPages(1);
		},
		shown,
		more: Math.min(PAGE, matched.length - shown.length),
		showMore: () => setPages((was) => was + 1),
	};
};

/** Ticks a group, or unticks it. */
const toggled = (chosen: Chosen, id: string, on: boolean): Chosen => ({
	...chosen,
	groups: on ? [...chosen.groups, id] : chosen.groups.filter((each) => each !== id),
});

/** What "They can" offers: Answer or See and ask back; on a hook's ask, Can see alone. */
const CAN = [
	{ value: "answer", label: "Answer" },
	{ value: "ask", label: "See and ask back" },
] as const;

const SEE_ONLY = [{ value: "see", label: "Can see" }] as const;

/** The line under "Can see" on a hook's ask. */
const HOOK_LINE = "Only you answer what your Claude Code asks.";

/** What "They can" is set to, by the value of its choice. */
const canOf = (sharing: Sharing): string =>
	sharing.hook ? "see" : sharing.chosen.canDecide ? "answer" : "ask";

/**
 * Keys typed into "Find a group" are its own, not the menu's, which would take a letter as a jump to
 * the item it begins; Escape still closes the menu, and the arrows move into its items.
 */
const ownKeys = (event: KeyboardEvent<HTMLInputElement>) => {
	if (!["Escape", "ArrowDown", "ArrowUp", "Tab"].includes(event.key)) {
		event.stopPropagation();
	}
};

/**
 * A row of the Share menu, Kumo's item set as EXI-0 sets it, filled while ticked. Kumo's checkbox item
 * draws a tick of its own while ticked, its one child that says it is (`*:data-checked`), which the
 * row hides for the board's box; nor does a row dim while a change is on its way.
 */
const ROW =
	"flex h-11 shrink-0 cursor-pointer items-center gap-3 rounded-lg px-3 py-0 text-[16px] leading-6 text-kumo-default outline-none data-checked:bg-(--loopback-snooze-on,#ffffff14) data-disabled:cursor-default data-disabled:opacity-100 data-highlighted:bg-(--loopback-snooze-on,#ffffff14) *:data-checked:hidden";

/** How many people a choice reaches, beside it. */
const COUNT = "shrink-0 text-[15px] leading-[22px] text-kumo-subtle tabular-nums";

/** "They can"'s choices, side by side on a quieter field, as EXI-0 draws them. */
const SEGMENTS =
	"flex gap-[3px] rounded-[9px] border border-(--loopback-snooze-edge,#ffffff1f) bg-(--loopback-button,#ffffff0a) p-[3px]";

/**
 * One of "They can"'s choices, Kumo's radio item set as EXI-0 sets it: filled while chosen, which a
 * highlight keeps, and ringed while highlighted. The fill goes by whether it is chosen, not by Kumo's
 * highlight, so the two never contend for the background.
 */
const SEGMENT =
	"flex h-9 flex-1 basis-0 cursor-pointer items-center justify-center rounded-md px-0 py-0 text-[15px] leading-[22px] font-medium whitespace-nowrap outline-none data-disabled:cursor-default data-disabled:opacity-100 data-highlighted:ring-1 data-highlighted:ring-(--loopback-header-open-edge,#ffffff4d)";

const SEGMENT_ON =
	"bg-(--loopback-header-open,#ffffff1f) text-kumo-default data-highlighted:bg-(--loopback-header-open,#ffffff1f)";

const SEGMENT_OFF = "text-kumo-subtle data-highlighted:bg-transparent";

const NOTE_LINE = "text-[15px] leading-[22px] text-(--loopback-snooze-note,#c4c4c8)";

/**
 * Share on a wide screen: the button in the card's header, beside Snooze, and its menu under it, as
 * EXI-0 draws it. The button says whom the ask is shared with (FA3-0's "Design"), or "Share".
 */
export function ShareMenu({ sharing }: { readonly sharing: Sharing }) {
	return (
		<>
			<Failed failed={sharing.failed} />
			<DropdownMenu open={sharing.open} onOpenChange={sharing.setOpen}>
				<DropdownMenu.Trigger>
					<button
						type="button"
						aria-label={sharing.shared ? `Shared with ${sharing.label}` : undefined}
						className={`${BUTTON} ${OPENED} h-9`}
					>
						<People size={16} stroke={2} />
						{sharing.label}
					</button>
				</DropdownMenu.Trigger>
				<DropdownMenu.Portal>
					<DropdownMenu.Positioner side="bottom" align="end" sideOffset={7} className="z-50">
						<DropdownMenu.Popup className={`${MENU} max-h-(--available-height) overflow-y-auto`}>
							<MenuChoices sharing={sharing} />
						</DropdownMenu.Popup>
					</DropdownMenu.Positioner>
				</DropdownMenu.Portal>
			</DropdownMenu>
		</>
	);
}

/** The Share menu's choices, as EXI-0 draws them. */
function MenuChoices({ sharing }: { readonly sharing: Sharing }) {
	const offered = useOffered(sharing);
	const { chosen, change } = sharing;
	const off = !offered.ready;

	return (
		<>
			<DropdownMenu.Group className="flex flex-col">
				<DropdownMenu.Label className={MENU_TITLE}>Share with</DropdownMenu.Label>
				<DropdownMenu.CheckboxItem
					checked={chosen.everyone}
					disabled={off}
					onCheckedChange={(on) => change({ ...chosen, everyone: on })}
					className={ROW}
				>
					<Box on={chosen.everyone} phone={false} />
					<span className="min-w-0 flex-1">Everyone in this workspace</span>
					{offered.everyone === undefined ? null : (
						<>
							{" "}
							<span className={COUNT}>{offered.everyone}</span>
						</>
					)}
				</DropdownMenu.CheckboxItem>
			</DropdownMenu.Group>
			{offered.offer ? (
				<>
					<DropdownMenu.Separator className={RULE} />
					<label className="mx-1 mb-1.5 flex h-10 shrink-0 items-center gap-2.5 rounded-lg border border-(--loopback-find-edge,#ffffff1a) bg-(--loopback-find,#ffffff0a) px-3">
						<Magnifier size={15} />
						<input
							type="text"
							aria-label="Find a group"
							placeholder="Find a group"
							value={offered.query}
							onChange={(event) => offered.setQuery(event.target.value)}
							onKeyDown={ownKeys}
							className="min-w-0 flex-1 bg-transparent text-[15px] leading-[22px] text-kumo-default outline-none placeholder:text-(--loopback-find-hint,#8b8b93)"
						/>
					</label>
					{/* Seven rows at most, scrolling, so "They can" stays in view beside a long list. */}
					<DropdownMenu.Group className="flex max-h-[308px] shrink-0 flex-col overflow-y-auto">
						{offered.shown.map((group) => {
							const on = chosen.groups.includes(group.id);

							return (
								<DropdownMenu.CheckboxItem
									key={group.id}
									checked={on}
									disabled={off}
									onCheckedChange={(next) => change(toggled(chosen, group.id, next))}
									className={ROW}
								>
									<Box on={on} phone={false} />
									<span className="min-w-0 flex-1 truncate">{group.name}</span>{" "}
									<span className={COUNT}>{group.members.length}</span>
								</DropdownMenu.CheckboxItem>
							);
						})}
						{offered.more === 0 ? null : (
							<DropdownMenu.Item
								closeOnClick={false}
								onClick={offered.showMore}
								className={`${ROW} text-[15px] leading-[22px] font-medium text-kumo-subtle`}
							>
								Show {offered.more} more
							</DropdownMenu.Item>
						)}
					</DropdownMenu.Group>
				</>
			) : null}
			{sharing.groupsFailed === null ? null : (
				<div className="px-3 py-1.5">
					<Failed failed={sharing.groupsFailed} />
				</div>
			)}
			<DropdownMenu.Separator className={RULE} />
			<DropdownMenu.Group className="flex flex-col gap-2.5 px-3 pt-2 pb-1.5">
				<DropdownMenu.Label className="text-[15px] leading-[22px] font-semibold text-kumo-subtle">
					They can
				</DropdownMenu.Label>
				<DropdownMenu.RadioGroup
					value={canOf(sharing)}
					disabled={off}
					onValueChange={(value) => {
						if (!sharing.hook) {
							change({ ...chosen, canDecide: value === "answer" });
						}
					}}
					className={SEGMENTS}
				>
					{(sharing.hook ? SEE_ONLY : CAN).map((can) => (
						<DropdownMenu.RadioItem
							key={can.value}
							value={can.value}
							className={`${SEGMENT} ${canOf(sharing) === can.value ? SEGMENT_ON : SEGMENT_OFF}`}
						>
							{can.label}
						</DropdownMenu.RadioItem>
					))}
				</DropdownMenu.RadioGroup>
				{sharing.hook ? <p className={NOTE_LINE}>{HOOK_LINE}</p> : null}
			</DropdownMenu.Group>
		</>
	);
}

/** A row of the phone's sheet, as FDW-0 sets it, filled while ticked. */
const SHEET_ROW =
	"flex h-[52px] w-full shrink-0 cursor-pointer items-center gap-3.5 rounded-[10px] px-3 text-left text-[17px] leading-6 text-kumo-default transition-colors hover:bg-(--loopback-snooze-on,#ffffff14) disabled:cursor-default aria-checked:bg-(--loopback-snooze-on,#ffffff14)";

const SHEET_COUNT = "shrink-0 text-[16px] leading-6 text-kumo-subtle tabular-nums";

const SHEET_SEGMENT =
	"flex h-11 flex-1 basis-0 cursor-pointer items-center justify-center rounded-lg text-[16px] leading-6 font-medium whitespace-nowrap text-kumo-subtle disabled:cursor-default aria-checked:bg-(--loopback-header-open,#ffffff1f) aria-checked:text-kumo-default";

/** A choice of who, on the phone's sheet: a box, a name and how many it reaches. */
function SheetChoice({
	on,
	disabled,
	onToggle,
	count,
	children,
}: {
	readonly on: boolean;
	readonly disabled: boolean;
	readonly onToggle: () => void;
	readonly count: number | undefined;
	readonly children: ReactNode;
}) {
	return (
		<button
			type="button"
			role="checkbox"
			aria-checked={on}
			disabled={disabled}
			onClick={onToggle}
			className={SHEET_ROW}
		>
			<Box on={on} phone />
			<span className="min-w-0 flex-1 truncate">{children}</span>
			{count === undefined ? null : (
				<>
					{" "}
					<span className={SHEET_COUNT}>{count}</span>
				</>
			)}
		</button>
	);
}

/**
 * Share on a phone: the people in the bar at the top, beside Snooze, and the menu as a sheet from the
 * foot of the screen with the same choices, as FDW-0 draws it. While the ask is shared, the bar says
 * with whom. The sheet stays open as each change goes, as the menu does.
 */
export function ShareSheet({ sharing }: { readonly sharing: Sharing }) {
	return (
		<>
			<button
				type="button"
				aria-label={sharing.shared ? `Shared with ${sharing.label}` : "Share"}
				aria-haspopup="dialog"
				aria-expanded={sharing.open}
				onClick={() => sharing.setOpen(true)}
				className={`flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-[10px] bg-(--loopback-bar-button,#ffffff1f) text-[15px] leading-[22px] font-medium whitespace-nowrap text-kumo-default ${
					sharing.shared ? "max-w-40 px-3" : ""
				}`}
			>
				<People size={22} stroke={1.9} />
				{sharing.shared ? <span className="min-w-0 truncate">{sharing.label}</span> : null}
			</button>
			<BottomSheet
				menu
				open={sharing.open}
				onClose={() => sharing.setOpen(false)}
				title="Share with"
			>
				{sharing.failed === null ? null : (
					<div className="px-3 pb-2">
						<Failed failed={sharing.failed} />
					</div>
				)}
				<SheetChoices sharing={sharing} />
			</BottomSheet>
		</>
	);
}

/** The Share sheet's choices: the menu's, at a thumb's size, as FDW-0 draws them. */
function SheetChoices({ sharing }: { readonly sharing: Sharing }) {
	const offered = useOffered(sharing);
	const { chosen, change } = sharing;
	const off = !offered.ready;
	const canId = useId();

	return (
		<div className="flex flex-col">
			<SheetChoice
				on={chosen.everyone}
				disabled={off}
				onToggle={() => change({ ...chosen, everyone: !chosen.everyone })}
				count={offered.everyone}
			>
				Everyone in this workspace
			</SheetChoice>
			{offered.offer ? (
				<>
					<hr className={SHEET_RULE} />
					<label className="mb-1.5 flex h-11 shrink-0 items-center gap-3 rounded-[10px] border border-(--loopback-find-edge,#ffffff1a) bg-(--loopback-find,#ffffff0a) px-3">
						<Magnifier size={17} />
						<input
							type="text"
							aria-label="Find a group"
							placeholder="Find a group"
							value={offered.query}
							onChange={(event) => offered.setQuery(event.target.value)}
							className="min-w-0 flex-1 bg-transparent text-[16px] leading-6 text-kumo-default outline-none placeholder:text-(--loopback-find-hint,#8b8b93)"
						/>
					</label>
					{/* Six rows at most, scrolling, so the sheet fits a phone with "They can" in view. */}
					<div className="flex max-h-[312px] shrink-0 flex-col overflow-y-auto">
						{offered.shown.map((group) => {
							const on = chosen.groups.includes(group.id);

							return (
								<SheetChoice
									key={group.id}
									on={on}
									disabled={off}
									onToggle={() => change(toggled(chosen, group.id, !on))}
									count={group.members.length}
								>
									{group.name}
								</SheetChoice>
							);
						})}
						{offered.more === 0 ? null : (
							<button
								type="button"
								onClick={offered.showMore}
								className="flex h-[52px] w-full shrink-0 cursor-pointer items-center rounded-[10px] px-3 text-left text-[16px] leading-6 font-medium text-kumo-subtle"
							>
								Show {offered.more} more
							</button>
						)}
					</div>
				</>
			) : null}
			{sharing.groupsFailed === null ? null : (
				<div className="px-3 py-2">
					<Failed failed={sharing.groupsFailed} />
				</div>
			)}
			<hr className={SHEET_RULE} />
			<div className="flex flex-col gap-2.5 px-3 pt-2 pb-1">
				<span id={canId} className="text-[16px] leading-6 font-semibold text-kumo-subtle">
					They can
				</span>
				<div
					role="radiogroup"
					aria-labelledby={canId}
					className="flex gap-[3px] rounded-[11px] border border-(--loopback-snooze-edge,#ffffff1f) bg-(--loopback-button,#ffffff0a) p-[3px]"
				>
					{(sharing.hook ? SEE_ONLY : CAN).map((can) => (
						<button
							key={can.value}
							type="button"
							role="radio"
							aria-checked={canOf(sharing) === can.value}
							disabled={off}
							onClick={() => {
								if (!sharing.hook) {
									change({ ...chosen, canDecide: can.value === "answer" });
								}
							}}
							className={SHEET_SEGMENT}
						>
							{can.label}
						</button>
					))}
				</div>
				{sharing.hook ? <p className={NOTE_LINE}>{HOOK_LINE}</p> : null}
			</div>
		</div>
	);
}

/** Share for the ask's owner, keyed to the ask, so nothing chosen on one carries to the next. */
function Share({ ask }: { readonly ask: KnownAsk }) {
	const wide = useWide();
	const sharing = useSharing(ask);

	return wide ? <ShareMenu sharing={sharing} /> : <ShareSheet sharing={sharing} />;
}

/**
 * Share, for the ask's owner while it is open: whom it is shared with, the whole workspace or some
 * of its groups, and whether they may answer it or only see it and ask back; on a hook's ask, only
 * see it. A menu under the button on a wide screen, a sheet on a phone; the button says whom it is
 * shared with. Nothing for anyone it is shared with, nor on a closed ask (`SharedWith`).
 */
export function ShareButton({ ask }: { readonly ask: KnownAsk }) {
	const { share } = useMoves(ask);

	return share && ask.status !== "closed" ? <Share key={askKey(ask)} ask={ask} /> : null;
}

/** Whom a closed ask is shared with, from the workspace's groups. */
function Shared({ ask }: { readonly ask: KnownAsk }) {
	const { groups } = useGroups(ask.audience.groups.length > 0);
	const named = sharedWith(ask.audience, groups ?? []);

	return named === null ? null : (
		<span className="flex h-9 shrink-0 items-center gap-2 text-[15px] leading-[22px] font-medium whitespace-nowrap text-kumo-subtle max-md:px-3">
			<People size={16} stroke={2} />
			<span className="sr-only">Shared with </span>
			<span>{named}</span>
		</span>
	);
}

/**
 * Whom a closed ask was shared with, for its owner, where Share sat while it was open: the people and
 * the button's words, as plain text, as nothing can change it now. Nothing while it is shared with
 * no one.
 */
export function SharedWith({ ask }: { readonly ask: KnownAsk }) {
	const { share } = useMoves(ask);

	return share ? <Shared ask={ask} /> : null;
}
