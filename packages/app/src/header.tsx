import { DropdownMenu, Tooltip } from "@cloudflare/kumo";
import { connectPath, inboxPath } from "@loopbacktools/client";
import type { AskRef } from "@loopbacktools/client";
import {
	FoldButton,
	SearchButton,
	useAttention,
	useInbox,
	useNotifications,
	useSidebar,
} from "@loopbacktools/inbox";
import {
	ArrowClockwise,
	Bell as BellIcon,
	BellSlash,
	CaretUpDown,
	Check,
	Plugs,
	Plus,
	SignOut,
} from "@phosphor-icons/react";
import { forwardRef, useCallback, useState } from "react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { NewWorkspaceDialog } from "./new-workspace.tsx";
import { addAccountPath } from "./paths.ts";
import type {
	Account as Signed,
	CreateWorkspace,
	MenuItem,
	SignedIn,
	WorkspaceSummary,
} from "./ports.ts";
import { signedOut } from "./sign-out.ts";
import { useAccountsHere } from "./switching.tsx";
import { Avatar, WorkspaceTile } from "./tiles.tsx";
import { Mark, Wordmark } from "./wordmark.tsx";

/**
 * The connection, only while it is on its way: a dot that says "Live" all day is noise, and one that
 * has stopped is said by the inbox, with why and what may help (`StoppedBanner`, @loopbacktools/inbox).
 */
const CONNECTION = {
	connecting: "Connecting",
	live: null,
	reconnecting: "Reconnecting",
	stopped: null,
} as const;

/** Goes where a menu item goes, or does what it does. */
const useChoose = () => {
	const navigate = useNavigate();

	return (item: MenuItem) => {
		if (item.to !== undefined) {
			void navigate(item.to);
		}

		void item.onSelect?.();
	};
};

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

	if (people === undefined && waiting === undefined) {
		return null;
	}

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
 * The foot's two buttons, each led by a 48 square tile with the same corners: the workspace's, its
 * picture or letter tile itself, with no surface of its own, brightening on hover; and the person's,
 * their picture or initials the same tile, alone on the rail as the workspace's is, and in the full
 * list at the start of a 48-high bar with their name, its corners the tile's. Each keeps the app's
 * focus ring.
 */
const FOOT = {
	bar: "h-12 rounded-lg bg-(--loopback-row-on) hover:bg-kumo-tint scroll-m-1 focus-visible:outline-offset-2",
	tile: "size-12 rounded-lg hover:brightness-115 scroll-m-1 focus-visible:outline-offset-2",
} as const;

/**
 * How wide the slot leading each row of a menu is: the tile's in the workspaces' menu, the picture's
 * in the person's.
 */
const LEAD = { workspaces: "w-[30px]", account: "w-8" } as const;

/**
 * What leads a menu's row, centred in its menu's slot, so the pictures and icons share one left edge
 * and the words one lane. The menus draw their icons here rather than as Kumo's `icon`, which insets
 * every row without one, its headings among them.
 */
function Lead({
	menu,
	children,
}: {
	readonly menu: keyof typeof LEAD;
	readonly children?: ReactNode;
}) {
	return (
		<span data-lead="" className={`flex ${LEAD[menu]} shrink-0 justify-center`}>
			{children}
		</span>
	);
}

/** An entry of a menu: its icon, where it has one, in its slot, and its label. */
function Entry({
	menu,
	icon: Drawn,
	label,
	onClick,
}: {
	readonly menu: keyof typeof LEAD;
	readonly icon: MenuItem["icon"];
	readonly label: string;
	readonly onClick: () => void;
}) {
	return (
		<DropdownMenu.Item className="gap-3" onClick={onClick}>
			<Lead menu={menu}>{Drawn === undefined ? null : <Drawn className="size-4" />}</Lead>
			{label}
		</DropdownMenu.Item>
	);
}

/**
 * The trigger for the workspace menu: the open workspace's tile, filling its 48 square, beside the
 * person's bar at the foot of the list, and above their picture on the rail. Its name is in the menu,
 * and on hover.
 */
const SwitcherTrigger = forwardRef<
	HTMLButtonElement,
	ComponentPropsWithoutRef<"button"> & {
		readonly summary: WorkspaceSummary;
	}
>(({ summary, className, ...props }, ref) => (
	<button
		ref={ref}
		type="button"
		aria-label={`Workspace: ${summary.name}`}
		title={summary.name}
		{...props}
		className={`${FOOT.tile} flex shrink-0 text-kumo-default transition-[filter] ${className ?? ""}`}
	>
		<WorkspaceTile name={summary.name} picture={summary.picture} size="foot" />
	</button>
));

