# loopback-ui

The Loopback inbox and app, as React packages:

- `@loopbacktools/inbox`: the inbox as components. Read and answer what agents ask, live, inside your own app.
- `@loopbacktools/app`: the inbox, routed, with its header and pages, for a deployment to compose with its own sign-in and workspaces.

Both are built only on `@loopbacktools/client` and `@loopbacktools/contract`, and on no part of the
server. A rule in `scripts/architecture.test.ts` keeps it so.

## The server build

The client and the contract come from [loopback-server](https://github.com/LoopBackTools/loopback-server).
Until the packages are published, this repository installs the build in `vendor/`: the tarballs
`pnpm pack:release` writes there, at the commit and pin recorded in `vendor/SOURCE`. The `overrides`
in `pnpm-workspace.yaml` point each `@loopbacktools/{contract,server,client}` at its tarball.

To take a new server build, run `pnpm pack:release` in loopback-server, copy `release/*.tgz` over
`vendor/`, update `vendor/SOURCE` and the tarball names in `pnpm-workspace.yaml`, and run
`pnpm install`.

## Gate

```sh
pnpm install
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build
```
