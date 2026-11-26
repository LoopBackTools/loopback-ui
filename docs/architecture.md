# Architecture

Two React packages, built on the client and on no part of the server.

## The packages

- **`@loopbacktools/inbox`** is the inbox as components. A host renders `Inbox` inside `InboxProvider`
  and a `RegistryProvider`, and draws its own header and footer in the list through `Inbox`'s props.
  It exports (`packages/inbox/src/index.ts`):
  - `InboxProvider`, `Inbox`, `SearchButton`, and `Sheet` and `Lane` for a host's own sheets;
  - the hooks `useClient`, `useInbox`, `useSidebar`, `useSearch`, `useAttention`, `useNotifications`,
    `useNow`, `useMe`, `useWhoami`, `useWhoamiResult` and `useAskWhoamiAgain`;
  - `askKey` and `headline` for naming an ask, `asker`, `whoIs` and `initials` for naming people,
    and `buttonTone`;
  - the types `InboxClient`, `InboxNavigation`, `Sidebar`, `SearchFilter`, `KnownAsk` and
    `ButtonTone`;
  - and, from `@loopbacktools/inbox/policy`, the content policy the inbox needs (`INBOX_POLICY`) and
    the checks a deployment holds its page's policy to.
- **`@loopbacktools/app`** is the inbox, routed, with its header and pages. It exports
  (`packages/app/src/index.ts`) `createLoopbackApp(options)`, which gives a component to render; the
  parts a deployment draws its own pages with, `Page`, `Section`, `CardPage`, `Notice`, `Row` and
  `Rows`, `Action`, `ActionLink`, `Actions`, `Field`, `Line`, `Options`, `Select`, `Switch`, `Avatar`,
  `IconTile`, `WorkspaceTile`, `Mark` and `Wordmark`; and the types of its ports. Its subpaths give
  the page's head (`/shell`), the Vite preamble (`/vite`) and the base styles (`/styles.css`).

`packages/playground` is private: a Vite app on an in-memory client, for working on the UI without a
server.

## The app's ports

A deployment fills in `LoopbackAppOptions` in a short entry file of its own, and the app needs nothing
else from it:

- **`session`** says who is signed in (`useSignedIn`), and holds the `SignIn` page, the way a
  signed-in person signs in afresh (`reauthenticate`), which the app offers where the server refuses
  a change for a stale sign-in, and, optionally, `continueAt` for a page of the server's that follows
  sign-in.
- **`workspaces`** lists the workspaces the person can open (`useList`), gives the client for one
  (`useClient`), and optionally says which opens first (`usePreferred`) and makes a new one (`create`).
- **`extensions`** is optional: the deployment's own `pages`, items for the `workspaceMenu` and the
  `accountMenu`, a `Banner` above a workspace's inbox, `useCover`, which draws in place of the ask open
  beside its list, and `useWalled`, its words on the person's asks while they are paused.

The app's routes are the contract's (`INBOX_ROUTES`: `/w/:space`, `/w/:space/asks/:askId` and
`/w/:space/connect`), and every link to one is built with its `inboxPath` and `connectPath`, which
the client re-exports, so a link an agent hands out leads where the app serves. A deployment's own
page beside a workspace's list names it by `:space`.

The ports are the whole seam. The app holds no sign-in, billing or workspace logic of any deployment.

## What they are built on

The inbox imports `@loopbacktools/client`. The app imports the client and `@loopbacktools/inbox`.
Neither imports `@loopbacktools/server`, so a deployment's server can change without them.

`scripts/architecture.test.ts` reads every module under `packages/inbox/src` and `packages/app/src`,
the two released packages: each TypeScript, JavaScript and JSX file, declaration files included.
`packages/playground` is private and released by nothing, so it is not read.

It reads a file's imports through the import reader in `tools/architecture/`, which loopback-server,
loopback-ui, hosted's repo and self-host share as one tree: `scripts/tooling.test.ts` holds the
folder to the server's git tree hash, computed from the files on disk, so a copy that drifts fails.
The reader parses a file with TypeScript's own parser, so it sees every way the file names a module,
wherever it is: an import or export declaration, type-only ones included, `import x = require()`,
`import()` and `require()`, a type that names a module (`import("…").T`), a reference directive and a
module augmentation, in a `.tsx` file as in any other, and nothing in a comment or a string. A path
is judged by where it leads, with `.` and `..` resolved, not by how it is spelled.

