import { DropdownMenu, Tooltip } from "@cloudflare/kumo";
import { useAttention, useInbox, useNotifications, useSidebar } from "@loopbacktools/inbox";
import {
	ArrowClockwise,
	Bell as BellIcon,
	BellSlash,
	CaretUpDown,
	Check,
	Plugs,
	Plus,
	SignOut,
	UserCircle,
} from "@phosphor-icons/react";
import { forwardRef, type ComponentPropsWithoutRef, useCallback, useState } from "react";
import { Link, useNavigate } from "react-router";
import { connectPath, workspacePath } from "./paths.ts";
import { NewWorkspaceDialog } from "./new-workspace.tsx";
import type { CreateWorkspace, MenuItem, SignedIn, WorkspaceSummary } from "./ports.ts";
import { Mark, Wordmark } from "./wordmark.tsx";

/** The connection, only while it isn't live: a dot that says "Live" all day is noise. */
const CONNECTION = {
	connecting: "Connecting",
	live: null,
	reconnecting: "Reconnecting",
} as const;

/** Goes where a menu item goes, or does what it does. */
const useChoose = () => {
	const navigate = useNavigate();
	return (item: MenuItem) => {
		if (item.to !== undefined) void navigate(item.to);
		void item.onSelect?.();
	};
};

/** A workspace's tile: the first letter of its name, filled for the one open. */
function Tile({ name, current }: { readonly name: string; readonly current: boolean }) {
	return (
		<span
			aria-hidden
			className={`flex size-[30px] shrink-0 items-center justify-center rounded-lg text-[15px] font-bold ${
				current ? "bg-kumo-brand text-kumo-inverse" : "bg-(--loopback-row-on) text-kumo-default"
			}`}
		>
			{name.trim().charAt(0).toUpperCase() || "?"}
		</span>
	);
}

/**
 * "4 people", "Just you", and what waits in a workspace, from what the deployment knows of it. What
 * waits in the one open is in its list already, so it goes unsaid there.
 */
function Meta({ summary, open }: { readonly summary: WorkspaceSummary; readonly open: boolean }) {
	const people =
		summary.people === undefined
			? undefined
			: summary.people === 1
				? "Just you"
				: `${summary.people} people`;
	const waiting =
		open || summary.waiting === undefined || summary.waiting === 0 ? undefined : summary.waiting;
	if (people === undefined && waiting === undefined) return null;
	return (
		<span className="truncate text-[14px] leading-[19px] text-kumo-subtle">
			{people}
			{people !== undefined && waiting !== undefined ? " · " : null}
			{waiting === undefined ? null : (
				<span className="font-semibold text-kumo-brand">{waiting} waiting</span>
			)}
		</span>
	);
}

/**
 * The trigger for the workspace menu: the workspace open, its tile, name and people, across the
 * list under the wordmark; on the rail, its tile alone.
 */
const SwitcherTrigger = forwardRef<
	HTMLButtonElement,
	ComponentPropsWithoutRef<"button"> & {
		readonly summary: WorkspaceSummary;
		readonly compact: boolean;
	}
>(({ summary, compact, className, ...props }, ref) => (
	<button
		ref={ref}
		type="button"
		aria-label={`Workspace: ${summary.name}`}
		{...props}
		className={`${
			compact
				? "size-12 justify-center rounded-xl"
				: "h-[52px] w-full gap-3 rounded-xl pr-3.5 pl-3 text-left"
		} flex shrink-0 items-center text-kumo-default transition-colors hover:bg-(--loopback-row-hover) data-[popup-open]:bg-(--loopback-row-on) ${className ?? ""}`}
	>
		<Tile name={summary.name} current />
		{compact ? null : (
			<>
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="truncate text-[15px] leading-5 font-semibold">{summary.name}</span>
					<Meta summary={summary} open />
				</span>
				<CaretUpDown size={16} weight="bold" className="shrink-0" />
			</>
		)}
	</button>
));

/**
 * The workspace open, and the way to the others: each with what waits in it, the deployment's own
 * items for this one, and making a new one. Only where there is more than one workspace, a way to
 * make one, or items of the deployment's own.
 */
