import { LinkProvider, Loader } from "@cloudflare/kumo";
import type { LinkComponentProps } from "@cloudflare/kumo";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { connectCommands, INBOX_ROUTES, inboxPath } from "@loopbacktools/client";
import type { AskRef, LoopbackApi } from "@loopbacktools/client";
import {
	forgetDrafts,
	Inbox,
	InboxProvider,
	useAskWhoamiAgain,
	useWhoamiResult,
} from "@loopbacktools/inbox";
import type { PictureOf, Walled } from "@loopbacktools/inbox";
import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { createContext, forwardRef, use, useCallback, useEffect, useMemo, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import {
	BrowserRouter,
	Link,
	Navigate,
	Route,
	Routes,
	useLocation,
	useNavigate,
	useParams,
	useSearchParams,
} from "react-router";
import { Account, Foot, Header } from "./header.tsx";
import { loadPage } from "./location.ts";
import { CardPage } from "./card-page.tsx";
import { Action, ActionLink } from "./controls.tsx";
import { NewWorkspaceDialog } from "./new-workspace.tsx";
import { CopyBox, InAppContext, Page, Section } from "./page.tsx";
import { safeNext } from "./paths.ts";
import type {
	Accounts,
	LoopbackAppOptions,
	OtherAccount,
	SignedIn as Signed,
	WorkspaceSummary,
} from "./ports.ts";
import { SignInAgainPrompt, useSignInAgain } from "./sign-in-again.tsx";
import { signedOut } from "./sign-out.ts";
import { AccountsContext, useAccountsHere } from "./switching.tsx";
import type { AccountsHere } from "./switching.tsx";
import { WorkspaceTile } from "./tiles.tsx";

function Waiting() {
	return (
		<main className="flex h-full items-center justify-center">
			<Loader />
		</main>
	);
}

/** Kumo's links, followed by the app's router rather than by loading the page again. */
const RouterLink = forwardRef<HTMLAnchorElement, LinkComponentProps>(
	({ href, to, ...rest }, ref) => <Link ref={ref} to={href ?? to ?? ""} {...rest} />,
);

RouterLink.displayName = "RouterLink";

const SignedInContext = createContext<Signed | null>(null);

/** Who is signed in, for a page behind `SignedIn`. */
const useSignedInHere = (): Signed => {
	const signedIn = use(SignedInContext);

	if (signedIn === null) {
		throw new Error("Only a page for someone signed in knows who they are.");
	}

	return signedIn;
};

/** A workspace that isn't the person's: they may have been removed, or the link is wrong. */
function NotTheirs() {
	return (
		<CardPage
			title="Not one of your workspaces"
			description="You may have been removed from it, or the link is wrong."
		>
			<ActionLink tone="primary" wide to="/">
				Go to your inbox
			</ActionLink>
		</CardPage>
	);
}

/**
 * A workspace of another account signed in here: whose it is, and Switch to them, which makes that
 * account the one in use and so opens it. Beside the list of the account in use, or alone where it
 * has no workspace to show.
 */
function InAnother({
	account,
	workspace,
}: {
	readonly account: OtherAccount;
	readonly workspace: WorkspaceSummary;
}) {
	const { switchTo } = useAccountsHere();
	const inApp = use(InAppContext);
	const title = `${workspace.name} is in another of your accounts`;
	const whose = account.name === undefined ? account.email : `${account.name} · ${account.email}`;

	const tile = (
		<WorkspaceTile name={workspace.name} picture={workspace.picture} current={false} size="lg" />
	);

	const switchButton = (
		<Action tone="primary" wide onClick={() => switchTo(account.id)}>
			Switch to {account.name ?? account.email}
		</Action>
	);

	if (!inApp) {
		return (
			<CardPage mark={tile} title={title} description={whose}>
				{switchButton}
			</CardPage>
		);
	}

	return (
		<div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 pb-24 text-center">
			{tile}
			<h1 className="mt-6 text-[28px] leading-[34px] font-bold tracking-[-0.02em] text-kumo-strong">
				{title}
			</h1>
			<p className="mt-2.5 text-[16px] leading-6 text-kumo-subtle">{whose}</p>
			{/* As wide as its words, up to the page: an address may take more than one line. */}
			<div className="mt-8 max-w-full">{switchButton}</div>
		</div>
	);
}

/** An address that leads nowhere in the app: an old link, or a mistyped one. */
function NotFound() {
	return (
		<CardPage
			title="Nothing here"
			description="This address doesn't lead anywhere in Loopback. The link may be old or mistyped."
		>
			<ActionLink tone="primary" wide to="/">
				Go to your inbox
			</ActionLink>
		</CardPage>
	);
}

/** What the app says to someone signed in with an agent's credential, where the deployment doesn't. */
const AGENT_CREDENTIAL = {
	title: "That's an agent's sign-in",
	description: "Agents ask with it, and only you can answer. Sign out, and sign in as yourself.",
};

/**
 * The inbox for someone signed in with a person's own credential, once Loopback says who is signed
 * in, and nothing until then. For one of their agents', a page saying so, in the deployment's words
 * (`Session.agentCredential`) or neutral ones, with Sign out, as an agent's credential answers
 * nothing. Where Loopback couldn't say, after asking again through a blip, a page saying so, with
 * why, Try again and Sign out.
 */
function PersonOnly({
	signedIn,
	refusal = AGENT_CREDENTIAL,
	children,
}: {
	readonly signedIn: Signed;
	readonly refusal?: { readonly title: string; readonly description: string } | undefined;
	readonly children: ReactNode;
}) {
	const whoami = useWhoamiResult();
	const askAgain = useAskWhoamiAgain();
	const { signOut } = signedIn;

	const signOutButton =
		signOut === undefined ? null : (
			<Action
				tone={AsyncResult.isFailure(whoami) ? "secondary" : "primary"}
				wide
				onClick={() => void signedOut(signOut)}
			>
				Sign out
			</Action>
		);

	return AsyncResult.match(whoami, {
		onInitial: () => <Waiting />,
		onFailure: (failed) =>
			failed.waiting ? (
				<Waiting />
			) : (
				<CardPage
					title="Loopback couldn't say who you are"
					description={Option.match(AsyncResult.error(failed), {
						onNone: () => "It gave no reason.",
						onSome: (error) => error.message,
					})}
				>
					<Action tone="primary" wide onClick={askAgain}>
						Try again
					</Action>
					{signOutButton}
				</CardPage>
			),
		onSuccess: ({ value }) =>
			value.credential === "person" ? (
				children
			) : (
				<CardPage title={refusal.title} description={refusal.description}>
					{signOutButton}
				</CardPage>
			),
	});
}

/** How agents sign in to a client's deployment, as its server says. */
const agentSignInAtom = Atom.family((client: LoopbackApi) => Atom.make(client.agentSignIn));

/** A line of help under something to copy. */
function Hint({ children }: { readonly children: ReactNode }) {
	return (
		<p className="text-[15px] leading-[22px] text-kumo-subtle md:text-[16px] md:leading-6">
			{children}
		</p>
	);
}

/**
 * How to connect an agent to a workspace, as the server says its agents sign in: the command that
 * connects one to where the workspace's Loopback is served, as its client names it (`baseUrl`), which
 * is not always where this page is. It is the plugin's where they sign in with OAuth, as the plugin
 * holds the MCP server, and the server's own where they send a token, which the plugin can't. Where
 * the server couldn't say, the page shows no steps, as either kind's are wrong for the other: it says
 * why, with Try again.
 */
function Connect({
	workspace,
	client,
}: {
	readonly workspace: string;
	readonly client: LoopbackApi;
}) {
	const signIn = useAtomValue(agentSignInAtom(client));
	const askAgain = useAtomRefresh(agentSignInAtom(client));

	const page = {
		back: { to: inboxPath(workspace), label: "Back to the inbox" },
		title: "Connect an agent",
	};

	if (AsyncResult.isInitial(signIn) || signIn.waiting) {
		return <Waiting />;
	}

	if (AsyncResult.isFailure(signIn)) {
		return (
			<Page {...page}>
				<p role="alert" className="pb-6 text-[16px] leading-[25px] text-kumo-subtle">
					{`The steps didn't load: ${Option.match(AsyncResult.error(signIn), {
						onNone: () => "no reason given",
						onSome: (error) => error.message,
					})}`}
				</p>
				<div>
					<Action tone="primary" onClick={askAgain}>
						Try again
					</Action>
				</div>
			</Page>
		);
	}

	const commands = connectCommands(client.baseUrl, signIn.value);
	const { mcp, llmsTxt } = commands;
	const oauth = commands.signIn === "oauth";

	return (
		<Page
			{...page}
			description={
				oauth
					? "Agents connect to Loopback over MCP and sign in as you. When one connects, you pick the workspace it asks in."
					: "Agents connect to Loopback over MCP, sending this deployment's token."
			}
		>
			<Section title="Claude Code">
				{commands.signIn === "oauth" ? (
					<>
						<CopyBox command text={commands.installPlugin} />
						<Hint>Then run /mcp in Claude Code, choose {commands.server} and sign in.</Hint>
					</>
				) : (
					<>
						<CopyBox command text={commands.addServer} />
						<Hint>With the token in LOOPBACK_TOKEN, in the shell you run it from.</Hint>
					</>
				)}
			</Section>
			<Section title="Or have your agent do it">
				<CopyBox text={`Connect yourself to Loopback as ${llmsTxt} says.`} />
				<Hint>
					{oauth
						? "Paste this to your agent. It sets up what it can, and tells you when to sign in."
						: "Paste this to your agent. It sets up what it can, and asks you for the token."}
				</Hint>
			</Section>
			<Section title="Any other MCP client">
				<CopyBox text={mcp} />
				<Hint>
					{oauth
						? "Add it as a remote server over streamable HTTP. It signs in with OAuth."
						: "Add it as a remote server over streamable HTTP, with the header Authorization: Bearer and the token."}
				</Hint>
			</Section>
		</Page>
	);
}

/** A workspace on screen: its list, and what is open beside it. */
interface Opened {
	readonly workspace: string;
	/** The person's workspaces, for the header's menu. */
	readonly list: ReadonlyArray<WorkspaceSummary>;
	/** The ask the address names, open beside the list. */
	readonly selected: AskRef | null;
	/** A page open beside the list in place of an ask: the app's own, or the deployment's. */
	readonly page?: ReactNode;
}

const noPreference = (): string | undefined => undefined;

/** A deployment that remembers nothing of the workspace shown, as a self-hosted Loopback's doesn't. */
const noShown = (_workspace: string): void => undefined;

/** A deployment with no pictures of people: each is drawn by their initials. */
const noPictures = (_workspace: string): PictureOf | undefined => undefined;

/** A deployment that keeps one account signed in at a time, as a self-hosted Loopback does. */
const oneAccount = (): Accounts | null | undefined => null;

/** A deployment that covers nothing: the ask opens by itself. */
const noCover = (): ReactNode | undefined => undefined;

/** A deployment that walls nothing: every ask's moves are there, as a self-hosted Loopback's are. */
const noWall = (): Walled | undefined => undefined;

/** A deployment with no start of its own: the inbox says Nothing yet and All done. */
const noStart = (): { readonly list: ReactNode; readonly main: ReactNode } | undefined => undefined;

/**
 * The Loopback app, for a deployment to render: its inbox, a page on connecting agents, and the
 * deployment's own pages, routed by path. Render it inside a `RegistryProvider`, as the inbox needs.
 * The deployment's hooks are bound here, once: the app's pages call the same ones on every render.
 */
export const createLoopbackApp = (options: LoopbackAppOptions): ComponentType => {
	const { SignIn, continueAt, reauthenticate } = options.session;
	const useDeploymentSignedIn = options.session.useSignedIn;
	const useDeploymentAccounts = options.session.useAccounts ?? oneAccount;
	const useList = options.workspaces.useList;
	const usePreferred = options.workspaces.usePreferred ?? noPreference;
	const useShown = options.workspaces.useShown ?? noShown;
	const usePictures = options.workspaces.usePictures ?? noPictures;
	const useClient = options.workspaces.useClient;
	const { create } = options.workspaces;
	const { pages = [], workspaceMenu, accountMenu = [], Banner } = options.extensions ?? {};
	const useCover = options.extensions?.useCover ?? noCover;
	const useWalled = options.extensions?.useWalled ?? noWall;
	const useEmpty = options.extensions?.useEmpty ?? noStart;

	/**
	 * Who is signed in, as the deployment says, whose sign-out lets go of every draft kept in this
	 * browser once it has gone through: the next person to sign in finds none of this one's unsent
	 * words. A sign-out that rejects leaves the person signed in and their drafts where they are, and
	 * the rejection passes on unchanged.
	 */
	const useSignedIn = (): Signed | null | undefined => {
		const signedIn = useDeploymentSignedIn();

		return useMemo(() => {
			if (signedIn?.signOut === undefined) {
				return signedIn;
			}

			const { signOut } = signedIn;

			return {
				...signedIn,
				signOut: async () => {
					await signOut();
					forgetDrafts();
				},
			};
		}, [signedIn]);
	};

	/**
	 * The accounts signed in in this browser, as the deployment says, where it keeps more than one:
	 * each one's sign-out lets go of that account's drafts alone, once it has gone through.
	 */
	const useAccounts = (): Accounts | null | undefined => {
		const accounts = useDeploymentAccounts();

		return useMemo(() => {
			if (accounts === null || accounts === undefined) {
				return accounts;
			}

			const { signOutOf } = accounts;

			return {
				...accounts,
				signOutOf: async (account: string) => {
					await signOutOf(account);
					forgetDrafts(account);
				},
			};
		}, [accounts]);
	};

	/**
	 * The accounts signed in here, for every page, and a switch between them: from the call until the
	 * account switched to is the one in use, the pages it changes wait, so none draws the old
	 * account's workspaces as the new one's, or the new one's as another's.
	 */
	function AccountsProvider({ children }: { readonly children: ReactNode }) {
		const accounts = useAccounts();
		const navigate = useNavigate();
		const [switching, setSwitching] = useState<string>();

		if (switching !== undefined && accounts?.active.id === switching) {
			setSwitching(undefined);
		}

		const here = useMemo(
			(): AccountsHere => ({
				accounts,
				switching,
				switchTo: (account, path) => {
					if (accounts === null || accounts === undefined) {
						return;
					}

					setSwitching(account);

					if (path !== undefined) {
						void navigate(path);
					}

					void accounts.switchTo(account).catch(() => setSwitching(undefined));
				},
			}),
			[accounts, switching, navigate],
		);

		return <AccountsContext value={here}>{children}</AccountsContext>;
	}

	/** A page for someone signed in; anyone else is sent to sign in, and brought back after. */
	function SignedIn({ children }: { readonly children: ReactNode }) {
		const signedIn = useSignedIn();
		const location = useLocation();

		if (signedIn === undefined) {
			return <Waiting />;
		}

		if (signedIn === null) {
			const next = `${location.pathname}${location.search}${location.hash}`;

			return <Navigate to={`/sign-in?next=${encodeURIComponent(next)}`} replace />;
		}

		return <SignedInContext value={signedIn}>{children}</SignedInContext>;
	}

	/**
	 * The deployment's sign-in page, until the person is signed in; then where they were going: a
	 * page of the server's the deployment names, loaded in full, or else `next`.
	 *
	 * In its add mode (`addAccountPath`), for someone signed in where the deployment may add another
	 * account, the page adds one beside the account in use, until another is the one in use: the
	 * account added, by whatever way in. It then goes on to `next`.
	 */
	function SignInPage() {
		const signedIn = useSignedIn();
		const { accounts } = useAccountsHere();
		const [search] = useSearchParams();
		const next = safeNext(search.get("next"));
		const add = search.has("add") && signedIn !== null && signedIn !== undefined;
		// The account in use as the add mode opened.
		const [beside, setBeside] = useState<string>();
		const active = accounts?.active.id;

		if (add && beside === undefined && active !== undefined) {
			setBeside(active);
		}

		const adding =
			add && accounts?.canAdd === true && (beside === undefined || beside === accounts.active.id)
				? accounts.active
				: undefined;

		const onward =
			signedIn === null || signedIn === undefined || add ? undefined : continueAt?.(search);

		useEffect(() => {
			if (onward !== undefined) {
				loadPage(onward);
			}
		}, [onward]);

		if (signedIn === undefined || onward !== undefined || (add && accounts === undefined)) {
			return <Waiting />;
		}

		if (adding !== undefined) {
			return <SignIn next={next} beside={adding} />;
		}

		if (signedIn !== null) {
			return <Navigate to={next} replace />;
		}

		return <SignIn next={next} />;
	}

	/**
	 * The app's front door: the workspace the person prefers, or their first. Someone in no workspace
	 * is offered a new one, where the deployment makes them, and has their account at the card's foot,
	 * as the list has it, so they can reach it and sign out.
	 */
	function Home() {
		const navigate = useNavigate();
		const signedIn = useSignedInHere();
		const list = useList();
		const preferred = usePreferred();
		const { switching } = useAccountsHere();
		const [making, setMaking] = useState(false);

		if (list === undefined || switching !== undefined) {
			return <Waiting />;
		}

		const workspace = list.find((candidate) => candidate.id === preferred)?.id ?? list[0]?.id;

		if (workspace !== undefined) {
			return <Navigate to={inboxPath(workspace)} replace />;
		}

		return (
			<>
				<CardPage
					title="You're not in a workspace"
					description={
						create === undefined
							? "Ask someone to invite you to theirs."
							: "Make one to connect your agents to, or ask someone to invite you to theirs."
					}
				>
					{create === undefined ? null : (
						<Action
							tone="primary"
							wide
							onClick={() => ("to" in create ? void navigate(create.to) : setMaking(true))}
						>
							New workspace
						</Action>
					)}
					<Account signedIn={signedIn} items={accountMenu} />
				</CardPage>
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

	/**
	 * One workspace's inbox, live, through the client the deployment gives for it, with an ask or a
	 * page open beside its list. Another workspace is another client, so switching reconnects to that
	 * one. The deployment is told which workspace is shown, and gives the pictures of its people.
	 */
	function Shell(opened: Opened) {
		const signedIn = useSignedInHere();
		const client = useClient(opened.workspace);
		const signInAgain = useSignInAgain();
		const pictureOf = usePictures(opened.workspace);
		useShown(opened.workspace);

		return (
			<InboxProvider
				client={client}
				signInAgain={signInAgain}
				{...(pictureOf === undefined ? {} : { pictureOf })}
			>
				<PersonOnly signedIn={signedIn} refusal={options.session.agentCredential}>
					<Beside {...opened} />
				</PersonOnly>
			</InboxProvider>
		);
	}

	/**
	 * The list and what is open beside it. The deployment's cover draws over the view it comes up over, an
	 * ask open there among them, and gives way to whatever the person opens from then on: going back to
	 * that view, or to the inbox with no ask open, goes back to the cover. A page comes before it, and the
	 * cover then comes up over the first view of the inbox after the page.
	 */
	function Beside({ workspace, list, selected, page }: Opened) {
		const signedIn = useSignedInHere();
		const cover = useCover(workspace);
		const walled = useWalled(workspace);
		const empty = useEmpty(workspace);
		const navigate = useNavigate();
		// The view is the history entry, so opening an ask, the same one too, is another.
		const { key: view } = useLocation();
		const [cameUp, setCameUp] = useState<{ workspace: string; view: string } | null>(null);
		const up = cover === undefined || cameUp?.workspace !== workspace ? null : cameUp;
		const over = up ?? (cover === undefined || page !== undefined ? null : { workspace, view });

		if (over !== cameUp) {
			setCameUp(over);
		}

		const covering = selected === null || over?.view === view ? cover : undefined;

		const onSelect = useCallback(
			(ask: AskRef | null) => void navigate(inboxPath(workspace, ask ?? undefined)),
			[navigate, workspace],
		);

		const hrefFor = useCallback((ask: AskRef) => inboxPath(workspace, ask), [workspace]);

		return (
			<Inbox
				selected={selected}
				onSelect={onSelect}
				hrefFor={hrefFor}
				{...(Banner === undefined ? {} : { banner: <Banner workspace={workspace} /> })}
				{...(walled === undefined ? {} : { walled })}
				{...(empty === undefined ? {} : { empty })}
				{...(covering === undefined ? {} : { cover: covering })}
				{...(page === undefined ? {} : { main: <InAppContext value>{page}</InAppContext> })}
				header={<Header workspace={workspace} />}
				footer={
					<Foot
						workspace={workspace}
						workspaces={list}
						workspaceItems={workspaceMenu?.(workspace) ?? []}
						create={create}
						signedIn={signedIn}
						items={accountMenu}
					/>
				}
			/>
		);
	}

	/**
	 * The workspace a page beside the list is for: the one its path names, or else the one the person
	 * prefers, or their first (`home`). `null` when the path names one that isn't theirs, or they have
	 * none.
	 */
	function useWorkspaceFor(named: string | undefined) {
		const list = useList();
		const preferred = usePreferred();

		if (list === undefined) {
			return { list, workspace: undefined, home: undefined };
		}

		const home = list.find((candidate) => candidate.id === preferred)?.id ?? list[0]?.id ?? null;

		const workspace =
			named === undefined ? home : list.some((candidate) => candidate.id === named) ? named : null;

		return { list, workspace, home };
	}

	/**
	 * Something of one of the person's workspaces beside its list: its inbox, one of its asks, the
	 * way to connect an agent, or a page of the deployment's. A workspace that isn't theirs says so,
	 * and a link to an ask that names no owner leads nowhere, as ids are unique only within a store.
	 * One of another account's signed in here says whose it is, with Switch to them, and is never
	 * opened as the account in use. Through a switch, it waits.
	 */
	function Theirs({ Page: Shown }: { readonly Page?: ComponentType }) {
		const { space: named, askId } = useParams();
		// The ask open, by its id and, from `?owner=`, the person whose store holds it.
		const [search] = useSearchParams();
		const owner = search.get("owner");

		const selected = useMemo(
			(): AskRef | null => (askId === undefined || owner === null ? null : { id: askId, owner }),
			[askId, owner],
		);

		const { list, workspace, home } = useWorkspaceFor(named);
		const { accounts, switching } = useAccountsHere();

		if (askId !== undefined && selected === null) {
			return <NotFound />;
		}

		if (list === undefined || workspace === undefined || switching !== undefined) {
			return <Waiting />;
		}

		if (workspace === null) {
			if (named !== undefined) {
				if (accounts === undefined) {
					return <Waiting />;
				}

				const owner = accounts?.others.find((other) =>
					other.workspaces.some((candidate) => candidate.id === named),
				);

				const summary = owner?.workspaces.find((candidate) => candidate.id === named);

				if (owner === undefined || summary === undefined) {
					return <NotTheirs />;
				}

				const elsewhere = <InAnother account={owner} workspace={summary} />;

				return home === null || home === undefined ? (
					elsewhere
				) : (
					<Shell workspace={home} list={list} selected={null} page={elsewhere} />
				);
			}

			// A page of the deployment's with no workspace to sit beside, as an account is for
			// someone who left or deleted their last one: it stands alone, rather than being put
			// out of reach by the offer of a new workspace.
			return Shown === undefined ? <Home /> : <Shown />;
		}

		return (
			<Shell
				workspace={workspace}
				list={list}
				selected={selected}
				{...(Shown === undefined ? {} : { page: <Shown /> })}
			/>
		);
	}

	/** How to connect an agent, beside the list of the workspace it asks in. */
	function ConnectPage() {
		const { space: workspace = "" } = useParams();

		return <Connect workspace={workspace} client={useClient(workspace)} />;
	}

	return function LoopbackApp() {
		return (
			<BrowserRouter>
				<LinkProvider component={RouterLink}>
					<AccountsProvider>
						<SignInAgainPrompt reauthenticate={reauthenticate}>
							<Routes>
								<Route path="/sign-in" element={<SignInPage />} />
								<Route
									path={INBOX_ROUTES.space}
									element={
										<SignedIn>
											<Theirs />
										</SignedIn>
									}
								/>
								<Route
									path={INBOX_ROUTES.ask}
									element={
										<SignedIn>
											<Theirs />
										</SignedIn>
									}
								/>
								<Route
									path={INBOX_ROUTES.connect}
									element={
										<SignedIn>
											<Theirs Page={ConnectPage} />
										</SignedIn>
									}
								/>
								{pages.map(({ path, Page: Shown, signedIn, inApp = false }) => (
									<Route
										key={path}
										path={path}
										element={
											signedIn ? (
												<SignedIn>{inApp ? <Theirs Page={Shown} /> : <Shown />}</SignedIn>
											) : (
												<Shown />
											)
										}
									/>
								))}
								<Route
									path="/"
									element={
										<SignedIn>
											<Home />
										</SignedIn>
									}
								/>
								<Route path="*" element={<NotFound />} />
							</Routes>
						</SignInAgainPrompt>
					</AccountsProvider>
				</LinkProvider>
			</BrowserRouter>
		);
	};
};
