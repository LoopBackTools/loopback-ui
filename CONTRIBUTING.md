# Contributing

Bug reports, fixes and improvements are welcome. Everyone taking part follows the
[code of conduct](CODE_OF_CONDUCT.md).

## Before you start

- **Bugs:** [open an issue](https://github.com/LoopBackTools/loopback-ui/issues/new/choose) with what you did,
  what you expected, what happened instead, and the browser, and the package's version.
- **Larger changes:** open an issue first, so we can agree on the approach.
- **Security problems:** never in a public issue. See [SECURITY.md](SECURITY.md).

## Where a change belongs

The inbox's components and app are made here. The API, the server and the client are in
[loopback-server](https://github.com/LoopBackTools/loopback-server), and self-hosting is in
[loopback](https://github.com/LoopBackTools/loopback).

## Setting up

You need Node 22.23+, 24.22+ or 26.12+, and pnpm 11.

```sh
pnpm install
pnpm --filter @loopbacktools/playground dev
```

The second command starts the playground, which shows the inbox on made-up data, without a server.
[`docs/architecture.md`](docs/architecture.md) explains how the packages fit together.

## The checks

A pull request has to pass these:

```sh
pnpm audit
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm build
```

`pnpm format` fixes the formatting.

## Pull requests

- Keep a pull request to one change, with its tests and any docs it affects.
- A change in behaviour comes with a test that fails without it.
- Write the commit summary as what the change does ("Refuse an empty project"), and say why in the
  body.

By contributing, you agree that your contributions are licensed under the [MIT licence](LICENSE).
