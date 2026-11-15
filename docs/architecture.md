# Architecture

Two React packages, built on the client and on no part of the server.

## The packages

- **`@loopbacktools/inbox`** is the inbox as components. It exports `InboxProvider`, `Inbox`, the hooks
  `useClient`, `useInbox`, `useSidebar`, `useAttention`, `useNotifications` and `useMe`, `whoIs`, and the
  types `InboxNavigation` and `Sidebar`. A host renders `Inbox` inside `InboxProvider` and a
  `RegistryProvider`, and draws its own header and footer in the list through `Inbox`'s props.
- **`@loopbacktools/app`** is the inbox, routed, with its header and pages. It exports
  `createLoopbackApp(options)`, which gives a component to render; `Page` and `Section` for a
  deployment's own pages; `connectPath`, `workspacePath` and `followSystemTheme`; and the types of its
  ports.

`packages/playground` is private: a Vite app on an in-memory client, for working on the UI without a
server.

## The app's ports

A deployment fills in `LoopbackAppOptions` in a short entry file of its own, and the app needs nothing
else from it:

- **`session`** says who is signed in (`useSignedIn`), and holds the `SignIn` page and, optionally,
  `continueAt` for a page of the server's that follows sign-in.
- **`workspaces`** lists the workspaces the person can open (`useList`), gives the client for one
  (`useClient`), and optionally says which opens first (`usePreferred`) and makes a new one (`create`).
- **`extensions`** is optional: the deployment's own `pages`, items for the `workspaceMenu` and the
  `accountMenu`, and a `Banner` above a workspace's inbox.

The ports are the whole seam. The app holds no sign-in, billing or workspace logic of any deployment.

## What they are built on

The inbox imports `@loopbacktools/client`. The app imports the client and `@loopbacktools/inbox`.
Neither imports `@loopbacktools/server`, so a deployment's server can change without them.

`scripts/architecture.test.ts` reads every `.ts` and `.tsx` file under `packages/inbox/src` and
`packages/app/src`, the two released packages. `packages/playground` is private and released by
nothing, so it is not read. The test reads every `import` and `export` statement, type-only ones
included (in a `.tsx` file, those at the start of a line, as oxfmt writes them), and every
`import("…")`, dynamic or in a type. It fails on:

- an `@loopbacktools/*` import outside the set each package may use: the client and the contract for
  the inbox, and those and the inbox for the app. The contract is in it as what the client is built
  on, though neither package imports it today;
- an `@loopbacktools/*` import the package does not declare as a peer, since the release check holds
  a line to the peers its packages declare and to nothing else;
- any other import that not every deployment shares, such as a sign-in library;
- a relative import that leaves its package;
- a run that finds no files.

## Headless by default

A front end of your own needs only `@loopbacktools/client`, and the contract's types, which the client
is built on. The inbox and the app are optional layers on the client. Between the two, a host that
wants our inbox's state without our markup uses `InboxProvider` and the hooks, and leaves `Inbox` out.

## The release line

`pnpm pack:release` (`scripts/pack-release.ts`) packs both packages with `packRelease` from
`@loopbacktools/server/release`. The manifest, `release.json`, travels in the app's tarball. The line
is `@loopbacktools/inbox` and `@loopbacktools/app`, at one version and one commit.

A deployment holds its install to the pin the script prints with `checkReleases`, from the same
module, together with the server line: one call checks both lines. A peer one line takes from the other
(the UI's `@loopbacktools/client`) is held to the range the UI declares, and the server line verifies
its files. The pin names one commit, so a later commit means packing again.
