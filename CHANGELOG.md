# Changelog

## Unreleased (0.8.0-dev.0)

- `@loopbacktools/inbox` and `@loopbacktools/app` moved here from `LoopBackTools/loopback`, with their history.
- `@loopbacktools/sdk` is now `@loopbacktools/client`. Both packages import it under the new name.
- Peer ranges: `effect` and `@effect/atom-react` `^4.1.4`, `@loopbacktools/client` `^0.8.0-dev.0`. Every other peer is as before.
- Built and tested against the server build vendored in `vendor/` (loopback-server 0.8.0-dev.0).
- The inbox sits on a canvas: floating list and ask cards, a resizable list that folds to a rail, the reply docked over the ask, and reviews' diffs drawn file by file.
- On a phone the reply is the same dock, with every move the desktop has.
- `Inbox` gains an optional `footer` prop, shown at the foot of the list. The inbox exports `useSidebar()` and the `Sidebar` type, so a header or footer in the list can draw itself compact on the rail.
- The tab's icon carries the count of waiting asks. Notifications reach you in another app too, close once their ask is answered, and no longer crash the inbox on Chrome for Android. The bell says when the browser has blocked them. `useNotifications()` also returns `blocked`.
- A deployment that themes the inbox without `@loopbacktools/app/styles.css` gets Kumo fallbacks for the new `--loopback-*` canvas, card, dock and diff colours, as `packages/inbox/README.md` documents.
- The release line: `pnpm pack:release` packs both packages, with `release.json` in the app's tarball, for `checkReleases` from `@loopbacktools/server/release`.
- `packages/playground`: a private Vite app on an in-memory client, for working on the UI without a server.
