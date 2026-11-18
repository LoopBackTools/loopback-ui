# Changelog

## Unreleased (0.8.0-dev.0)

- `@loopbacktools/inbox` and `@loopbacktools/app` moved here from `LoopBackTools/loopback`, with their history.
- `@loopbacktools/sdk` is now `@loopbacktools/client`. Both packages import it under the new name.
- Peer ranges: `effect` and `@effect/atom-react` `^4.1.4`, `@loopbacktools/client` `^0.8.0-dev.0`. Every other peer is as before.
- Built and tested against the server build vendored in `vendor/` (loopback-server 0.8.0-dev.0).
- The inbox sits on a canvas: floating list and ask cards, a resizable list that folds to a rail, the reply docked over the ask, and reviews' diffs drawn file by file.
- On a phone the reply is the same dock, with every move the desktop has.
- `Inbox` gains an optional `footer` prop, shown at the foot of the list. The inbox exports `useSidebar()` and the `Sidebar` type, so a header or footer in the list can draw itself compact on the rail.
- The tab's title counts waiting asks. Notifications reach you in another app too, close once their ask is answered, and no longer crash the inbox on Chrome for Android. The bell says when the browser has blocked them. `useNotifications()` also returns `blocked`.
- A deployment that themes the inbox without `@loopbacktools/app/styles.css` gets Kumo fallbacks for the new `--loopback-*` canvas, card, dock and diff colours, as `packages/inbox/README.md` documents.
- The release line: `pnpm pack:release` packs both packages, with `release.json` in the app's tarball, for `checkReleases` from `@loopbacktools/server/release`.
- `packages/playground`: a private Vite app on an in-memory client, for working on the UI without a server.
- The workspace switcher is a row under the wordmark, and a tile on the rail. Its menu shows how many people are in each workspace and what waits in the others, when the deployment says (`WorkspaceSummary.people` and `waiting`, both optional).
- New workspaces are made in a dialog the app draws: a name, and any choices the deployment asks for.
- A deployment's page can sit inside the app, a card beside the list as an ask is (`ExtensionPage.inApp`). Connecting an agent does. `Page` and `Section` take the canvas look, and the inbox exports `Sheet` and `Lane` for drawing beside the list.
- Parts for a deployment's own pages: `CardPage`, `Action`, `ActionLink`, `Actions`, `Field`, `Select`, `Switch`, `Line`, `Rows`, `Row`, `Notice`, `Avatar`, `WorkspaceTile`, `IconTile` and `Mark`, from the app; `buttonTone` and `ButtonTone` from the inbox. `Section` takes an optional `action`.
- "Not one of your workspaces" and "You're not in a workspace" are drawn as the card page, and a banner that draws nothing leaves no gap above the card.
- `Options`, from the app: option cards with the boards' ring radio, and a legend that can be hidden. The new-workspace dialog uses it.
- A workspace choice's option `description` may be any React node, so it can link. The dialog's radios are drawn as rings, as on the boards.
- A part's button goes under its heading and line where they can't share the width, as on a phone.
- A page marked in-app, opened by someone in no workspace, is drawn on its own rather than replaced by the offer of a new workspace.
- `Extensions.useCover(workspace)`: something of the deployment's drawn beside the list in place of the ask that would open by itself, while no ask or page is open. Hosted draws its wall there. An ask the person opens, or a page, comes first.
- The inbox exports `asker(ask, me)` ("Claude Code", "Priya's agent", "Your agent") and `headline(ask)`, so a deployment can draw asks in its own parts in the inbox's words.
- Built on revision 4 of the contract, vendored from loopback-server by `pnpm vendor:server <checkout>`. A question ask with one question and a review are answered as revision 4 asks: every reply names the version it answers, and an answer names its question by its header or number. The thread shows the agent's message, and its reason when it closed an ask. `headline` names a question ask by its questions' headers, listed, or by its first question. The inbox exports `askKey`, the one key an ask goes by in lists, selections, drafts and notifications, and `KnownAsk`.
- The list is grouped by whose move it is: Your turn, Updates, Waiting on the agent, Snoozed and Recent, each left out while empty. A row says "Blocking" in orange where the waiting agent said what blocks it, and "Agent waiting" otherwise; an unread update has a dot; a snoozed ask says when it wakes ("until Thu 09:00"); a closed ask says how it ended (Answered, Approved, Done, Read, Dismissed or Closed). The card's header says "Blocking: <reason>" in the same way. Ages read "now", "5 min" and "3 hr". The inbox exports `needsYou`, what Your turn lists, the tab counts and notifications are raised for: neither an update nor a snoozed ask opens by itself or counts. `headline` names a one-question ask by its question, and lists headers only for several questions. Code, commands and diffs are set in the sans font, and the card stays 960 wide beside the rail.
- A question ask with several questions is one card: the questions are numbered, one open at a time, and each folds to its answer, with Change to open it again. Every question has its own box for words under its choices ("Answer in your own words, or add a comment"), never a choice row; choices that take several are ticked, and the agent's recommended choice is tagged Recommended, in grey. The dock's box takes a comment on the answers, or a question back, and Send sends every answer together once each question has a choice or words, counting them ("2 of 3 answered"). Picking a choice in a one-question ask sends it, with its words and the comment. Keys 1 to 6 pick in the open question. When the agent changes the ask, a line says when and what it said, new choices are tagged New, and what the person picked or wrote is kept, less any pick of a choice the agent took away. An answer that meets a changed ask says so ("It changed before your answer landed") rather than that it was not accepted. Drafts are kept as `loopback.draft.<ask>.<part>`; those an earlier version kept as `loopback.note.<ask>` are not read. On a phone, the card's header puts whose move it is under who asked, and the dock sits 20px in from the edges.

### Breaking

- `workspaces.create` is `{ make(request), choices? }`: `make` gets `{ name, choices }` from the app's dialog, in place of a function that asked for the name itself.
- `ExtensionPage.inApp`: a page marked with it is drawn beside the list rather than alone. Unmarked pages are as before.
- The `Banner` extension is drawn above whatever is open beside the list, as wide as it, and on a phone at the top of the list, rather than across the top of the page.
- The app's catch-all no longer opens the inbox. A path it doesn't know, and no deployment page claims, shows "Nothing here" with a link to the inbox, and needs no one signed in. `/` still opens the preferred workspace.
- `followSystemTheme` is gone. A deployment starts its page dark (`data-mode="dark"` on `<html>`, with `<meta name="color-scheme" content="dark">`), and the system's preference is no longer followed.
- The inbox reads revision 4 of the contract, and needs `@loopbacktools/client` from that line. Briefings are gone: revision 4 upgrades them to reviews. An action and an update show as an ask the inbox can't draw yet.