function WorkspaceSwitcher({
	workspace,
	list,
	items,
	create,
}: {
	readonly workspace: string;
	readonly list: readonly WorkspaceSummary[];
	readonly items: readonly MenuItem[];
	readonly create: CreateWorkspace | undefined;
}) {
	const navigate = useNavigate();
	const choose = useChoose();
	const { collapsed } = useSidebar();
	const [making, setMaking] = useState(false);
	if (list.length < 2 && create === undefined && items.length === 0) return null;
	const current = list.find((candidate) => candidate.id === workspace) ?? {
		id: workspace,
		name: "Workspace",
	};
	return (
		<>
			<DropdownMenu>
				<DropdownMenu.Trigger render={<SwitcherTrigger summary={current} compact={collapsed} />} />
				<DropdownMenu.Content
					side={collapsed ? "right" : "bottom"}
					align="start"
					// As wide as the switcher across the list; on the rail, wide enough to read.
					className="w-(--anchor-width) min-w-80"
				>
					<DropdownMenu.Group>
						<DropdownMenu.Label>Workspaces</DropdownMenu.Label>
						{list.map((candidate) => (
							<DropdownMenu.Item
								key={candidate.id}
								onClick={() => void navigate(workspacePath(candidate.id))}
							>
								<span className="flex w-full items-center gap-3 py-1">
									<Tile name={candidate.name} current={candidate.id === workspace} />
									<span className="flex min-w-0 flex-1 flex-col">
										<span className="truncate text-[15px] leading-5 font-semibold">
											{candidate.name}
										</span>
										<Meta summary={candidate} open={candidate.id === workspace} />
									</span>
									{candidate.id === workspace ? (
										<Check size={16} weight="bold" aria-label="Open" className="shrink-0" />
									) : null}
								</span>
							</DropdownMenu.Item>
						))}
					</DropdownMenu.Group>
					{items.length > 0 || create !== undefined ? <DropdownMenu.Separator /> : null}
					{items.map((item) => (
						<DropdownMenu.Item key={item.label} icon={item.icon} onClick={() => choose(item)}>
							{item.label}
						</DropdownMenu.Item>
					))}
					{create === undefined ? null : (
						<DropdownMenu.Item icon={Plus} onClick={() => setMaking(true)}>
							New workspace
						</DropdownMenu.Item>
					)}
				</DropdownMenu.Content>
			</DropdownMenu>
			{create === undefined ? null : (
				<NewWorkspaceDialog
					create={create}
					open={making}
					onOpenChange={setMaking}
					onMade={(id) => void navigate(workspacePath(id))}
				/>
			)}
		</>
	);
}

/** Initials for the avatar: "Zane Brooks" is ZB. */
const initials = (name: string): string =>
	name
		.split(/\s+/)
		.filter((word) => word !== "")
		.slice(0, 2)
		.map((word) => word.charAt(0).toUpperCase())
		.join("");

/** The person, as a circle: their initials, or a figure where the deployment has no name for them. */
function Avatar({ name }: { readonly name: string | undefined }) {
	return name === undefined ? (
		<UserCircle size={30} className="shrink-0" />
	) : (
		<span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-kumo-brand text-[14px] font-semibold text-kumo-inverse">
			{initials(name)}
		</span>
	);
}

/** One of the list's square controls: notifications, or the person on the rail. */
const SQUARE =
	"flex size-11 shrink-0 items-center justify-center rounded-[10px] text-kumo-default transition-colors hover:bg-(--loopback-row-hover)";

/**
 * The trigger for the person's menu: their avatar and name across the foot of the list, or the
 * avatar alone on the rail. Kumo's menu hands it the props that open the menu.
 */
const AccountTrigger = forwardRef<
	HTMLButtonElement,
	ComponentPropsWithoutRef<"button"> & {
		readonly name: string | undefined;
		readonly compact: boolean;
	}
>(({ name, compact, className, ...props }, ref) => (
	<button
		ref={ref}
		type="button"
		aria-label={name === undefined ? "Account" : `Account: ${name}`}
		{...props}
		className={`${
			compact
				? "size-12 justify-center rounded-xl hover:bg-(--loopback-row-hover)"
				: "h-12 w-full gap-2.5 rounded-xl bg-(--loopback-row-on) pr-3.5 pl-2 hover:bg-kumo-tint"
		} flex items-center text-kumo-default transition-colors ${className ?? ""}`}
	>
		<Avatar name={name} />
		{compact ? null : (
			<>
				<span className="min-w-0 flex-1 truncate text-left text-[15px] leading-5 font-semibold">
					{name ?? "Account"}
				</span>
				<CaretUpDown size={16} weight="bold" className="shrink-0" />
			</>
		)}
	</button>
));

/**
 * The person, at the foot of the list: opening the way to connect an agent, the deployment's own
 * items, and signing out, when there is something to sign out of.
 */