It fails on:

- an `@loopbacktools/*` import outside the set each package may use: the client and the contract for
  the inbox, and those and the inbox for the app. The contract is in it as what the client is built
  on, though neither package imports it today;
- an `@loopbacktools/*` import the package does not declare as a peer, since the release check holds
  a line to the peers its packages declare and to nothing else;
- any other import that not every deployment shares, such as a sign-in library;
- a path that leads outside its package;
- a module named only as the code runs (`import(name)`), since no rule can read which it is;
- a folder that isn't there, or holds no module.

## Headless by default

A front end of your own needs only `@loopbacktools/client`, and the contract's types, which the client
is built on. The inbox and the app are optional layers on the client. Between the two, a host that
wants our inbox's state without our markup uses `InboxProvider` and the hooks, and leaves `Inbox` out.

The inbox and the app restate none of the rules the contract and the client own: they read them, so
a front end of your own reads the same. The words search finds an ask by and the inbox bolds
(`searchWords`), a permission prompt's parts, the agent's words for its call and its choices
(`toolCallParts`, `agentWords`, `ALLOW`, `DENY`, `allowsCall`), whether answers fit a question ask (`answersProblem`), what a review showed at a
version, its blocks and the whole of it (`contentAt`, `promptAt`), an ask's key and its inverse (`askKey`, `refOfKey`), the limits a front end
checks before it sends (`LIMITS`), the refusal codes (`CODES`), the inbox's paths (`INBOX_ROUTES`,
`inboxPath`), the commands that connect an agent (`connectCommands`, from the client's `baseUrl`,
wherever the page is served), and when an ask is snoozed (`isSnoozed`) are all the contract's or
the client's. So is what the inbox holds of an ask: the client's inbox, its lists and what its feeds
heard past where they stop (`heard`). Only an ask open beside the list that the inbox holds none of,
archived or older than its lists, is fetched by its owner and id, and only until the feeds hear it
change. Which asks are the person's to answer, as Your turn lists them, is the inbox's `needsMe`:
their move and not snoozed, and theirs to decide by the `permissions` the server stamps on each ask
for its reader, so an ask shared with them to see only never is.

## The release line

`pnpm pack:release` (`scripts/pack-release.ts`) packs both packages with `packRelease` from
`@loopbacktools/server/release`. The manifest, `release.json`, travels in the app's tarball. The line
is `@loopbacktools/inbox` and `@loopbacktools/app`, at one version and one commit (`scripts/ui-line.ts`).

While the server line vendored in `vendor/` is unreleased (its version stamped `r<revision>.g<sha>`),
this line can't be released: `pnpm pack:release` refuses, and `pnpm pack:unreleased`
(`scripts/pack-unreleased.ts`) packs it as the server line packs itself then, `packRelease`'s
`unreleased` at the server line's open revision: every package at the line's version with
`r<revision>.g<short sha>` appended (`0.8.0-dev.0.r4.g1a2b3c4`), private, so `npm publish` and
`pnpm publish` refuse it, and the app's peer on the inbox stamped the same way. The packages take the
server line's client as a peer from the workspace's catalog (`catalog:`), which `pnpm vendor:server`
sets to the vendored version exactly while it is unreleased, so an unreleased UI line accepts no other
build of the client than the one it was tested with, and to a range from it once it is released.

A deployment holds its install to the pin the script prints with `checkReleases`, from the same
module, together with the server line: one call checks both lines. A peer one line takes from the other
(the UI's `@loopbacktools/client`) is held to the range the UI declares, and the server line verifies
its files. At the version the UI was tested with, it must also be the build the UI was tested with:
its installed folder's digest must be the one the UI's `release.json` records in `contents`, since dev
builds share a version (`0.8.0-dev.0`), which the range can't tell apart. Another version in the range
passes on the range alone. The pin names one commit, so a later commit means packing again.
