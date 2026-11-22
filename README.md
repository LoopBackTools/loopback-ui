# loopback-ui

The Loopback inbox and app, as React packages:

- `@loopbacktools/inbox`: the inbox as components. Read and answer what agents ask, live, inside your own app.
- `@loopbacktools/app`: the inbox, routed, with its header and pages, for a deployment to compose with its own sign-in and workspaces.

Both are built only on `@loopbacktools/client`, and on no part of the server. A rule in
`scripts/architecture.test.ts` keeps it so. A front end of your own needs only the client; these
packages are optional layers on it.

## The server build

The client and the contract come from [loopback-server](https://github.com/LoopBackTools/loopback-server).
Until the packages are published, this repository installs the build in `vendor/`: the tarballs
`pnpm pack:unreleased` writes there, at the commit and pin recorded in `vendor/SOURCE`. The server
line packs that way while its contract's revision is open: each package at a prerelease naming the
revision and the commit (`0.8.0-dev.0.r4.gce6683f`), and private, so it is never published. The
`overrides` in `pnpm-workspace.yaml` point each `@loopbacktools/{contract,server,client}` at its
tarball, named for that version.

To take a new server build:

```sh
pnpm vendor:server <path to a clean loopback-server checkout>
```

The checkout is packed at its HEAD, so a checkout with uncommitted changes is refused. Give it a
checkout of your own, never one another session works in. The script reads the pin the pack prints
with the server line's own `readPin`, refusing one that isn't as the server writes it, replaces the
tarballs in `vendor/`, writes `vendor/SOURCE` (the repository, the commit packed and the pin),
points the overrides at the new tarballs, sets the catalog's `@loopbacktools/client`, the range the
packages take the client at as a peer (the vendored version exactly while it is unreleased, a range
from it once released), and runs `pnpm install`.

## Releasing

Commit everything first, then pack from a clean tree. While the server line in `vendor/` is
unreleased, this line is too: `pnpm pack:unreleased` packs it for vendoring into hosted, never for
publishing, each package at a prerelease naming the server line's open revision and this line's
commit (`0.8.0-dev.0.r4.g<short sha>`), the app's peer on the inbox stamped the same way, and private,
so it can't be published; `pnpm pack:release` refuses. Once a released server line is vendored,
`pnpm pack:release` packs a release, and `pnpm pack:unreleased` refuses. The pin either prints names
that commit and is valid only for it: any later commit means packing again. A deployment holds its
install to the pin with `checkReleases` from `@loopbacktools/server/release`, together with the
server line.

## Playground

`packages/playground` is a private Vite app on an in-memory client, for working on the UI without a
server: `pnpm --filter @loopbacktools/playground dev`.

## Gate

```sh
pnpm install
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build
```
