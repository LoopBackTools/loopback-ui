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

Bison Labs has a review of one diagram of each kind the editor has (board 1's architecture, a
sequence, a rollout, a chart, a pie, and a branch graph its source edits), a review of words and
diagrams with Edit on each, board 1's round 2 with a comment on a box the person added, and board 1
approved with edits. Each diagram's room is held in memory: it orders the person's edits as a room
does, and Sam Okafor is in board 1's and the rollout's, with an edit of his own and his pointer. In
Boards, the diagram boards' rooms play the edits each board draws as it opens.

To see the tab's count and a notification, turn notifications on with the bell, run
`loopbackPlayground.raise(10)` in the browser's console, and switch to another tab or app: an agent
asks something new ten seconds later. It's dark, as Loopback is; `?mode=light` shows the light
theme.

To see more than one account signed in, open the playground with `?accounts`: Sam's own account,
with Rivera Studio, is signed in beside Sam Rivera's. The person's menu lists both, the workspace
menu lists Rivera Studio under Sam, and `/w/rivera?accounts` says whose it is, with Switch to Sam.

To see a walled workspace, as hosted walls one past its plan's limit, open the playground with
`?walled` (an owner's, with Subscribe) or `?walled=member` (the line alone), or run
`loopbackPlayground.wall("owner")` or `loopbackPlayground.wall("member")` in the console. Every ask's
moves give way to the wall's line; Subscribe, or `loopbackPlayground.lift()`, lifts it, and the dock
comes back with what was written in it.

Its test puts the keyboard's focus on every control here, in a real Chrome, and measures that it can be
seen. A new ask on the list is measured with the others; one with a diagram goes into `DRAWINGS` in
`test/focus.test.ts`, and what a page has in a wide or a narrow window alone into `ALONE`, with its
reason. Whether a menu or a dialog has everything in it is for that menu's own tests: here it is only
measured, and red if it opens nothing:

```sh
pnpm --filter @loopbacktools/playground test
```
