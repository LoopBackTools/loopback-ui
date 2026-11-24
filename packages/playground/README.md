# Playground

The app and the inbox in a browser, on in-memory clients, signed in: four workspaces to switch
between. Bison Labs, a team's, holds the asks from the design to answer; Sam's workspace is one
person's; Boards holds one ask for each approved board, and Search the asks the search boards find,
for the board harness to screenshot; opened with `?sidebar=<board id>`, as the harness opens the
boards whose subject is the sidebar, Boards lists only the asks that board's sidebar draws. For
working on the UI without a server. Not published.

```sh
pnpm --filter @loopbacktools/playground dev
```

Replies move the asks along as a server would: an answer closes its ask, and an ask asked back waits
on the agent, which answers a few seconds later. Reload to start again.

To see the tab's count and a notification, turn notifications on with the bell, run
`loopbackPlayground.raise(10)` in the browser's console, and switch to another tab or app: an agent
asks something new ten seconds later. It's dark, as Loopback is; `?mode=light` shows the light
theme.

To see a walled workspace, as hosted walls one past its plan's limit, open the playground with
`?walled` (an owner's, with Subscribe) or `?walled=member` (the line alone), or run
`loopbackPlayground.wall("owner")` or `loopbackPlayground.wall("member")` in the console. Every ask's
moves give way to the wall's line; Subscribe, or `loopbackPlayground.lift()`, lifts it, and the dock
comes back with what was written in it.