SwitcherTrigger.displayName = "SwitcherTrigger";

/** A workspace in the workspace menu: its tile, its name and what is known of it, ticked if open. */
function WorkspaceItem({
	summary,
	open,
	onClick,
}: {
	readonly summary: WorkspaceSummary;
	readonly open: boolean;
	readonly onClick: () => void;
}) {
	return (
		<DropdownMenu.Item onClick={onClick}>
			<span className="flex w-full items-center gap-3 py-1">
				<Lead menu="workspaces">
					<WorkspaceTile name={summary.name} current={open} picture={summary.picture} />
				</Lead>
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="truncate text-[15px] leading-5 font-semibold">{summary.name}</span>
					<Meta summary={summary} open={open} />
				</span>
				{open ? <Check size={16} weight="bold" aria-label="Open" className="shrink-0" /> : null}
			</span>
		</DropdownMenu.Item>
	);
}

/**
 * The workspace open, and the way to the others: each with what waits in it, then each other
 * account's signed in here under its name, the deployment's own items for this one, and making a
 * new one. Picking another account's workspace switches to that account, then opens it. Only where
 * there is another workspace to go to, a way to make one, or items of the deployment's own.
 */
function WorkspaceSwitcher({
	workspace,
	list,
	items,
	create,
}: {
	readonly workspace: string;
	readonly list: ReadonlyArray<WorkspaceSummary>;
	readonly items: ReadonlyArray<MenuItem>;
	readonly create: CreateWorkspace | undefined;
}) {
	const navigate = useNavigate();
	const choose = useChoose();
	const { collapsed } = useSidebar();
	const { accounts, switchTo } = useAccountsHere();
	const [making, setMaking] = useState(false);
	const others = (accounts?.others ?? []).filter((other) => other.workspaces.length > 0);

	if (list.length < 2 && create === undefined && items.length === 0 && others.length === 0) {
		return null;
	}

	const current = list.find((candidate) => candidate.id === workspace) ?? {
		id: workspace,
		name: "Workspace",
	};

	return (
		<>
			<DropdownMenu>
				<DropdownMenu.Trigger render={<SwitcherTrigger summary={current} />} />
				<DropdownMenu.Content
					side={collapsed ? "right" : "top"}
					align="end"
					// Wide enough to read, from a tile.
					className="min-w-80"
				>
					<DropdownMenu.Group>
						<DropdownMenu.Label>Workspaces</DropdownMenu.Label>
						{list.map((candidate) => (
							<WorkspaceItem
								key={candidate.id}
								summary={candidate}
								open={candidate.id === workspace}
								onClick={() => void navigate(inboxPath(candidate.id))}
							/>
						))}
					</DropdownMenu.Group>
					{others.map((other) => (
						<DropdownMenu.Group key={other.id}>
							<DropdownMenu.Label className="flex min-w-0 items-baseline gap-2">
								<span className="truncate">{other.name ?? other.email}</span>
								{other.name === undefined ? null : (
									<span className="truncate font-normal text-kumo-subtle">{other.email}</span>
								)}
							</DropdownMenu.Label>
							{other.workspaces.map((candidate) => (
								<WorkspaceItem
									key={candidate.id}
									summary={candidate}
									open={false}
									onClick={() => switchTo(other.id, inboxPath(candidate.id))}
								/>
							))}
						</DropdownMenu.Group>
					))}
					{items.length > 0 || create !== undefined ? <DropdownMenu.Separator /> : null}
					{items.map((item) => (
						<Entry
							key={item.label}
							menu="workspaces"
							icon={item.icon}
							label={item.label}
							onClick={() => choose(item)}
						/>
					))}
					{create === undefined ? null : (
						<Entry
							menu="workspaces"
							icon={Plus}
							label="New workspace"
							onClick={() => ("to" in create ? void navigate(create.to) : setMaking(true))}
						/>
					)}
				</DropdownMenu.Content>
			</DropdownMenu>
			{create === undefined || !("make" in create) ? null : (
				<NewWorkspaceDialog
					create={create}
					open={making}
					onOpenChange={setMaking}
					onMade={(id) => void navigate(inboxPath(id))}
				/>
			)}
		</>
	);
}

/** One of the list's square controls: notifications, or the person on the rail. */
const SQUARE =
	"flex size-11 shrink-0 items-center justify-center rounded-[10px] text-kumo-default transition-colors hover:bg-(--loopback-row-hover)";

