# loopback-ui

The Loopback inbox and app, as React packages:

- `@loopbacktools/inbox`: the inbox as components. Read and answer what agents ask, live, inside your own app.
- `@loopbacktools/app`: the inbox, routed, with its header and pages, for a deployment to compose with its own sign-in and workspaces.

Both are built only on `@loopbacktools/client`, and on no part of the server. A rule in
`scripts/architecture.test.ts` keeps it so. A front end of your own needs only the client; these
packages are optional layers on it.

## The server line

The client and the contract come from [loopback-server](https://github.com/LoopBackTools/loopback-server),
by version, from npm: `@loopbacktools/contract`, `server` and `client`, at one version, exactly.
`scripts/release.test.ts` holds the install to the release it pins, file by file, with
`checkReleases`: the version, the commit it was packed from and the sha256 of its manifest, as
`pnpm pack:release` printed them, or the release's notes say.

The inbox and the app take the client as a peer by a caret range on the server line's minor
(`^0.11.0` for 0.11.0), so any client of that line serves them, and a server patch on it needs no
release of theirs. Their dev dependencies stay exact, at the version they are tested with.

To take a new server release, set the version everywhere it is named (the packages' dependencies and
the catalog's `@loopbacktools/client`), on a new minor line the inbox's and the app's client peer, its
pin in `scripts/release.test.ts`, and, while it is inside pnpm's two-week release age, its exclusion in
`pnpm-workspace.yaml`. Then install and run the tests.

## Releasing

Commit everything first, then pack from a clean tree: `pnpm pack:release` packs the inbox and the app
and prints the pin. The pin names that commit and is valid only for it: any later commit means
packing again. A version tag publishes both, from GitHub Actions (`.github/workflows/release.yml`),
and prints the same pin. A deployment holds its install to it with `checkReleases` from
`@loopbacktools/server/release`, together with the server line.

## Playground

`packages/playground` is a private Vite app on an in-memory client, for working on the UI without a
server: `pnpm --filter @loopbacktools/playground dev`.

## Gate

```sh
pnpm install
pnpm audit && pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build
```

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as [SECURITY.md](SECURITY.md) describes. Everyone
taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Licence

[MIT](LICENSE)
