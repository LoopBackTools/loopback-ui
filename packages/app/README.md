# @loopbacktools/app

The [Loopback](https://github.com/LoopBackTools/loopback) app: the inbox, routed by path, with its
header, the page on connecting an agent, and the reload when Loopback is updated under it. Every
Loopback deployment renders the same app and supplies only what differs: who is signed in, which
workspaces they can open, and any pages of its own. A deployment is one short entry file built on it.

```sh
pnpm add @loopbacktools/app @loopbacktools/inbox @loopbacktools/client @cloudflare/kumo @effect/atom-react effect react react-dom react-router
```

## Composing it

```tsx
import { RegistryProvider } from "@effect/atom-react";
import { createLoopbackApp } from "@loopbacktools/app";
import { INBOX_ROUTES, inboxPath, make } from "@loopbacktools/client";
import { useMemo } from "react";
import { createRoot } from "react-dom/client";

const App = createLoopbackApp({
	session: {
		// Who is signed in: undefined while loading, null for nobody. A `signOut` that rejects means
		// they are still signed in: show them why, and the app keeps their drafts and stays put.
		useSignedIn: () => {
			const user = useYourSession();
			return user === undefined ? undefined : user === null ? null : { name: user.email, signOut };
		},
		// Shown at /sign-in; once someone is signed in, the app sends them on to `next`. With `beside`,
		// it adds another account beside that one, the one in use: see "More than one account".
		SignIn: ({ next, beside }) => <YourSignIn returnTo={next} adding={beside !== undefined} />,
		// A fresh sign-in for someone already signed in, and back to `next`: see "Signing in again".
		reauthenticate: (next) => yourFreshSignIn({ returnTo: next }),
		// Optional: a page of the server's that signing in continues to, loaded in full.
		continueAt: (search) =>
			search.has("client_id") ? `/api/auth/oauth2/authorize?${search}` : undefined,
		// Optional: the accounts signed in in this browser, where you keep more than one.
		useAccounts: () => useYourAccounts(), // { active, others, switchTo, signOutOf, canAdd }
	},
	workspaces: {
		useList: () => useYourWorkspaces(), // [{ id, name }], or undefined while loading
		useClient: (workspace) =>
			useMemo(
				() => make({ baseUrl: location.origin, token: () => tokenFor(workspace) }),
				[workspace],
			),
		// Optional: the app asks for a name, and any choices you list, in a dialog of its own. Or
		// `create: { to: "/new-workspace" }` sends New workspace to a page of yours instead.
		create: {
			make: async ({ name, choices }) => createYourWorkspace(name, choices), // the new one's id
			choices: [
				{
					key: "sharing",
					label: "Share its questions and answers?",
					initial: "off",
					options: [
						{ value: "off", label: "Don't share" },
						{ value: "on", label: "Share to help improve it" },
					],
				},
			],
		},
	},
	extensions: {
		pages: [
			{ path: "/account", Page: Account, signedIn: true, inApp: true },
			// A page beside a workspace's list names it as the app's routes do: `:space`.
			{ path: `${INBOX_ROUTES.space}/members`, Page: Members, signedIn: true, inApp: true },
		],
		accountMenu: [{ label: "Your account", to: "/account" }],
		workspaceMenu: (workspace) => [{ label: "Members", to: `${inboxPath(workspace)}/members` }],
		Banner: ({ workspace }) => <YourBanner workspace={workspace} />,
		// Optional: what to draw in place of the ask open beside the list, if anything.
		useCover: (workspace) => useYourCover(workspace),
		// Optional: your words on the person's asks while they are paused: { line, onSubscribe? }.
		useWalled: (workspace) => useYourWall(workspace),
	},
});

createRoot(document.getElementById("root")!).render(
	<RegistryProvider>
		<App />
	</RegistryProvider>,
);
```

Every port is a React hook or a component, so a deployment reads its session and workspaces however
it keeps them. The app imports no sign-in library; a test keeps it that way.

## What it serves

- `/w/:space` and `/w/:space/asks/:askId?owner=<owner>`, the contract's `INBOX_ROUTES`: a
  workspace's inbox, through the client `useClient` gives for it, with an ask open by its id and its
  owner, the person whose store holds it (`inboxPath(space, ask)`, from the client). The server's
  links to asks are built the same way (its `APP_INBOX`); a link
  with no `?owner=` names no ask, and says nothing is there. Nothing opens until the server says
  who is signed in; where it couldn't, the page says so, with why, Try again and Sign out. Someone
  signed in with one of their agents' credentials is told so, in the deployment's words for its
  sign-in (`session.agentCredential`), or else in neutral ones, with Sign out.
- `/w/:space/connect` (`connectPath(space)`): how to connect an agent, beside the list. Its commands
  name where the workspace's Loopback is served, as its client does (`baseUrl`), which need not be
  where the app is (`connectCommands`). Whether agents sign in with OAuth or send a token comes from
  the server itself: with OAuth it is the plugin to install, with a token the MCP server to add.
- `/sign-in`: the deployment's own sign-in page. Once someone is signed in, it sends them on to
  `next`, a path in the app, or to the page `continueAt` names, loaded in full: an OAuth
  authorization an agent started, say. In its add mode (`addAccountPath(next)`), someone signed in
  is shown it with `beside`, to add another account.
- `/`: the workspace the person prefers (`usePreferred`), or their first.
- The deployment's pages, drawn with `Page` and `Section`. One marked `inApp` sits inside the app, a
  card beside the list of the workspace its path names or the one the person prefers; any other
  stands alone, with the wordmark above it and its way back.
- Any other path: a page that says nothing is there, with the way to the inbox. It needs no one
  signed in. A workspace that isn't the person's says so the same way.

## More than one account

A deployment that keeps more than one account signed in in a browser, as hosted does, says so with
`session.useAccounts`: the account in use (`active`, which `useSignedIn` and `Workspaces` answer
for), the others with their workspaces, and `switchTo`, `signOutOf` and `canAdd`. Without it, as on
self-host, the menus are as they were.

- The person's menu lists every account under Accounts, the one in use ticked. Picking another
  switches to it and opens its inbox; each other has a Sign out of its own, which signs that one
  out alone, and the app then forgets its drafts alone (`forgetDrafts(id)`). The sign-out below
  them is Sign out of everything. Add another account, where `canAdd`, opens the sign-in page in its
  add mode, with one account signed in too.
- The workspace menu lists the workspaces of the account in use, then each other account's under
  its name. Picking one of those switches to that account, then opens it.
- A link to a workspace of another account says whose it is, beside the list of the account in
  use, with Switch to them, and is never opened as the account in use. A workspace no account here
  has is not theirs, as before.
- From a switch until `active` is the account switched to, the pages it changes wait. So `active`
  changes only once `useSignedIn` and `useList` answer for that account.
- In add mode, `SignIn` is drawn with `beside`, the account that stays signed in, and `next`, where
  Back goes. Once another account is the one in use, the page goes on to `next`.

## Drawing a deployment's own pages

The parts the app's own pages are drawn with, for a deployment's pages to look as the app does:

- `CardPage`: one thing to do, alone on the canvas, as signing in or joining a workspace is. A card
  in the middle, headed by the loop's `Mark` or the page's own (a `WorkspaceTile`, say).
- `Action`, `ActionLink` and `Actions`: buttons by what pressing them does (`primary`, `secondary`,
  `ghost`, `danger`), in the colours the reply dock uses, at a card page's size, beside a field's,
  or in a row's. `Actions` sets them side by side, sharing the width.
- `Field`, `Select`, `Switch` and `Line`: a field with its label above, beside or for assistive
  technology only; a pick of a few things; on or off; and a line holding a field and its buttons,
  which wraps on a narrow screen.
- `Section`'s `action`: a control beside its heading and line, as an Add button is, or at the end of
  the heading, as a switch is (`actionAt: "heading"`).
- `Rows` and `Row`: things of one kind, one to a row, each with what leads it (an `Avatar`, an
  `IconTile`), its name, a line about it, and what can be done to it. A `roomy` row stands taller,
  as the Groups list's do. What can be done goes under the name where a row is too narrow for both,
  unless it is `oneLine`, as a group's people and the Groups list are: it then stays on the row's
  line, and a name too long for what is left is cut short with an ellipsis, named whole in its title.
- `Page` and `Section`: a page off the inbox, its title, what it's for and its parts. A page whose
  content heads itself, as a group's does, gives no `title`. Whatever children are passed are drawn,
  `null` too; a page given none ends at its description.
- `Notice`: something the deployment asks of the person while they work, as a slim card: what its
  `Banner` draws.
- `Failed` and `Done`: what a change was refused with, under its field or above the buttons that
  would try again, which assistive technology says as it shows; and that it went through: "Saved."

The top of the list holds the wordmark and notifications, and under them the workspace switcher,
where there is more than one workspace, a way to make one, or items of the deployment's own. Its
menu lists each workspace with how many people are in it and what waits there, where the deployment
says (`people`, `waiting`), then the deployment's items and making a new one. The `Banner` sits above
whatever is open beside the list, as wide as it; on a phone, at the top of the list. The person's menu is at the
foot of the list: connecting an agent, the deployment's account items, and signing out, where there
is something to sign out of, which first lets go of every unsent reply kept in the browser. Folded to a rail, the list keeps both, as the mark and an avatar.

At a plan's limit Loopback pauses a person's asks, and its feeds say so: `usePaused`, from the inbox,
is until when. `useCover` and `useWalled` are called inside the workspace's inbox, so both read it.
`useCover` draws something of the deployment's, its wall, in place of the ask open beside the list: it
comes up over the view the person is on, gives way to an ask they open from then on, and shows again in
the inbox with no ask open, until it is `undefined`. A page comes before it. The ask under it is kept as
the person left it. `useWalled` gives the inbox its `walled` (the inbox's `Walled`): a paused ask's moves
give way to its line, and Subscribe where it offers one.

## The person's account

`AccountPage` is the person's account as every deployment draws it, so hosted's and self-host's are
one page: "Your account", who is signed in where the person has an email address, and "You", with
their picture, name and email address in that order. What the deployment lets them change, it says
with a port, and a row with no port is drawn as it is: no `picture`, no Picture row; no `rename`, the
name with no Save; no `changeEmail`, the address with no Change. A person with no `name` has no Name
row, and with no picture their face is the figure, not initials, as the account menu draws someone
the deployment shows no name for. Each port resolves once its change
has gone through, or rejects with an `Error` whose message the page says ("That did not go through."
for anything else, and with it that Loopback couldn't be reached for the `TypeError` a browser's
`fetch` throws; a picture's refusal is the control's to say). A deployment's own sections say theirs
with the inbox's `refusalOf` and `reasonOf`, in the same words. `refused` gives what to
draw under that message, from what the change was refused with, such as a link to help with it: the
page takes both away together, at the next change or at Cancel. While one change is
under way, every row's buttons wait. After a change of picture the page calls `reread`, so it and
the account menu draw the new one. `about` says who sees their name and picture, hosted's words
where it isn't given. The deployment's own sections go after "You" as children, and `footer` goes
at the page's foot. Until `person` is known, a loader stands in for the sections.

Hosted's, with everything to change and its own sections after, once the session has the person:

```tsx
<AccountPage
	person={{ name: user.name, email: user.email, picture }}
	picture={workspace === undefined ? undefined : { upload, remove }}
	rename={rename}
	changeEmail={async (to) => {
		await startChange(to);
		return `Approve the change from the email we sent to ${user.email}. Then confirm ${to} from the email it gets.`;
	}}
	nameMax={NAME_MAX}
	reread={async () => {
		await session.refetch();
	}}
	footer={<LegalLinks />}
>
	<Passkeys />
	<Agents />
</AccountPage>
```

Before then it draws `<AccountPage person={undefined} footer={<LegalLinks />} />`, the loader and the footer.

Self-host's, where a picture is the one thing to change and a person has no name to show, only their
key in its tokens:

```tsx
<AccountPage
	person={me && { picture: me.picture }}
	picture={{ upload, remove }}
	reread={readMeAgain}
	about="Your name and picture show on what you answer, and to everyone who uses this Loopback."
/>
```

## A workspace's groups

People are put in groups so an ask can be shared with a few of them rather than everyone. The pages
for them read the workspace's groups and people as the inbox's Share control does, one read for both
(`groupsAtom`, `peopleAtom`), and read the groups again after every change (`useGroupsAgain`), so
none shows a list from before it.

- `groupsPages(base)`: the pages of a workspace's groups, for `extensions.pages`. `base` is their
  route pattern holding `:space`, as `/w/:space/groups`: the list there, a group at
  `${base}/:group`, each drawn inside the app beside the list. `groupsMenuItem(workspace)` is a
  `MenuItem` leading to the list.
- `GroupsPage({ workspace, base })` and `GroupPage({ workspace, base, group })`: those pages as the
  app frames them, a page titled Groups with the way back to the inbox, and a group's own with the
  way back to the list. Where the deployment lists no people, the Groups page says it has no one to
  put in a group, and nothing else.
- `GroupsList({ workspace, base })` and `GroupDetail({ workspace, base, group })`: what those pages
  hold, with no page, card or h1 of their own, for a page of the deployment's to hold, as hosted's
  workspace settings do under their Groups tab. `GroupDetail` draws its own "Groups ›" step back to
  `base` above the group's name, a section's heading. Neither goes anywhere but under `base`: a row
  opens `${base}/{id}`, New group opens the group it made, and Remove group goes back to `base`.
  Owners and admins make, rename and remove groups and choose who is in them; anyone else only
  reads. Each change that needs a recent sign-in goes through `useSignInAgain`.
- `AddPeople({ group, people, onAdd })`: the picker a group's page adds people with, a search over
  everyone the workspace lists, with Add, or the group's name for someone in it already.
- `pageOf(items, shown)` and `matches(text, ...fields)`: how those lists show twenty at a time and
  search what was loaded, for a deployment's own lists to do the same. `pageOf` gives the first
  `shown` and how many are left; `matches` says whether what someone typed is in any of the fields,
  whatever its case.

## Signing in again

Where the deployment asks for a recent sign-in, the server refuses some changes to someone whose
sign-in isn't: removing a group, setting who is in one, and changing who may decide an ask. It
answers 403 `auth.reauthenticate`, and changes nothing. A page that makes such a change, the app's
or a deployment's, runs it through `useSignInAgain`:

```tsx
const signInAgain = useSignInAgain();
const exit = await Effect.runPromiseExit(signInAgain(client.removeGroup(id)));
// Some where it went, None where the person was asked to sign in again; any other refusal fails.
```

On that refusal the app asks the person, over whatever is on screen: "Sign in again to do this",
Sign in or Cancel. Sign in calls the session's `reauthenticate` with the path they are on, as
`safeNext` keeps it, which takes them through a fresh sign-in and back there, and they make the
change again. `next` comes back through an address anyone can write, so the way back goes only to
`safeNext(next)`, which the app exports. A way in that fails says so itself; the prompt stays, to
try again or cancel. Cancel leaves everything as it was. The page shows no error and nothing as done; any other refusal reaches it as
it would have. A deployment's own refusal of the kind goes through it too, as an `ApiError` with
that status and code.

## Styling

Beside the inbox's, in your stylesheet. It gives Kumo Loopback's type and colours, and sets the
`--loopback-*` colours of the inbox's canvas, cards, dock and diffs, in light and dark:

```css
@import "@loopbacktools/inbox/styles.css";
@import "@loopbacktools/app/styles.css";
```

The stylesheet also gives the page its base: `html`, `body` and `#root` fill the screen, on Kumo's
canvas, with the app mounted in `#root`.

## The page

What the page you draw the app in must say in its head is `REQUIRED_HEAD`, from
`@loopbacktools/app/shell`: a viewport that reaches under a phone's home indicator and resizes for
its keyboard, and dark, whatever the system prefers, so nothing flashes light before your script
runs. `data-mode="light"` gives the light theme.

```html
<html lang="en" data-mode="dark">
	<head>
		<meta
			name="viewport"
			content="width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content"
		/>
		<meta name="color-scheme" content="dark" />
	</head>
	<body>
		<div id="root"></div>
	</body>
</html>
```

`checkHead(html)` says what a page lacks of it, so your tests hold your `index.html` to it:
`expect(checkHead(await readFile("index.html", "utf8"))).toEqual([])`. Serve the page under the
inbox's Content-Security-Policy (`INBOX_POLICY`, in `@loopbacktools/inbox`'s README). That policy
runs no inline script, and in dev the React plugin writes its refresh preamble inline:
`preambleFromItsModule`, from `@loopbacktools/app/vite`, loads it from its module instead.

```ts
import react from "@vitejs/plugin-react";
import { preambleFromItsModule } from "@loopbacktools/app/vite";

export default defineConfig({ plugins: [react(), preambleFromItsModule(react.preambleCode)] });
```

## Stability

Until 1.0, a minor release may change this package's API. Pin the minor version you build on.

MIT licensed.
