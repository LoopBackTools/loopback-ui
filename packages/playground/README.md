# Playground

The app and the inbox in a browser, on an in-memory client: one workspace, signed in, with the asks
from the design to answer. For working on the UI without a server. Not published.

```sh
pnpm --filter @loopbacktools/playground dev
```

Replies move the asks along as a server would: an answer closes its ask, and an ask asked back waits
on the agent, which answers a few seconds later. Reload to start again.

To see the tab's count and a notification, turn notifications on with the bell, run
`loopbackPlayground.raise(10)` in the browser's console, and switch to another tab or app: an agent
asks something new ten seconds later. `?mode=dark` or `?mode=light`
pins the theme; otherwise it follows the system's.
