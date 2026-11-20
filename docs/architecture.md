# Architecture

Two React packages, built on the client and on no part of the server.

## The packages

- **`@loopbacktools/inbox`** is the inbox as components. It exports `InboxProvider`, `Inbox`, the hooks
  `useClient`, `useInbox`, `useSidebar`, `useAttention`, `useNotifications` and `useMe`, `whoIs`, and the
  types `InboxNavigation` and `Sidebar`. A host renders `Inbox` inside `InboxProvider` and a
  `RegistryProvider`, and draws its own header and footer in the list through `Inbox`'s props.
- **`@loopbacktools/app`** is the inbox, routed, with its header and pages. It exports
  `createLoopbackApp(options)`, which gives a component to render; `Page` and `Section` for a
  deployment's own pages; `connectPath` and `workspacePath`; and the types of its ports.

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
`packages/app/src`, the two released packages, `.d.ts` files aside. `packages/playground` is private
and released by nothing, so it is not read. It finds a file's imports in two ways:

- **A JavaScript lexer** (`es-module-lexer`) reads the file with its TypeScript erased, type-only
  imports and exports kept as plain ones.
  - In a `.ts` file it reads every `import` and `export … from` statement, and every runtime
    `import()` whose specifier is a string, or a template literal, read as a pattern with a `*` for
    each substitution. One whose specifier is computed (`import(name)`) isn't read.
  - In a `.tsx` file it reads only the `import` and `export … from` statements that start a line, as
    oxfmt writes them, since it can't read JSX.
- **A pattern** reads the raw source for `import(` followed by a quoted string, wherever it is. That
  finds an `import("…")` in a type, which erasing the types removes, and one in JSX.
  - It also matches one in a comment or a string, which then counts as an import.
  - It misses one with a comment before its specifier (`import(/* … */ "…")`) or a template literal.
    In a `.ts` file the lexer still reads such a runtime `import()`; in a type or in JSX, nothing
    does.

It fails on:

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