export function Account({
	workspace,
	signedIn,
	items,
}: {
	readonly workspace: string;
	readonly signedIn: SignedIn;
	readonly items: readonly MenuItem[];
}) {
	const navigate = useNavigate();
	const choose = useChoose();
	const { collapsed } = useSidebar();
	const { name, signOut } = signedIn;
	const leave =
		signOut === undefined
			? undefined
			: async () => {
					await signOut();
					await navigate("/");
				};
	return (
		<DropdownMenu>
			<DropdownMenu.Trigger render={<AccountTrigger name={name} compact={collapsed} />} />
			<DropdownMenu.Content side={collapsed ? "right" : "top"} align={collapsed ? "end" : "start"}>
				{name === undefined ? null : (
					<>
						<DropdownMenu.Group>
							<DropdownMenu.Label>{name}</DropdownMenu.Label>
						</DropdownMenu.Group>
						<DropdownMenu.Separator />
					</>
				)}
				<DropdownMenu.Item icon={Plugs} onClick={() => void navigate(connectPath(workspace))}>
					Connect an agent
				</DropdownMenu.Item>
				{items.map((item) => (
					<DropdownMenu.Item key={item.label} icon={item.icon} onClick={() => choose(item)}>
						{item.label}
					</DropdownMenu.Item>
				))}
				{leave === undefined ? null : (
					<>
						<DropdownMenu.Separator />
						<DropdownMenu.Item icon={SignOut} onClick={() => void leave()}>
							Sign out
						</DropdownMenu.Item>
					</>
				)}
			</DropdownMenu.Content>
		</DropdownMenu>
	);
}

/**
 * Notifications, on or off, in a bell that says which on hover. A browser that blocked them can only
 * be changed in its own settings, so the bell says that instead of asking again.
 */
function Bell({
	enabled,
	blocked,
	onToggle,
	side,
}: {
	readonly enabled: boolean;
	readonly blocked: boolean;
	readonly onToggle: () => void;
	readonly side: "right" | "bottom";
}) {
	const label = blocked
		? "Notifications are blocked in this browser's settings"
		: enabled
			? "Turn notifications off"
			: "Notify me when an agent asks";
	return (
		<Tooltip
			side={side}
			delay={300}
			content={<span className="text-[14px] leading-5">{label}</span>}
			render={
				<button
					type="button"
					aria-label={label}
					aria-pressed={enabled}
					aria-disabled={blocked || undefined}
					onClick={blocked ? undefined : onToggle}
					className={`${SQUARE} ${blocked ? "text-kumo-subtle" : ""}`}
				/>
			}
		>
			{enabled ? <BellIcon size={22} /> : <BellSlash size={22} />}
		</Tooltip>
	);
}

/**
 * The top of the list: Loopback's wordmark, the workspace where there is a choice, the connection
 * while it's down, and notifications. On the rail, the mark and notifications, one above the other.
 */
export function Header({
	workspace,
	workspaces,
	workspaceItems,
	create,
}: {
	readonly workspace: string;
	/** Every workspace the person can open. */
	readonly workspaces: readonly WorkspaceSummary[];
	readonly workspaceItems: readonly MenuItem[];
	readonly create: CreateWorkspace | undefined;
}) {
	const navigate = useNavigate();
	const inbox = useInbox();
	const notifications = useNotifications();
	const { collapsed } = useSidebar();
	const open = useCallback(
		(askId: string) => void navigate(workspacePath(workspace, askId)),
		[navigate, workspace],
	);
	useAttention(inbox, notifications.enabled, open);
	const connection = CONNECTION[inbox.status];
	const bell = notifications.supported ? (
		<Bell
			enabled={notifications.enabled}
			blocked={notifications.blocked}
			onToggle={() => void notifications.toggle()}
			side={collapsed ? "right" : "bottom"}
		/>
	) : null;

	const switcher = (
		<WorkspaceSwitcher
			workspace={workspace}
			list={workspaces}
			items={workspaceItems}
			create={create}
		/>
	);

	if (collapsed) {
		return (
			<header className="flex flex-col items-center gap-1">
				<Link
					to={workspacePath(workspace)}
					aria-label="Loopback"
					className="flex h-11 w-12 items-center justify-center rounded-[10px]"
				>
					<Mark />
				</Link>
				{switcher}
				{connection === null ? null : (
					<output aria-label={connection} className={`${SQUARE} text-kumo-subtle`}>
						<ArrowClockwise size={20} />
					</output>
				)}
				{bell}
			</header>
		);
	}

	return (
		<header className="flex flex-col gap-3">
			<div
				// The wordmark's loop is cut out of what it sits on: the page on a phone, the list's card
				// beside the ask, as the opaque colour the card shows over the canvas.
				className="flex min-h-11 items-center gap-2 pr-1 pl-5 [--wordmark-ground:var(--color-kumo-canvas)] md:[--wordmark-ground:var(--loopback-card-solid,var(--color-kumo-canvas))]"
			>
				<Link to={workspacePath(workspace)} className="shrink-0 rounded-md">
					<Wordmark />
				</Link>
				{connection === null ? null : (
					<output className="inline-flex items-center gap-1.5 text-[15px] font-medium text-kumo-subtle">
						<ArrowClockwise size={16} />
						{connection}
					</output>
				)}
				<span className="ml-auto flex shrink-0 items-center gap-1">{bell}</span>
			</div>
			{switcher}
		</header>
	);
}
