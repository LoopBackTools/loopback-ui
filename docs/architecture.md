# Architecture

Two React packages, built on the client and the contract and on no part of the server.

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

The inbox imports `@loopbacktools/client` and `@loopbacktools/contract`. The app imports those and
`@loopbacktools/inbox`. Neither imports `@loopbacktools/server`, so a deployment's server can change
without them. `scripts/architecture.test.ts` reads every `.ts` and `.tsx` file under `packages/*/src`
and fails on a bare `@loopbacktools/*` import outside that set, on a relative import that leaves its
package, and on a run that finds no files.

## Headless by default

The inbox's state, hooks and actions need no markup of ours; the components are one way to draw them.
A host that wants its own screens uses `InboxProvider` and the hooks, and leaves `Inbox` out.

## The release line

`pnpm pack:release` (`scripts/pack-release.ts`) packs both packages with `packRelease` from
`@loopbacktools/server/release`. The manifest, `release.json`, travels in the app's tarball. The line
is `@loopbacktools/inbox` and `@loopbacktools/app`, at one version and one commit.

A deployment holds its install to the pin the script prints with `checkReleases`, from the same
module, together with the server line: one call checks both lines. A peer one line takes from the other
(the UI's `@loopbacktools/client`) is held to the range the UI declares, and the server line verifies
its files. The pin names one commit, so a later commit means packing again.