/**
 * The trigger for the person's menu: their picture's tile and name across the foot of the list, or
 * the tile alone on the rail, the workspace's size and shape. Kumo's menu hands it the props that
 * open the menu.
 */
const AccountTrigger = forwardRef<
	HTMLButtonElement,
	ComponentPropsWithoutRef<"button"> & {
		readonly name: string | undefined;
		readonly picture: string | undefined;
		readonly compact: boolean;
	}
>(({ name, picture, compact, className, ...props }, ref) => (
	<button
		ref={ref}
		type="button"
		aria-label={name === undefined ? "Account" : `Account: ${name}`}
		{...props}
		className={`${
			compact
				? `${FOOT.tile} transition-[filter]`
				: `${FOOT.bar} w-full gap-3 pr-3.5 transition-colors`
		} flex shrink-0 items-center text-kumo-default ${className ?? ""}`}
	>
		<Avatar name={name} picture={picture} size="foot" />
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

AccountTrigger.displayName = "AccountTrigger";

/**
 * An account signed in here, in the person's menu: their picture, name and email address, ticked if
 * it is the one in use. A name not given yet leaves the address alone.
 */
function AccountItem({
	account,
	inUse,
	onClick,
}: {
	readonly account: Signed;
	readonly inUse: boolean;
	readonly onClick: () => void;
}) {
	return (
		<DropdownMenu.Item
			aria-label={account.name === undefined ? account.email : `${account.name} ${account.email}`}
			className="min-w-0 flex-1 gap-3"
			onClick={onClick}
		>
			<Lead menu="account">
				<Avatar name={account.name} picture={account.picture} you={inUse} />
			</Lead>
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="truncate text-[15px] leading-5 font-semibold">
					{account.name ?? account.email}
				</span>
				{account.name === undefined ? null : (
					<span className="truncate text-[14px] leading-[19px] text-kumo-subtle">
						{account.email}
					</span>
				)}
			</span>
			{inUse ? <Check size={16} weight="bold" aria-label="In use" className="shrink-0" /> : null}
		</DropdownMenu.Item>
	);
}

/**
 * The person, at the foot of the list, and on the page for someone in no workspace: opening the way
 * to connect an agent to the workspace open, where one is, the deployment's own items, and signing
 * out, when there is something to sign out of.
 *
 * With other accounts signed in here, it lists them all under Accounts, the one in use ticked:
 * picking another switches to it and opens its inbox, and each other has a Sign out of its own,
 * which signs that one out alone. Signing out below them signs out of everything. Add another
 * account, where the deployment may add one, opens sign-in in its add mode, beside one account too.
 */
export function Account({
	workspace,
	signedIn,
	items,
}: {
	readonly workspace?: string;
	readonly signedIn: SignedIn;
	readonly items: ReadonlyArray<MenuItem>;
}) {
	const navigate = useNavigate();
	const choose = useChoose();
	const { collapsed } = useSidebar();
	const { accounts, switchTo } = useAccountsHere();
	const { name, picture, signOut } = signedIn;
	const others = accounts?.others ?? [];

	const add =
		accounts?.canAdd === true ? (
			<Entry
				menu="account"
				icon={Plus}
				label="Add another account"
				onClick={() => void navigate(addAccountPath("/"))}
			/>
		) : null;

	const leave =
		signOut === undefined
			? undefined
			: async () => {
					if (await signedOut(signOut)) {
						await navigate("/");
					}
				};

	return (
		<DropdownMenu>
			<DropdownMenu.Trigger
				render={<AccountTrigger name={name} picture={picture} compact={collapsed} />}
			/>
			<DropdownMenu.Content side={collapsed ? "right" : "top"} align={collapsed ? "end" : "start"}>
				{accounts !== null && accounts !== undefined && others.length > 0 ? (
					<>
						<DropdownMenu.Group>
							<DropdownMenu.Label>Accounts</DropdownMenu.Label>
							<AccountItem account={accounts.active} inUse onClick={() => undefined} />
							{others.map((other) => (
								<div key={other.id} className="flex items-center gap-2">
									<AccountItem
										account={other}
										inUse={false}
										onClick={() => switchTo(other.id, "/")}
									/>
									<DropdownMenu.Item
										aria-label={`Sign out of ${other.name ?? other.email}`}
										className="mr-1 shrink-0 rounded-lg border border-kumo-line px-3 text-[14px] leading-5 font-medium"
										onClick={() => void signedOut(() => accounts.signOutOf(other.id))}
									>
										Sign out
									</DropdownMenu.Item>
								</div>
							))}
							{add}
						</DropdownMenu.Group>
						<DropdownMenu.Separator />
					</>
				) : name === undefined && add === null ? null : (
					<>
						<DropdownMenu.Group>
							{name === undefined ? null : (
								<DropdownMenu.Label className="flex items-center gap-3">
									<Lead menu="account">
										<Avatar name={name} picture={picture} />
									</Lead>
									<span data-account-name="" className="min-w-0 truncate">
										{name}
									</span>
								</DropdownMenu.Label>
							)}
							{add}
						</DropdownMenu.Group>
						<DropdownMenu.Separator />
					</>
				)}
				{workspace === undefined ? null : (
					<Entry
						menu="account"
						icon={Plugs}
						label="Connect an agent"
						onClick={() => void navigate(connectPath(workspace))}
					/>
				)}
				{items.map((item) => (
					<Entry
						key={item.label}
						menu="account"
						icon={item.icon}
						label={item.label}
						onClick={() => choose(item)}
					/>
				))}
				{leave === undefined ? null : (
					<>
						<DropdownMenu.Separator />
						<Entry
							menu="account"
							icon={SignOut}
							label={others.length > 0 ? "Sign out of everything" : "Sign out"}
							onClick={() => void leave()}
						/>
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
 * The top of the list: Loopback's wordmark, the connection while it's down, then Search,
 * notifications and the list's fold. On the rail, the mark, the fold, Search and notifications, one
 * above the other.
 */
export function Header({ workspace }: { readonly workspace: string }) {
	const navigate = useNavigate();
	const inbox = useInbox();
	const notifications = useNotifications();
	const { collapsed } = useSidebar();

	const open = useCallback(
		(ask: AskRef) => void navigate(inboxPath(workspace, ask)),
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

	if (collapsed) {
		return (
			<header className="flex flex-col items-center gap-1">
				<Link
					to={inboxPath(workspace)}
					aria-label="Loopback"
					className="flex h-11 w-12 items-center justify-center rounded-[10px]"
				>
					<Mark />
				</Link>
				<FoldButton />
				{connection === null ? null : (
					<output aria-label={connection} className={`${SQUARE} text-kumo-subtle`}>
						<ArrowClockwise size={20} />
					</output>
				)}
				<SearchButton />
				{bell}
			</header>
		);
	}

	return (
		<header className="flex flex-col gap-3">
			<div
				// The wordmark's loop is cut out of what it sits on: the page on a phone, the list's card
				// beside the ask, as the opaque colour the card shows over the canvas.
				className="flex min-h-11 flex-wrap items-center gap-2 pr-1 pl-5 [--wordmark-ground:var(--color-kumo-canvas)] md:[--wordmark-ground:var(--loopback-card-solid,var(--color-kumo-canvas))]"
			>
				<Link to={inboxPath(workspace)} className="shrink-0 rounded-md">
					<Wordmark />
				</Link>
				{connection === null ? null : (
					<output className="inline-flex items-center gap-1.5 text-[15px] font-medium text-kumo-subtle">
						<ArrowClockwise size={16} />
						{connection}
					</output>
				)}
				<span className="ml-auto flex shrink-0 items-center gap-1">
					<SearchButton />
					{bell}
					<FoldButton />
				</span>
			</div>
		</header>
	);
}

/**
 * The foot of the list: the person's bar, and the workspace's tile at its end where there is a
 * choice of workspace; on the rail, the tile above their picture.
 */
export function Foot({
	workspace,
	workspaces,
	workspaceItems,
	create,
	signedIn,
	items,
}: {
	readonly workspace: string;
	/** Every workspace the person can open. */
	readonly workspaces: ReadonlyArray<WorkspaceSummary>;
	readonly workspaceItems: ReadonlyArray<MenuItem>;
	readonly create: CreateWorkspace | undefined;
	readonly signedIn: SignedIn;
	/** The deployment's own items for the person's menu. */
	readonly items: ReadonlyArray<MenuItem>;
}) {
	const { collapsed } = useSidebar();
	const account = <Account workspace={workspace} signedIn={signedIn} items={items} />;

	const switcher = (
		<WorkspaceSwitcher
			workspace={workspace}
			list={workspaces}
			items={workspaceItems}
			create={create}
		/>
	);

	return collapsed ? (
		<div className="flex flex-col items-center gap-1">
			{switcher}
			{account}
		</div>
	) : (
		<div className="flex items-center gap-2">
			<div className="min-w-0 flex-1">{account}</div>
			{switcher}
		</div>
	);
}
