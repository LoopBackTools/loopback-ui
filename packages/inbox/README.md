# @loopbacktools/inbox

The [Loopback](https://github.com/LoopBackTools/loopback) inbox as React components: every ask your agents
raise, in a list, and the one open beside it, answered in place, kept live as agents ask and reply.
It is the inbox Loopback deploys, made to render inside an app of your own, with your sign-in and
your routes around it.

```sh
pnpm add @loopbacktools/inbox @loopbacktools/client @cloudflare/kumo @effect/atom-react effect react react-dom
```

## Rendering it

Hand it a client from [`@loopbacktools/client`](https://www.npmjs.com/package/@loopbacktools/client), and tell it
how your app moves between asks:

```tsx
import { RegistryProvider } from "@effect/atom-react";
import { Inbox, InboxProvider } from "@loopbacktools/inbox";
import { type AskRef, inboxPath, make } from "@loopbacktools/client";
import { useMemo } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";

function Asks({ workspace }: { readonly workspace: string }) {
	const { askId } = useParams();
	const [search] = useSearchParams();
	const owner = search.get("owner");
	const navigate = useNavigate();
	// An ask by its id and its owner, the person whose store holds it: ids are unique only there. The
	// contract's paths (`INBOX_ROUTES`), each part encoded, as the server's links to asks are.
	const pathOf = (ask: AskRef) => inboxPath(workspace, ask);
	// A client per workspace: hand over another, and the inbox follows that one instead.
	const client = useMemo(
		() => make({ baseUrl: location.origin, token: () => tokenFor(workspace) }),
		[workspace],
	);
	return (
		<InboxProvider client={client}>
			<Inbox
				selected={askId === undefined || owner === null ? null : { id: askId, owner }}
				onSelect={(ask) => navigate(ask === null ? inboxPath(workspace) : pathOf(ask))}
				hrefFor={pathOf}
			/>
		</InboxProvider>
	);
}

// Once, around the app: the inbox keeps its state in Effect atoms.
<RegistryProvider>{/* your app */}</RegistryProvider>;
```

`tokenFor` stands for however your app gets a fresh token; the client calls it for every request, so
a short-lived JWT is never sent stale.

`Inbox` fills the element it is drawn in, which needs a height. Its shortcuts (digits to pick a
choice, ⌘↵ or Ctrl↵ to send) work from anywhere on the page except your own controls. Where other
people's agents ask in the same space, it offers a switch between everyone's asks and the person's
own agents'.

On a wide screen the list and the open ask are cards on a dotted canvas, and the reply is docked over
the bottom of the screen, with ⌘↵'s keys on the button it presses. The list resizes by its edge and
folds to a rail of icons; both are remembered in the browser. On a phone the list and the ask take
the screen in turn. Pass `header` and `footer` to put your own controls at the top and foot of the
list, such as your name, notifications and the person's menu; they read `useSidebar()` to draw
themselves compact on the rail.

A yes, which is Allow, Approve or Done, is sent once every part of the ask has been on screen for half
a second, clear of the dock. Until then a press on it, or ⌘↵, sends nothing: it moves the page to the
first part that hasn't been, and the dock says so. An ask that fits on the screen takes one press.
What is wider than its box, as a table or a diagram may be, is seen once each part of its width has
been, from its top to its bottom. A plan counts as seen in either of its views, but for the lines
Rendered leaves out, which it opens Raw for. A picture that is still loading hasn't been seen. A file
the person folded isn't waited for; one they didn't is opened. A diagram on its own stage counts once
all of it has been in view, however small.

What a press can't bring on screen keeps the yes from being sent: the dock says what it is, and the
page's `reportError` hears of it once, as `TableNotShown`, `PictureNotShown`, `DiagramNotShown` or
`TextNotShown`, with nothing of what the ask says. Every answer but a yes is sent at once.

A review's diffs are shown file by file in one column, as the boards draw them: each file under its
path, folding by it, its lines numbered as each side numbers them, added and removed lines tinted, the
code plain. The lines are read and numbered by the contract's `diffFiles`, from the client, so every
numbered line is one a note may be on: a line past what its hunk's range counts, as an agent's
hand-written diff can give, is drawn unnumbered.

When Loopback is updated under the page, the inbox says so above the list. A later deploy is offered
as a reload. A later revision of the contract reloads the page, your app around it included, the next
time the page is hidden, never under the person. What they have written and not sent, on any kind of
ask, is kept in the browser's `localStorage` and is there after the reload.

## Content Security Policy

What agents send is drawn as content, never run: markdown's HTML shows as text, and a diagram's SVG
is cleaned of scripts, handlers and links. But agent content can still name an outside address that
the browser fetches: a picture or stylesheet a Mermaid diagram names while Mermaid lays it out in
the page. (A markdown image loads nothing but an upload or a picture written into it as a `data:` address.) The inbox can't stop
those fetches; only a Content-Security-Policy
on the whole page can. Serve the page that draws the inbox with the one it ships, `INBOX_POLICY`
from `@loopbacktools/inbox/policy`, directive by directive, each source in it said why: `blob:`
for uploads, which the inbox reads through the API and draws from `blob:` addresses.

Add only what your own page needs, and hold the policy you serve to it in your tests.
`policyProblems(served, extra)` says how a served header differs from `INBOX_POLICY` and your own
sources, and is empty when it is exactly those; `policyHeader` writes a policy as a header, and
`directivesOf` reads one. A page that reaches Loopback on another origin adds that origin, its
events socket's included, to `connect-src`:

```ts
import { policyProblems } from "@loopbacktools/inbox/policy";

const served = (await fetch(page)).headers.get("Content-Security-Policy");
expect(
	policyProblems(served, {
		"script-src": ["https://challenges.cloudflare.com"],
		"frame-src": ["https://challenges.cloudflare.com"],
	}),
).toEqual([]);
```

## Secrets

The inbox warns before a reply that looks like a secret goes, by one list of the patterns a secret
is known by, and exports it as `@loopbacktools/inbox/secrets` for anything else that has to find
one. It imports nothing, so it runs in a Worker as well as the page.

Each pattern knows a secret by its own shape (a private key, a JWT, a webhook's address, credentials
in a URL, a token or key by its prefix, or a long run of random characters) or by the words around
it that name it (a key's name and its `=` or `:`, `Bearer`, `Basic`). `looksLikeSecret(text)` says
whether text holds a key by its own shape, which is what the inbox warns of: the same naming words
come up as often where there is no secret. `withoutSecrets(text)` takes out each secret the warning
read, as `redactSecrets` would replace it, so one press of Remove it clears what it warned of; from a
URL it takes the user and password and leaves `scheme://` and the `@`, and from a long run of random
characters that starts with a key's name and its `=` (`STRIPE_KEY=…`) it takes the key and leaves the
name. A Slack or Discord webhook's secret is its whole link, to the next space, with whatever rides
on it after its path, less the punctuation that ends it: a full stop, or a markdown link's `)`. A
secret typed hard against the word or link beside it goes with what taking it out alone would join
into a key or bare, such as credentials in a URL glued after a key, so one press still clears it.
Only the run between spaces around each place Remove it closes up is read again, up to a sixteenth
of the text's length and 16,384 characters in all, so a run past that, or a private key's first line,
which holds spaces, can still need a second press.
`redactSecrets(text, replacement)` reads every pattern, named ones too, and puts `replacement` in
place of each secret, keeping what names it: `Bearer `, `Basic `, a key's name and its `=` or `:`, a
URL's `scheme://` and its `@`.

```ts
import { redactSecrets } from "@loopbacktools/inbox/secrets";

redactSecrets("password=hunter2", "[redacted]"); // "password=[redacted]"
```

## Styling

The components are styled with [Kumo](https://www.npmjs.com/package/@cloudflare/kumo) and Tailwind 4
utility classes, generated by your app's Tailwind build. In your stylesheet:

```css
@source "../node_modules/@cloudflare/kumo/dist/**/*.{js,jsx,ts,tsx}";
@import "@cloudflare/kumo/styles/tailwind";
@import "tailwindcss";
@import "@loopbacktools/inbox/styles.css";
```

Kumo themes by `data-mode="light"` or `"dark"` on the root element, which your app sets. The canvas,
its cards, the dock, and a review's diffs, code, image regions, comments, avatars and pins,
its Side | Inline switch and a phone's sheet of comments, an action's boxes to tick and the warning on
a reply that looks like a secret, an update's Live chip, checklists and tables, a plan's Raw, its
warning and hidden lines, and the menu of modes beside its Approve, a closed ask's ending, its
Archived chip, its Archive button and its content as it closed, Snooze, its menu and its phone
sheet, and search, its field, filters and the words it found, take their colours
from `--loopback-*` custom properties, falling back to Kumo's or to the boards' own values;
`@loopbacktools/app/styles.css` sets them all, in both modes. Code in a language the inbox knows
(the one a code block or a fence names, or its file's extension says) is coloured in the dark theme
alone, from `--loopback-code-*`, which the app's stylesheet sets for it. The colours are laid over
the code as highlights of the page (the CSS Custom Highlight API, which needs no change to your
content security policy), so a browser without the API draws code plain.

Diagrams are drawn for the dark theme only. A page that shows them sets `data-mode="dark"`: in the light
one their colours stay dark, and many of their words can't be read.

## Around it

- `InboxProvider` takes the client (`InboxClient`, revision 6's whole, as `make` gives it) and holds
  the inbox for everything inside it; `useClient()` is that client. `InboxNavigation` is what
  `Inbox`'s `selected`, `onSelect` and `hrefFor` make. `KnownAsk` is an ask of a kind this inbox
  knows how to draw. `buttonTone` and its `ButtonTone` are the inbox's button colours, for a host's
  own buttons beside them.
- `InboxProvider` also takes an optional `signInAgain` (a `SignInAgain`): how a host runs a change the
  server may refuse for a stale sign-in, giving back some of its result, or none once the person is
  asked to sign in again. Without one a change gives back what it gave. `useSignInAgainPort()` is the
  one in hand, for the changes the inbox makes.
- `InboxProvider` also takes an optional `pictureOf` (a `PictureOf`): a person's picture by their id,
  as an address an image can load, or none. People are drawn by it in a thread's room, on its
  cursors and beside what they wrote, and by their initials where it gives none or the image fails.
  `usePictureOf()` is the one in hand.
- `useInbox()` is the inbox state, for a header that shows whether it is live.
- `groupsAtom(client)` and `peopleAtom(client)` are the workspace's groups and the people it lists,
  read once for the Share control and the app's Groups pages alike, and again as the Share menu
  opens and as it sends a share. `useGroupsAgain()` reads the groups again into `groupsAtom` and
  gives back the list it read: run it after any change to the groups, so nothing shows the list from
  before it.
- `ShareMenu` is the Share button with its menu, or its sheet on a phone, for something of your own.
  You say whom it is shared with (`shared`, a `Chosen`), what they can do (`can`, one `Can` for each
  choice) and how a change is made (`send`), which is given the new `Chosen` and the groups and
  people it reaches (a `Reach`). Where a change can't be made, fail with a `NotShared`, whose `said`
  is what the menu then says. `WhoHasAccess` is the same button for somebody who can only read the
  list, which you give it as an `Access`.
- `useSidebar()` says whether the list is folded to a rail, and folds or opens it (a `Sidebar`), for
  a header or footer that draws itself compact there.
- `SearchButton` is the magnifier that opens search, for your `header`: put it before your
  notifications, as on the boards, in full and on the rail. Search takes the list's place, opening
  the list out from its rail while it is open, and on a phone takes the screen, with Cancel. It
  searches everything the person was asked and answered, through the client's `list`: a field that
  searches 200 ms after the last key, All, Open or Closed, any one project, "N results", and each
  result with the line that matched, its words in bold as the server's index found them (split,
  folded and stemmed as its FTS5 `porter unicode61` tokenizer is), its project, date and how it
  ended, or Archived. A search by words comes in one page, the best matches first; a list without
  words, as Recent's "Show all N" opens (Closed, no words), comes a page at a time as the person
  scrolls. Each result shows the ask as the inbox holds it, where it does, so it moves as the feeds
  hear it change. A result opens as the search found it, though the inbox's lists don't hold it, and
  while search stays open, the ask opened from it marks the words searched for: in its title, its
  markdown (code aside) and a question's labels, choices and answers.
- `useSearch()` is that search's state, for controls of your own: `open`, `start(from?)` to open it
  afresh, filtered (`"all"`, `"open"` or `"closed"`, `SearchFilter`) and with words, and `close()`.
  Outside an `Inbox` it is closed and does nothing.
- `FoldButton` folds the list to a rail, or opens it out: the list's own control, for your header,
  after Search and notifications in full and under the mark on the rail. It draws nothing on a
  phone, where the list doesn't fold.
- `Inbox`'s `main` opens a page of yours beside the list in place of an ask; draw it in a `Sheet`, a
  card at the ask's width that takes the screen on a phone, with the way back to the list. `banner`
  puts a notice of yours above what is open, as wide as it, or on a phone at the top of the list;
  `Lane` draws anything else at that width.
- `Inbox`'s `cover` draws something of yours in place of whatever ask is open, a wall at a plan's limit,
  say: on a phone it takes the screen, over the list too. The ask under it is kept as the person left it,
  what they wrote in it included, and is open again once you give no `cover`. A reply that lands
  meanwhile moves them nowhere. Your `main` page comes before it.
- `usePaused()` is until when the person's own asks are paused, as at a plan's limit, as the feeds say it
  (`InboxState.paused`) and until the page's clock ends it; `undefined` while they carry on.
- `Inbox`'s `walled` (a `Walled`) is your words on the person's own asks while they are paused. Loopback
  says whose are, takes no move on one and lets no agent collect an answer. Each reads and is searched as
  ever, but offers no snooze or archive, nothing says an agent waits, in words or in orange, in the list
  or on the open ask, and nothing is sent: each dock's box and moves, on every kind, give way to `line`,
  your own words on the plan and when it resets, and to a Subscribe button that calls `onSubscribe`,
  where you give it (an owner's, say; anyone else reads the line alone). Without `walled`, and on anyone
  else's paused ask, the line says until when; someone a hook's ask is shared with reads it in place of
  who can answer. ⌘↵ presses nothing, and a question's choices and the boxes
  under them are shown but take nothing. What the person wrote, picked and ticked is kept, as are comments
  on a review, which can still be written, and a phone's way to them stays. Once the feeds say the asks
  carry on, each dock is back as it was, with their drafts in it and nothing to reload.
- `useAttention(inbox, notify, open)` keeps the person's attention where it is needed. The tab's
  title counts what needs them, as "Needs you" lists it (`needsMe`): no snoozed ask, and none shared
  with them to see only. A new ask raises a notification while they're looking elsewhere, in another
  tab or another app; clicking it opens the ask, and it goes once the ask no longer needs them. A
  snoozed ask counts and notifies the moment it wakes. A browser that only notifies through a
  service worker, as Chrome on Android does, gets the title alone. `useNotifications()` asks the
  browser's permission once, remembers the person's choice, and says when the browser has blocked
  notifications, which only its settings can undo.
- `useNow(asks?)` is the time from the page's one clock, for anything drawn with it, as hosted's wall
  is: every caller reads the same time, ticking every half minute, and again the moment the first of
  `asks` the person snoozed wakes (`snoozedUntil`), so one caller's asks move every other's. The
  inbox's `needsMe(ask, now)` says whether an ask is the person's to answer now, as "Needs you" and
  the tab's count have it: their move and not snoozed, an update among them but not one that only
  tells them something, and theirs to decide, so an ask shared with them to see only never counts. `headline(ask)` and `asker(ask, me)` name an
  ask and its agent in the inbox's words; `initials(name)` is an avatar's. `PictureEdge` is the line
  inside a picture's edge, for a tile of the host's own: it goes last in a positioned tile.
- `forgetDrafts()` lets go of every unsent reply kept in this browser, and of every draft and
  place a mounted inbox holds for the page. `forgetDrafts(reader)` lets go of that reader's drafts
  alone, as when one of several accounts signed in signs out, and of the places the page holds. The inbox keeps each draft under the reader `whoami`
  names, so one person never opens another's; the app calls this at sign-out, and a host that signs
  people out itself calls it too. A reply that reads as a secret is never kept in storage, only for
  as long as the page holds the inbox (its `InboxProvider`), so going to another ask and back finds
  it.
- `reasonOf(cause)` and `refusalOf(cause, undone)` say why a call to Loopback failed, for pages of your
  own: in the server's words, or that Loopback couldn't be reached. The first is a sentence to put after
  your own, "The groups didn't load."; the second stands alone, and is your `undone` where there is
  nothing else to say.
- `busyButton({ busy, disabled, onClick })` is what a button of your own takes so that it keeps the
  keyboard's focus while its press is under way.
- `useFocusPast(ref)` is for a notice of your own that goes once it is answered: the focus, which would fall to
  the page with the button that was pressed, goes on to the heading of what stands under it.
- `useMe()` and `whoIs(actor, me)` name people as the inbox does: "You", or their name.
  `useWhoami()` is who the client signed in as, whole: their role, and whether the credential is
  the person's own or one of their agents', once Loopback says. While Loopback says its core is on
  its way (`core.retry_later`), whoami is asked again for as long as the page holds it: as long after
  each refusal as its `Retry-After` asks (the client's `retryAfter`, at most a minute), never sooner
  than half a second, and where it sends none, backing off from half a second to at most 10 seconds
  apart. A whoami that never reached Loopback, or met it failing otherwise, is asked again a few
  times, backing off; one refused for any other reason stays a failure. `useWhoamiResult()` says
  which, being found out, said or failed, and `useAskWhoamiAgain()` asks again, as the inbox's own
  Try again does above the list.
- Asks are named by their owner and id (`AskRef`), as two people's asks can share an id: `selected`,
  `onSelect` and `hrefFor` take one, and `askKey(ask)`, the contract's, is the one string to key an
  ask by. Each ask offers its reader the moves the server stamps on it for them (`Ask.permissions`),
  which is Loopback's one rule: the ask's owner may do anything; someone it is shared with may see
  it and ask back, give a final answer only where its audience lets them decide, and never dismiss
  or share it. Someone who can only ask back gets a dock of their own, "Ask {owner}'s agent a
  question" with Ask back. An ask a hook opened, a permission prompt or a plan, is theirs only to
  see: no move on it is theirs, and its dock is one line, "Only {owner} can answer this." An ask
  offers no move until Loopback says who is reading.

## Stability

Until 1.0, a minor release may change this package's API. Pin the minor version you build on.

MIT licensed.
