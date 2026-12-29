# Changelog

## [Unreleased]

## [0.14.5] - 2026-12-29

Built on the server line's 0.14.5.

- **The mark opens the list out from its rail.** It turns into the sidebar's icon under the pointer and the keyboard,
  and the button that stood under it is gone. It's no link to the inbox there any more. `FoldButton` takes your own
  `mark` for that; without one it draws its icon, as before.
- Folding the list or opening it out by keyboard keeps the focus on the button that does it.

## [0.14.4] - 2026-12-28

Built on the server line's 0.14.4.

- The inbox and the app now peer `@loopbacktools/client` at `^0.14.4`.
- **Allow, Approve and Done answer with one press, however long the request is.** A press used to go to the part
  that hadn't been on screen yet, and only one after all of it had been sent the answer. An answer pressed just as
  something new comes in still isn't sent: the dock says so, and the next press sends it.
- "Next part", "Back to Approve" and "Show it as text" are gone from the dock with that. A diagram's text is under
  "Source", in every window.
- The page's `reportError` no longer hears `TextNotShown`, `TableNotShown`, `PictureNotShown` or `DiagramNotShown`.
  A diagram that can't be drawn is still told as `DiagramNotDrawn`.
- The menu that shares an ask with people, groups or the workspace can be drawn for something else as well, with a
  choice of what they may do. An app gives it who has access and what to call, and it says why a change wasn't made.
- **A request you answer on another device leaves the page by itself.** The next one that needs you opens, or
  "All done". It used to stay open, closed. The same goes for one answered in the terminal or by somebody else. If
  you've written something in it and not sent it, it stays, and shows what you wrote so that you can copy it. No
  answer goes for the first 2 seconds after the page has gone on, so a press meant for the last request never
  answers the next.
- Whoever you share an ask with can look at it, and only you answer it: Share says "Can view", and offers no choice of
  what they can do. "Can answer" and "Can comment" are gone.
- What waits for your answer is under "Needs you" in the list. It said "Your turn".
- In a gantt chart you have scrolled, a task's tools open under its bar where the dates at the top would cover them.

## [0.14.3] - 2026-12-27

Built on the server line's 0.14.3.

0.14.2 was never published: what it held is here.

- The inbox and the app now peer `@loopbacktools/client` at `^0.14.3`: an inbox that has stopped and a
  diagram's edits need what that client says of them.
- **A yes that would still wait says so at once where part of the ask is out of sight.** It looked ready for the
  first second, though a press never sent it.
- A box or a group you drag in a diagram stays under your pointer when somebody else's edit arrives meanwhile,
  and goes where you let go. It jumped back, and a drag that ended without another move was lost. The same goes
  for a box you resize. If their edit removed what you hold, the page says so. Where the diagram can't be edited
  any more while a finger drags a box, the box goes back to where the source has it.
- A box in a diagram can be resized with a finger. It stopped after the first step, and the size wasn't kept.
  Pressing one of its handles without moving it no longer counts as an edit.
- A group somebody else drags moves on your page while they drag it, with everything in it. It jumped to its new
  place once they let go. The ring round what they selected goes along.
- A copy of a box goes beside it or below it, where there is room. It lay over its original. It comes into view
  and has the keyboard, so the next key moves the copy.
- Changing a gantt chart just as somebody else takes the task off it says that the task is no longer in the
  chart. In a chart whose tasks have no ids, a drag, a name open to edit and the keyboard's focus stay with their
  own task or section, where they could go to the next one.
- After a task of a gantt chart is deleted by a key, the focus goes to the next one. It was lost. A row that a key
  moves out of the window comes back into view.
- By ear a task of a gantt chart has its last day, as a calendar does: "1 to 2 December, 2 days". It had the day
  after it.
- A screen reader hears every edit of a diagram. The same one twice in a row was said once.
- A box of a flowchart written with `@{ … }` keeps everything it is given when its words or its outline change on
  the drawing. A key in quotes could be dropped, and a new label could go into another value that said `label:`.
  A label with an apostrophe and no quotes can be changed there too.
- A diagram's keys, such as S for its source, work on after the button or the line that had the focus has gone.
  They did nothing until the person pressed somewhere.
- What has the keyboard's focus never stays under the line that says what a yes waits for, where that stands by
  itself at the window's foot, as zoomed to 200%.
- After a press on a yes that isn't sent and leaves the page where it is, the yes stays under your finger, also in
  a low window, on a small phone and zoomed in. The buttons could move up or down as the dock said why, so that a
  second press met another one.
- An answer that Loopback refuses because the thread already has one of yours, as from your phone, is told as what
  it is: that it had already arrived, or which answer counts. It said "Your reply was not accepted".
- As a notice goes with the button that was pressed in it, the keyboard's focus goes to what comes after it, and a
  screen reader says what that is. The focus fell to the page, so the next Tab began at the top. `Notice` does it
  by itself, and a host's own notice can with `useFocusPast`, from `@loopbacktools/inbox`.
- Archive and Unarchive keep the keyboard's focus while they go.
- A picture written into an agent's words is drawn where it is a PNG, JPEG, GIF, WebP, HEIC or AVIF, as an upload
  may be. Any other, SVG among them, shows its description.
- What somebody else's edit of a diagram did is read out in one line, without characters that draw nothing. It
  was read out as their page had sent it.
- Copy leaves out the characters of a command, a message or code that draw nothing, and a line under it says so.
  They were shown by their code point, and Copy still took them along.
- The zero-width non-joiner is no hidden character where a word is spelled with it, as Persian, Urdu and Hindi do,
  also where a plan writes it as `&zwnj;`. It was shown there as "U+200C", in the middle of the word. Everywhere
  else it still is.
- The line that says why an edit of a Gantt chart wasn't made stands over the chart alone. In a narrow window it
  lay on Undo and Redo as well.
- The README says that diagrams are drawn for the dark theme only, and that a page which shows them sets
  `data-mode="dark"`. It said that they follow the light theme too, where many of their words can't be read.
- An answer you send stays on its way when you go to another thread and come back: its button is busy, and no
  second one goes. If it failed meanwhile, the thread says so once you're back. The button was free again, and
  nothing said that the answer hadn't gone.
- An answer that Loopback doesn't take or refuse within 30 seconds is given up, and the thread says that it may
  not have arrived. The button stayed busy until the page was reloaded.
- A thread opens at its latest message and stays there until everything in it has loaded, however long a picture
  or a diagram takes, or until you move. It was held for a second and a half: too short for a slow picture, and
  long enough to take what the keyboard or a screen reader had gone to out of view.
- On a card page in a narrow window, or a zoomed one, a long address or a workspace's name breaks inside the
  card, and two buttons that don't fit side by side stand one under the other. They ran over each other, and
  the words past the card's edge. A long name to pick from breaks inside its box, and a menu in a row is never
  wider than the row.
- **"Approve" stays where it is as the words beside it get longer.** It moved up by half of every line they
  gained, and to the side as the page's scroll bar came, so a press could meet another button. The buttons now
  stand at the lower edge of those words, and the scroll bar's room is kept free.
- In a narrow window, or a zoomed one, the buttons at an ask's foot, the names in the list and the headings hold
  their words where a system's letters are wide, as on many Linux machines. Some stood past the edge.
- A diagram's tools and the folded list stand whole in a low window. Where a scroll bar takes room, as on Windows,
  it cut them off at the right. They scroll without a visible bar now.
- The list has one scroll bar in a low, narrow window. It had two, one for the list and one for the page around it.
- "Reload" and the other buttons under a notice's words are lower at a desk zoomed to 200% or more, where the
  window is narrow, so that they stand in view at 400% with wide letters too. By touch they are as high as before.
- **Undo right after a change on a diagram's drawing shows it undone.** A box that was moved, resized or deleted
  could stay as it was changed, though the source had it back.
- **Edit on a plan's diagram opens that diagram** also where the plan has another one in a quote, or set far in.
  Such a one took the number of the next, so its Edit changed the next one, and it was drawn with the next
  one's edits. It has Source alone now, as an answer can't name it.
- **A button keeps the keyboard's focus while what it started is under way.** Send, Approve and every other
  move of an ask's dock, the buttons of the app's pages and its `Switch` were disabled for that moment, which
  took the focus from them, and a screen reader's place on the page: where the answer didn't go through, the
  next key pressed nothing. They are said to be busy now, and a press meanwhile is passed over. `Switch`
  takes `busy` for it, and `busyButton` does the same for a host's own buttons.
- A thread that didn't load can be asked for again with Try again, where the page showed only why until it was
  reloaded. It says so if it fails once more, and keeps what you were typing. The page also asks by itself, once
  as you come back to it and once as its connection is back.
- On a phone, "Reload" and "Try again" stand under the words of the notice they belong to, as wide as it is and
  44 high. They were 20 high, and zoomed to 200% they left the words a narrow column. They have the look of
  the dock's other moves now, and not the notice's red or blue.
- **Where Loopback couldn't be reached, every page says so in those words,** and no longer shows the browser's
  own message, such as "Failed to fetch". What Loopback did answer is still said in its own words. For a host's
  pages the inbox gives `reasonOf` and `refusalOf`, which make both sentences.
- An answer that met no reply, or a fault, says "Your answer may not have arrived", where it said that the
  agent has nothing: it may have been taken and only its reply lost. Sent again it is still one answer. If the
  first had arrived, the page says so, where it said that the second was not accepted. What was written goes
  only if the thread holds just that: else the page names the answer that counts, also one given on another
  device, and the one that didn't go through, and shows the thread as answered at once. Of a fault it says
  that something went wrong in Loopback, with its incident.
- On a phone zoomed to 200% the list, a workspace's settings and the account page stand whole inside the
  window. The bell, "Team agents" and a notice's words and buttons ran out on the right, and so did a
  member's role with its Remove. They take another line there. An address too long for its row breaks inside
  it, where the row's box cut it off.
- In the inbox, a comment on a sequence diagram's row or a Gantt chart's task stays on it when somebody
  moves it. It fell to the whole diagram before.
- "Connect an agent" shows no steps where it couldn't read how agents sign in: it says why, with Try again.
  It showed the steps for a token before, which don't work where agents sign in with OAuth.
- On a phone zoomed to 200% or 400% each move of an ask's dock can be read and pressed whole. "Request
  changes" stuck out on the right, and at 400% so did most of the others. Their words wrap there, and the
  two halves of Send with its choice stand one over the other.
- The bar over an open ask keeps its buttons on the screen on a phone zoomed to 200%, where Share ran out on
  the right. The name of whom an ask is shared with is cut short where there's no room for it.
- **An inbox that has stopped says so.** Once a refusal that no wait would change ends what it hears, as when
  somebody is taken out of the workspace, the page kept its last state as if news could still come. It now says
  "This page has stopped updating", with why, in the list, on its rail and in a phone's bar. Try again follows the
  inbox afresh, and what it held stays on screen meanwhile. Where the sign-in is what was refused, it offers the
  reload that leads to signing in. Coming back to the page tries again without a press, at most once in ten
  seconds, whatever the refusal was, and the notice stays until the inbox is live again.
- A name or a message's words opened for editing in the first second after a Gantt chart or a sequence
  diagram was drawn no longer puts its source in the drawing's place. The field lies on the words it edits,
  and the page took that for a drawing that can't be read.
- The line over a Gantt chart that says why a change wasn't made goes again after six seconds, as it does over
  the other diagrams. It stayed until the next change. In a narrow window, or one zoomed far in, it lay on the
  names of the tasks at the foot of the chart, and the dock took them for covered words that hold the yes
  back. In the first second after the chart was drawn it could put the source in the chart's place, and so
  could the same line over a sequence diagram.
- A diagram with a very long label is drawn as soon as any other, the box as tall as its words need. A
  size or a place in the source that no one could have given a box is passed over: the box is as big as
  its words need, and stands where one without a place does.
- In a gantt chart whose tasks have no ids, a key pressed just after another, a second move of a row and
  deleting two tasks in a row change the task they were meant for. They could move or delete the one next to
  it. Where the chart can't tell which task was meant, it changes nothing and says to try again.
- A thread that Loopback keeps and can't show right now, as after it went back to an earlier release, is no
  longer said to be gone. The page says why it didn't load. Where the thread was open already, it stays on
  screen as it was, with what you were writing in it. The same holds for any thread that can't be loaded
  again.
- "Switch to" with an address stays inside its card, and its page, on a phone: the words of a wide button
  take another line where they don't fit. On a page zoomed to 200% they have the button's whole width.
- Whoever moves through the app by keyboard sees where they are on every control. On what is filled in
  the contrast colour, as Approve, Allow and Send invite are, the ring was drawn in that same colour. It
  stands outside now, with a gap, on every switch too, and on the workspace's tile and the account at
  the foot of the list. The halves of the dock's split button have theirs inside, in the colour of their
  words, and so has Save in the editor of a diagram's box. Scrolled into view, a control has room for its
  ring as well. A drop-down has the ring of the
  other controls, and so have the choices in Share's menu, in the menu beside Approve, in search's
  projects and in a diagram's outlines. A greyed tool of a diagram fades its icon and not its ring.
- In a diagram, an arrow with the focus is white, also while it is only read, and its label has the ring
  a box has. A sequence's columns have a ring as well.
- In the inbox, a line of code or of a diff that is too long for its box wraps inside it, on every
  screen, in place of running on past the box's edge. A file's name over a diff or over code shows
  whole too, where it was cut short with "…".
- In the inbox, a yes is sent only once the whole request has been on screen: Allow on a permission
  prompt, Approve on a plan and on a review, and Done. Before, one press sent it, however much of a
  long request was still under the answers. Now that press moves the page to what hadn't been seen and
  says "Not sent yet. Here's what you hadn't seen.", and so does each one after it, until all of it has
  been on screen for half a second. That goes sideways too, for a table or a diagram wider than its
  box. A request that fits still takes one press. Deny, Request changes, Can't do this, Ask back and
  Dismiss go at once, as before.
- A yes that would wait shows it: a second after the request opens, its button isn't filled and has an eye
  for its icon, and the dock says what is left, such as "There's more to see in the diagram." A screen
  reader reads that with the button. The button still takes a press, which goes to what is left.
- A word of a diagram counts as seen only while its letters are large enough to read: at least 9.8 pixels,
  as the smallest are where a diagram opens. A press shows all of the diagram where it fits at that size.
  Where it doesn't, each press shows the next screen of it, from the top, or from the left where it is
  laid out sideways, and says how many are left: "Not sent yet. Here's what you hadn't seen. 2 more
  parts after this." With three or more to come the dock says "You can also show it as text." A person
  can still zoom out as far as before, and what they have read stays seen.
- If a person changes a diagram so that something lies on a word they haven't seen yet, the yes waits,
  and the dock says "Some words in the diagram are covered. Move them apart, or show it as text." A word
  they have just renamed counts as not seen. One they had seen stays seen, also where they put something
  on it. The text is the diagram's source, in the drawing's place, its long lines wrapped, and the keys
  scroll it. Once all of it has been on screen, the yes goes. "Show the drawing" goes back.
- A picture or a diagram that is still loading holds the yes back until it has come, and the dock says
  so. A file the person folded themselves isn't waited for. A plan with lines that only Raw shows opens
  Raw at them.
- Where part of a request can't be shown, the yes isn't sent, and the dock says what part it is. The
  page's `reportError` hears of it once, as `TableNotShown`, `PictureNotShown`, `DiagramNotShown` or
  `TextNotShown`, with nothing of what the request says.
- A permission prompt's long title is cut to three lines only where the whole command stands below it.
- In a low window, or with a long comment written, the answers rest at the end of the ask instead of
  staying over it, where they would leave it hardly any room. If a press there sends nothing, the reason
  shows by itself at the bottom of the screen, until the person scrolls or presses again.
- That line has a button of its own, "Next part", which shows what else hadn't been seen, a part with each
  press, and never sends anything. After the last one it says "That was all of it." and the button is "Back
  to Approve", or to Allow or Done. The yes is still given on that button alone.
- A diagram with nothing but empty groups shows its source instead of a blank canvas.
- In a diagram, a long name wraps and is shown whole, where it was cut short or ran on past its box. In a
  chart's table, a field grows with the number in it.
- A diagram that would lose a word of its source shows the source instead: a name Mermaid hides or cuts
  off where its box is too small, as in a treemap, or one the inbox can't draw, as in an event model.
- So does one in which something lies on a word, as another name or a filled box does where names are
  long, so that it can't be read.
- In a flowchart, a class diagram, a C4 diagram and the others with lines between boxes, a line's long
  label goes over more lines, and stands beside its line where a box, a group's name or another label is
  in its place, so none covers another.
- A journey's sections and a swimlane's lanes show their names, which were missing.
- In the diagrams Mermaid draws, the inbox's own colours give each word a contrast of at least 4.5 to 1. A
  colour the source sets itself is drawn as set.
- In a low window, a diagram's tools and names go along with the page where they would leave it hardly any
  room. Leaving a diagram's editor puts the focus back where it came from.
- On a phone at a large text size, a plan's Rendered and Raw switch goes under the file's name and no
  longer covers it.
- **An answer pressed for what stood there before isn't sent.** Two quick clicks on Approve, or ⌘↵ twice,
  approved the ask that opened next as well. Within 0.7 seconds of another ask or a new version coming into
  sight nothing is sent, and the dock says "Not sent yet. Something new came in. Press again to send." After
  a word in the thread that goes for a yes or a no, not for what somebody has written. A press counts from
  when it began, so one held down for longer is still for what stood there then. That goes for a question's
  choice that is sent at once, too. And Enter kept down on an answer is one press, however often it repeats, as
  is the number of a question's choice, which gave the same answer to each question after it.
- The buttons of a wide dock stay where they are as the line beside them comes or goes that says what an answer
  still waits for. Where there was no room for it beside them, they went over to the left a second after an
  ask had opened, and back once it had been read, so a press on Approve could land on the button beside it.
  In a low window, or one zoomed to 200% or more, the room for that line is kept.
- As the agent sends a new version, the focus stays where it was: on the same line, comment or button, or in
  the reply with the caret between the same letters. It fell to the top of the page before. From Approve, or
  any other button that answers, it goes to the dock around it, where Enter sends nothing and Tab leads to
  the first button. A screen reader calls the dock "Your answer" there. It is told, once, that there's a new
  version or that the agent replied, with the beginning of what the agent wrote.
- Once an answer has gone and the next ask opens, the focus is on that ask's heading, which a screen reader
  reads out. It fell to the top of the page before. With nothing left, it is on the heading that says so.
- A permission prompt says that your agent is asking in your terminal too. It said Claude Code, also where
  Codex had asked, and so did the name over why it asks, which is "Why, in the agent's words" now. Sharing
  a prompt or a plan says "Only you can answer this."

## [0.14.1] - 2026-12-25

Built on the server line's 0.14.0.

- An edit of a diagram that wasn't sent goes when you sign out.
- Words typed into an ask while the page was still loading are kept, after any you had written there
  before. They went as soon as the page knew who you are.
- An edit of a diagram that fails is said, "That edit failed. Try it again.", and can be made again. In a
  gantt chart, a chart's table and a sequence nothing was said, and on the canvas the person was told to
  fix the source, which had nothing wrong with it.
- The app's `Switch` takes `aria-describedby`, the id of what describes it, as `Action` does, so a screen
  reader reads that text out with the switch.
- `AccountPage` takes `refused`: what to draw with a refused change of name or address, from what it was
  refused with. It stands under the page's own message, and goes when that does.
- Cancel, on a change of address, takes away what the page said of a refused one. It stayed until the next
  change.

## [0.14.0] - 2026-12-25

Built on the server line's 0.14.0.

- The inbox and the app now peer `@loopbacktools/client` at `^0.14.0`, so any 0.14.x client serves
  them.
- Neither package has a change of its own.

## [0.13.0] - 2026-12-23

Built on the server line's 0.13.0.

- The inbox and the app now peer `@loopbacktools/client` at `^0.13.0`, so any 0.13.x client serves
  them.
- An open inbox stays live when its token runs out, where `token` is a function that gives a renewed
  one. The 0.13.0 client opens the next connection with it before the old one ends.
- Neither package has a change of its own.

## [0.12.1] - 2026-12-18

Built on the server line's 0.12.0.

- The app's loop mark, `Mark`, takes a `colour`, which it draws both its paths in, where it stands
  for a part of something drawn in that colour beside it. Without one it's Loopback's orange, as
  before.
- The inbox has no change of its own: it moves to 0.12.1 with the app, as the line releases both at
  one version.

## [0.12.0] - 2026-12-17

Built on the server line's 0.12.0.

- The inbox and the app now peer `@loopbacktools/client` at `^0.12.0`, so any 0.12.x client serves
  them.
- A diagram's directives and comments are left as written, as Mermaid takes both out before it reads
  the rest: a character spelled out in one, such as `#quot;` in an `%%{init: …}%%`, is no longer stood
  in for. Front matter ends only at a `---` indented as its opening one is.

## [0.11.1] - 2026-12-14

Built on the server line's 0.11.0.

- Control characters are marked as characters that draw nothing, as the Mac and iPhone apps mark
  them: a backspace or an escape in a command shows as `U+0008` or `U+001B`, a plan's line holding
  one is flagged, and a screen reader names it "hidden character U+0008". So are a form feed, a
  carriage return inside a line, and U+0085, which Chrome draws as nothing or as a blank gap. A tab,
  a new line, and a carriage return that ends a line are left as they are.
- A diagram draws a character its source spells out, such as `#quot;`, `#34;` or `#35;`, as the
  character it is. A flowchart, a class, a state, a requirement, a block, a mindmap, a kanban and a
  C4 diagram drew them as the words `&quot;`, `&#34;` and `&#35;`. Something spelled to be read as it
  stands, such as `#amp;#35;34;`, still reads `&#34;`.

## [0.11.0] - 2026-12-13

Built on the server line's 0.11.0.

- The inbox and the app now peer `@loopbacktools/client` at `^0.11.0`, so any 0.11.x client serves
  them. Nothing else in either changes.

## [0.10.0] - 2026-12-10

Built on the server line's 0.10.0.

- Nothing in the inbox or the app changes.

## [0.9.1] - 2026-12-09

Built on the server line's 0.9.1, on Effect 4.2.

- The inbox and the app are built and tested on Effect 4.2.0, and their `effect` and
  `@effect/atom-react` peers are `^4.2.0`. Nothing else changes.

## [0.9.0] - 2026-12-07

Built on the server line's 0.9.0.

- More than one account signed in in one browser, where a deployment keeps them (`Session.useAccounts`). The person's menu lists every account under Accounts, the one in use ticked: picking another switches to it and opens its inbox, each other has a Sign out of its own, which signs that one out alone and forgets its drafts alone, and the sign-out below them signs out of everything. The workspace menu lists each other account's workspaces under its name, and picking one switches to it, then opens it. A link to a workspace of another account says whose it is, beside the list of the one in use, with Switch to them; it is never opened as the account in use. With one account the menus are as they were, with Add another account in the person's menu where the deployment may add one.
- The sign-in page has an add mode (`addAccountPath`), for someone signed in: the deployment's `SignIn` is drawn with `beside`, the account that stays signed in, and the page goes on to `next` once the account added is the one in use.
- `forgetDrafts(reader)` lets go of one reader's drafts alone. Without a reader it lets go of everyone's, as before.
- `CardPage` takes `below`, drawn under the card: a way back from the page, as the sign-in page's add mode has. Without it the page is as it was.

## [0.8.7] - 2026-12-05

Built on the server line's 0.8.7. The inbox's diagrams take DOMPurify 3.5.1, through mermaid, for
its advisory GHSA-hrxw-jjj6-2g2j.

## [0.8.6] - 2026-12-03

Built on the server line's 0.8.6. Nothing else changes.

## [0.8.5] - 2026-12-03

Built on the server line's 0.8.5, on revision 6 of the contract. Nothing else changes.

## [0.8.4] - 2026-12-03

Built on the server line's 0.8.4, on revision 5 of the contract. There is no 0.8.3.

- The app's peer `react-router` is `^8.5.1`, the first release without its published advisories; the app is tested with 8.5.2.

## [0.8.2] - 2026-12-03

Built on the server line's 0.8.2. Nothing else changes.

## [0.8.1] - 2026-12-03

Built on the server line's 0.8.1.

- People's pictures are square everywhere, as a workspace's tile is, their initials too: 8px corners up to 48 across, 14 at 56, and on the ring of a place to drop one. An agent's own mark stays round, and a person in a live room keeps the ring of their colour.
- A thin line is drawn inside the edge of every person's picture and workspace's tile, over the picture, the initials or the letter, so a dark one has an edge on the dark page. The inbox exports it as `PictureEdge`, for a tile of a host's own.
- The workspaces' menu and the person's each have one left edge: the heading, the tiles and the icons start together, each icon centred in a slot as wide as the tile or picture, with the names and labels in one lane. The person's menu is headed by their picture beside their name.
- A diagram's card opens at the latest message, as every other ask does, so a note's words and the agent's answer aren't left below its foot.
- A diagram's box grows until its longest word fits, so no label breaks inside a word; one the person resized keeps its size.
- An open update's diagram is drawn as it was edited, and once the person replies, as their reply sent it.
- Moving the last box out of a flowchart's group takes the group away, unless something else is in it or names it. A swimlane's lane stays.
- A diagram's view goes back where it was once the editor that moved it closes, unless the person has moved it since.

## [0.8.0] - 2026-12-02

The first release of the UI line on revision 4 of the contract: `@loopbacktools/inbox`, the inbox's
components, and `@loopbacktools/app`, the app around them. Both are built on the server line's 0.8.0
from npm, at exactly that version. Versions 0.4.0 to 0.7.1 are deprecated: install 0.8.0.

- The Share menu's "They can" says what people know from docs tools: Can answer or Can comment, and Can view alone on a hook's ask, where it said Answer, See and ask back and Can see; the Share button's tooltip says "they can answer", "they can comment" or "they can view" to match. What each lets someone do is unchanged.
- The list's choice of whose asks it shows is My agents | Team agents (the other people's agents in the workspace), My agents first and chosen until the person picks the other; "Everyone's" is gone, and a browser that remembered it starts on My agents. It is the card header's two-way switch across the list's full width, each half the same, and each as wide as its words should a list ever be too narrow for halves. On the rail it stays, as two icons one over the other, a person and two people, each named and with its words in a tooltip. It shows only where other people's agents ask, as before. `Switch` takes `track="full"` or `track="stacked"` for those, in place of `even`; `SwitchChoice` takes `iconOnly`, and its `icon` is the whole drawing (a Phosphor icon, or the 24-square `svg` the card header's Side | Inline draws).
- Nothing that needs the person hides behind whose asks. Each half of My agents | Team agents counts the asks that need them on its side, as a section heading counts its asks, and names it ("Team agents 1"); on the rail the count follows each icon, in its name and tooltip too. The two add up to the tab's count, which, as notifications, still counts every ask. An ask that opens from a notification, a link or by itself puts the list on the side that holds it, and the person can still look at the other side with it open. The top ask that needs them on the side shown opens by itself, or with none there the top one on the other side, and All done waits for both. `SwitchChoice` takes `count`.
- The workspace's button beside the person's bar at the foot of the list, and on the rail, is its picture or letter tile itself, filling the 48 square with the person's picture's 8px corners, on no surface of its own; it brightens on hover and keeps the app's focus ring. `WorkspaceTile` takes `size="foot"` for it.
- The list's fold is the host's to place: the inbox exports `FoldButton`, and draws it nowhere itself. The app's header puts it after Search and notifications, and under the mark on the rail, where the workspace's tile was. `Sidebar` gains `foldable`, true on a wide screen, and `FoldButton` draws nothing where it is false, as on a phone.
- The person's own account button, at the foot of the list, on the rail and on the "You're not in a workspace" card, draws their picture or initials square, the workspace tile's 30px with 8px corners, lined up under the tile. `Avatar` takes `size="tile"` for that shape; its other sizes, and everyone else's avatars, stay round.
- A `WorkspaceTile` or `Avatar` with a picture draws nothing behind it: the letter's fill is the letter's own, shown while the picture loads and if it fails, so it no longer shows as a faint ring round the picture's rounded corners.
- A picture can be dropped on `PictureControl`: the first file dropped is uploaded as one chosen with its buttons is, and the face is ringed while a file is held over it. `useFileDrop(take, disabled?)`, exported, makes any element a place to drop a picture on, as hosted's onboarding panels are: `zone` goes on the element, `over` says a file is held over it, and `take` gets the first file dropped.
- `Extensions.useEmpty(workspace)`, the inbox's `empty`: a deployment's start for a workspace while it has nothing to show, as hosted's first run for a workspace no agent has connected to. `list` stands in the list in place of "Nothing yet", and `main` beside it in place of "All done"; a phone, with no room beside the list, draws `main` in the list. A thread that needs the person still opens by itself and is listed. `undefined` leaves the inbox's own.
- A notification choice made through one caller of `useNotifications()`, the bell or a deployment's own button, reaches every other on the page at once, so the bell and what it notifies with follow it.
- The picture control's hint names AVIF too, the sixth type the core takes: it reads the list and the 10 MB limit from `@loopbacktools/client` (`PICTURE_TYPE_NAMES`, `PICTURE_LIMIT_WORDS`) instead of keeping its own copy.
- Peers: `@cloudflare/kumo` `^2.15.0`, `effect` and `@effect/atom-react` `^4.1.4`, `react` and `react-dom` `^19.2.0`, and `@loopbacktools/client` exactly `0.8.0`. The app also takes `react-router` `^8.3.0` and `@loopbacktools/inbox` as peers, the inbox at exactly its own version.
- Built and tested against the server line's 0.8.0 from npm, held to its release in `scripts/release.test.ts`.
- Code is in colour, in the dark theme: a review's code blocks and diffs, fences in markdown, a permission prompt's command, Write and Edit, and an action's commands, by the language a block or fence names or its file's extension says, never guessed, as the palette board draws it (`--loopback-code-*`, each 4.5:1 or better). The grammars are lowlight's common set, loaded the first time code is coloured, and the first 64,000 characters of a text are coloured, the rest plain. The colours are laid over the code as highlights of the page (the CSS Custom Highlight API), so its elements and words are plain code's, and selecting, picking lines and commenting on them are as they were; a line a comment is on stays white, and the light theme, or a browser without the API, draws code plain.
- The inbox sits on a canvas: floating list and ask cards, a resizable list that folds to a rail, the reply docked over the ask, and reviews' diffs drawn file by file.
- On a phone the reply is the same dock, with every move the desktop has.
- `Inbox` takes an optional `footer` prop, shown at the foot of the list. The inbox exports `useSidebar()` and the `Sidebar` type, so a header or footer in the list can draw itself compact on the rail.
- The tab's title counts waiting asks. Notifications reach you in another tab or another app, and close once their ask is answered; a browser that notifies only through a service worker, as Chrome for Android does, gets the title alone. The bell says when the browser has blocked them, as `useNotifications()`'s `blocked` does.
- A deployment that themes the inbox without `@loopbacktools/app/styles.css` gets Kumo fallbacks for the `--loopback-*` canvas, card, dock and diff colours, as `packages/inbox/README.md` documents.
- Loopback is dark, whatever the system prefers: a deployment starts its page dark (`data-mode="dark"` on `<html>`, with `<meta name="color-scheme" content="dark">`), and `data-mode="light"` gives the light theme.
- The UI line owns the page it is drawn in, so a deployment checks its page against it instead of copying it: `REQUIRED_HEAD` and `checkHead(html)` from `@loopbacktools/app/shell` (the viewport, with `viewport-fit=cover` and `interactive-widget=resizes-content`, `color-scheme` dark and `data-mode="dark"`); `INBOX_POLICY`, `policyProblems(served, extra)`, `policyHeader` and `directivesOf` from `@loopbacktools/inbox/policy`, the content security policy the inbox is served under; `preambleFromItsModule` from `@loopbacktools/app/vite`, React's refresh preamble from its module in dev; and the page's base `html`, `body` and `#root` rules in `@loopbacktools/app/styles.css`. The playground is served under `INBOX_POLICY`.
- The release line: `pnpm pack:release` packs both packages, with `release.json` in the app's tarball, for `checkReleases` from `@loopbacktools/server/release`.
- `packages/playground`: a private Vite app on an in-memory client, for working on the UI without a server.
- The workspace switcher is the workspace's tile, at the end of the person's bar at the foot of the list, and above their picture on the rail; its name is in its menu and on hover. Its menu shows how many people are in each workspace and what waits in the others, when the deployment says (`WorkspaceSummary.people` and `waiting`, both optional).
- New workspaces are made in a dialog the app draws: a name, and any choices the deployment asks for. `workspaces.create` is `{ make(request), choices? }` (`MakeWorkspace`), and `make` gets `{ name, choices }` from the dialog. Or it is `{ to }` (`WorkspacePage`): New workspace, on the page for someone in no workspace and in the switcher, goes to that page of the deployment's own instead, and no dialog is drawn.
- A deployment's page can sit inside the app, a card beside the list as an ask is (`ExtensionPage.inApp`). Connecting an agent does. An unmarked page stands alone, with the wordmark above it and its way back. `Page` and `Section` take the canvas look, and the inbox exports `Sheet` and `Lane` for drawing beside the list.
- The `Banner` extension is drawn above whatever is open beside the list, as wide as it, and on a phone at the top of the list.
- Parts for a deployment's own pages: `CardPage`, `Action`, `ActionLink`, `Actions`, `Field`, `Select`, `Switch`, `Line`, `Rows`, `Row`, `Notice`, `Avatar`, `WorkspaceTile`, `IconTile` and `Mark`, from the app; `buttonTone` and `ButtonTone` from the inbox. `Section` takes an optional `action`.
- "Not one of your workspaces" and "You're not in a workspace" are drawn as the card page, and a banner that draws nothing leaves no gap above the card. "You're not in a workspace" has the person's account at the card's foot, the list's own control, with the deployment's account items and Sign out, so someone in no workspace can still reach their account and sign out.
- A path the app doesn't know, and no deployment page claims, shows "Nothing here" with a link to the inbox, and needs no one signed in. `/` opens the workspace the person prefers, or their first.
- `Options`, from the app: option cards with the boards' ring radio, and a legend that can be hidden. The new-workspace dialog uses it. An option's `mark`, as a `WorkspaceTile`, is drawn before its name.
- A workspace choice's option `description` may be any React node, so it can link. The dialog's radios are drawn as rings, as on the boards.
- A part's button goes under its heading and line where they can't share the width, as on a phone.
- A page marked in-app, opened by someone in no workspace, is drawn on its own rather than replaced by the offer of a new workspace.
- `Extensions.useCover(workspace)`: something of the deployment's drawn beside the list in place of the ask open there, the person's pick or one that opened by itself. Hosted draws its wall there. It comes up over the view the person is on, at once, and gives way to an ask they open from then on; the inbox with no ask open shows it, and a page comes before it. It is the inbox's `cover`: the ask under it is kept as the person left it, what they wrote in it included, and is open again once the cover goes; the cover opens at its top, and a reply that lands meanwhile moves nothing. `useCover` and `useWalled` are called inside the workspace's inbox, so they may read it. `usePaused()`, from the inbox, is until when the person's own asks are paused, as the feeds say it and until the page's clock ends it.
- The inbox exports `asker(ask, me)` ("Claude Code", "Priya's agent", "Your agent") and `headline(ask)`, so a deployment can draw asks in its own parts in the inbox's words.
- Built on revision 4 of the contract: the inbox reads it, and needs `@loopbacktools/client` from that line. A question ask with one question and a review are answered as revision 4 asks: every reply names the version it answers, and an answer names its question by its header or number. The thread shows the agent's message; its reason for closing an ask is the closed ask's to show. `headline` names a question ask by its questions' headers, listed, or by its first question. The inbox exports `askKey`, the one key an ask goes by in lists, selections, drafts and notifications, and `KnownAsk`.
- The client the inbox and the app take is revision 4's whole, `LoopbackApi` (`InboxClient`), as `make` gives it; `Workspaces.useClient` returns one.
- The list is grouped by whose move it is: Your turn, Waiting on the agent, Snoozed and Recent, each left out while empty, an update in Your turn as any ask the person's to answer. A row says "Blocking" in orange where the waiting agent said what blocks it, and "Agent waiting" otherwise, never on an update, which holds no agent up; a snoozed ask says when it wakes ("until Thu 09:00"); a closed ask says how it ended (Answered, Approved, Done, Read, Dismissed or Closed). The card's header says "Blocking: <reason>" in the same way. Ages read "now", "5 min" and "3 hr". What Your turn lists is what the tab counts, notifications are raised for and the inbox opens by itself (`needsYou`): a snoozed ask neither opens by itself nor counts. `headline` names a one-question ask by its question, and lists headers only for several questions. Code, commands and diffs are set in the sans font, and the card stays 960 wide beside the rail.
- A question ask with several questions is one card: the questions are numbered, one open at a time, and each folds to its answer, with Change to open it again. Once the open question has words or a pick, "✓ Done" under its box folds it and opens the next, as a click on the next question still does, the same on a phone; someone who may only ask back gets none. Each of the questions has its own box for words under its choices ("Answer in your own words, or add a comment", or "Add your own answer, or a comment" where it takes several), never a choice row; choices that take several are ticked, and the agent's recommended choice is tagged Recommended, in grey. The dock's box takes a comment on the answers, or a question back, and Send sends every answer together once each question has a choice or words, counting them ("2 of 3 answered"). Picking a choice in a one-question ask sends it, with the words in the dock's box. Keys 1 to 6 pick in the open question where its choices show numbers: on a wide screen, in a question that takes one. Focus follows the questions as they fold and open: to the question that opens, or to the last Change once every question is folded. When the agent changes the ask, a line says when, what it said is in the thread in its place, new choices are tagged New, and what the person picked or wrote is kept, less any pick of a choice the agent took away. An answer that meets a changed ask says so ("It changed before your answer landed"). Drafts are kept as `loopback.draft.<ask>.<part>`. On a phone, the card's header puts whose move it is under who asked, the dock sits 20px in from the edges, and the page is #17181C (Kumo's canvas colour in dark), as the phone boards draw it; a wide screen's card page stays on the canvas's ground.
- A review draws every block revision 4 sends. Code is numbered from the line its excerpt starts at, with a Copy button; a file's markdown sits under a rule, the file named to a screen reader; an image is as wide as the card on any screen, at its own shape, however tall that makes it, its regions outlined and named as the pointer finds them, a smaller region over a larger one it sits in; a video plays in place from its upload; and a Mermaid diagram is drawn, its source shown while it draws or if it can't be (a dot diagram is shown as its source). A drawn diagram keeps nothing that runs, navigates or fetches: only SVG's drawing elements (no script, `foreignObject`, `iframe`, `object`, `embed`, animation or HTML), no handler, no link but to a part of itself, no comment, processing instruction or CDATA, and no CSS that fetches or reaches out: CSS with an escape, a comment, a CR or a form feed is dropped whole, as none of Mermaid's own output has one, and from the rest every `@import`, `@font-face`, image set, `src()`, `image()`, cross-fade, `:host` and `url()` but to a part of itself goes. It is copied into a shadow root, never parsed as HTML, and its box is contained from outside that root, so its styles reach nothing outside it and nothing it draws can cover the page. An agent's `%%{init}%%` or front matter can't change Mermaid's theme, CSS, colours, labels, or any font, size or weight Mermaid's own config names. A source goes to Mermaid as the agent wrote it: what Mermaid fetches while it lays a diagram out, before the inbox sees it, is for the deployment's Content-Security-Policy to stop. Mermaid (`mermaid` 12.3.0, a dependency of the inbox) loads the first time a diagram shows, so the inbox carries it only then. Every diagram type is laid out at its natural size, never shrunk to fit its box (a gantt chart 1,200 wide rather than as wide as the page), with 15px words, and no word in one is under 14px: a diagram whose source sets one smaller (Mermaid's own gantt, gitGraph, C4 and quadrant charts, or a `classDef`) is scaled up, and scrolls sideways in its box where it is wider than the card. Only words a person can see count, and a diagram drawn while hidden, as behind a phone's list, is measured once it shows. A source that sets a word under a quarter of 14 in its drawing's own units, or puts one in a definition (which a `use`, pattern, marker, mask or clip could draw at any size), shows its source instead, on any screen. So does one that would be drawn wider or taller than 100,000px (as a gantt's `useWidth` or an xyChart's `width` can make it), past which the browser draws it smaller than it was sized, and one the browser draws with a word under 14px all the same. Code is plain, in the boards' greys, with no syntax colours: code blocks, diffs and fenced code in markdown alike. A diff is drawn as the boards draw it, in one column: each file under its path and how much changed in words ("9 added, 5 removed"), folding by its path, its lines in a box, numbered as the side they are on numbers them, and the lines between hunks counted ("5 lines hidden") in place of their ranges. Markdown is set as the boards set a plan: headings at 20/28, paragraphs and list items 16px apart, bold in the strong colour, list numbers in grey. The playground serves uploads, with a review of each block kind in its own inbox.
- A review takes comments on any part of it: words selected in markdown (Comment, beside the selection), lines of code or of a diff selected the same way, or by a line's number, Shift for a run of them (a diff's removed line by its old number, any other by its new), a spot on an image (in the smallest region holding it, and pinned there), a moment of a video ("Comment at 0:42"), a node of a diagram, or, from the keyboard, a whole part. Each is checked against its block before its box opens, and what stops it is said there. A comment already sent takes Reply, and Resolve once the agent has answered it. What the person writes is a draft, kept in this browser (`loopback.draft.<ask>.review`) until it goes with their verdict or with Ask back, and carried to a new version of the review as far as that version still holds it: a quote or a diagram's node wherever it still is, and lines, a spot, a moment or an image's region only where their part is unchanged. What a new version can't hold is shown above the review with the person's words. Why a reply failed ("It changed before your answer landed") stays on screen when the agent's new version redraws the ask, for a question as for a review. Inline, each comment sits under what it is on, a quote under its passage with the words underlined, with its author's avatar and name, its age, whose move it is ("With Claude Code", "With you", "Done") and every turn on it; the card says how many comments are open. The review's dock is the boards': its box, labelled "Comment on the review", takes a comment on the whole review or a question back, "N comments" counts what goes with the verdict, and Approve is the main move, with ⌘↵, until a new comment is drafted, when Request changes is; replies and resolves alone go with an approval, so Approve stays the main move. With words in the box ⌘↵ still approves, sending them as the approval's comment just as a click on Approve does, and Approve keeps its keycaps, so it keeps its width as the person types; with a new comment drafted as well the keys press nothing, as they never ask for changes with words in the box, and Request changes keeps its keycaps' room, hidden, so no move changes width. Each verdict is checked before it goes: a request for changes says something, and an approval can't drop a reply's words ("Your reply on n1 goes with Request changes."). Ask back sends the comments too, and needs no words beside them. A request for changes, or a question back, made of comments alone isn't said again in the thread. The inbox exports `initials`, which the app's `Avatar` uses. An upload is loaded once for as long as it shows, so the browser's garbage collection never makes a later render load an image again and draw a new one in its place.
- A review's comments are laid out as the person last chose, with a Side | Inline switch in the card's header (`loopback.review.layout` in local storage), Side until they choose. Side folds the list to its rail while the review is open, and gives it back as it was after; the person can still open it out. The comments sit in a column 360 wide beside the card, which stays 960: "Comments", with Open (the person's drafts and the comments still open, each resolved one folded to who resolved it and its words) and Resolved (those resolved, in full). The words of each open comment are underlined in the review, and the dock counts the open comments ("2 open comments") while nothing is drafted. Inline, the resolved comments under a part fold into one "2 resolved" row that opens to them. A later round of a review says so ("sent round 2, 2 min ago"). An earlier round's comment is named by its round ("Round 1") and sits in the first part that still holds its words, or, where none does, after the rest under "On round 1"; the agent's turn that only answered or resolved comments leaves no space in the card. On a phone, which has room for neither, the words are underlined, a new comment is written under them, and "2 comments" in the dock opens every comment in a sheet from the foot of the screen, with the same Open and Resolved tabs. A phone's dock gives each move an equal share of its row, two rows where the moves don't fit on one. The switch, the tabs, a comment being replied on in the column and the sheet take `--loopback-*` colours, which `@loopbacktools/app/styles.css` sets.
- An action is drawn as the request_action boards draw it. Each item of its steps' list is a step with a box the person ticks as they go, kept in this browser alone (`loopback.draft.<ask>.ticks`, for the version of the steps they were made on) and never sent, with "2 of 3 steps ticked" beside the moves. In the steps a fenced block is a command and a quote is a message to pass on, each with Copy. The dock takes a note with Done (⌘↵), or turns to asking why with Can't do this: its Send sends the reason, and Cancel goes back with what was written. Ask back and Dismiss are as on every ask. A reply that looks like a secret (a Stripe, GitHub, AWS or Slack key, a private key, a JWT, or a long run of random characters) is warned of under the box in amber, with Remove it to take it out. When the agent finds another way after a "can't", the Changed line sits above the title and says when, and the "can't" and the agent's answer stay in the thread, in the order they were said. Copy copies nothing, and throws nothing, where the browser has no clipboard. A one-line fenced block with no language is drawn as code with Copy. The step's box and the warning take `--loopback-tick-edge` and `--loopback-caution*` colours, which `@loopbacktools/app/styles.css` sets.
- An update is drawn as the send_update boards draw it. Its card has its title, then its words and parts: a table in a box with round corners, its head on a faint fill, its rows under hairlines, and a column the agent aligned right (`---:`), as numbers are, 120 wide (80 on a phone), as a table in any markdown is drawn; while it is open, a task list as a live checklist, what the agent ticked done with a green tick, the first item it hasn't in progress with a white ring, the rest empty circles, and words after a final " · " set apart on the right ("· 12 min"), or under the item's words where they don't fit beside them, so neither squeezes the other; a chart as a Mermaid diagram; and video. A Mermaid chart is drawn in the board's colours and size: 830 by 220, its title at 15px, its axes hairlines, its series grey, then amber, then greys, in place of Mermaid's own peach and salmon. While the agent edits an open update, its header says so ("sent an update 14 min ago, edited just now") with a grey Live chip, and its row in the list says "edited just now". Its dock on the person's move: Got it sends a read naming the version and closes it, Ask back sends the question from the dock's box, "Ask a question back", or with nothing drafted takes the person to the box, as on every ask, and Dismiss dismisses it. Ask back and the box are there only while an agent follows the update, as no one else would hear a question: with none, as on an auto-mode block's update, the dock is Got it and Dismiss alone. Got it is the main move, with ⌘↵, until a question is written for an agent that follows the update, when Ask back is, so the keys never drop a question. While the agent answers a question back, the dock is Got it, with ⌘↵, and Dismiss, and Got it closes the update there too. The agent's edits redraw an update in place: the box keeps its focus, a chart its drawing and a clip its place. Every kind of ask is drawn: only one of a kind from a newer version, or one that fails to draw, shows as an ask the inbox can't show. The chip, the checklist, and a table's head and rows take `--loopback-chip`, `--loopback-row-rule`, `--loopback-row-current`, `--loopback-table-head`, `--loopback-done-tint`, `--loopback-progress`, `--loopback-progress-rest` and `--loopback-open-edge` colours, which `@loopbacktools/app/styles.css` sets.
- A plan Claude Code finished in plan mode has a view of its own, as the plan approval boards draw it. Its card names the plan's file, with a Rendered | Raw switch: Rendered draws the plan without the heading its title is taken from, where that heading is its first line, is made of nothing but words and its words are the title exactly, and Raw shows the markdown as written, line by line, in the sans font. A plan with any line holding a word its Rendered never draws as text opens in Raw with each such line picked out in amber under a warning, so nothing in it passes approval unseen: an HTML comment, a link reference definition, a footnote never drawn, a table cell past its header's columns, a link that draws no letter or digit a person can see, a link's or an image's title, an image, a footnote label, list number or fence info word the page never draws (a number's leading zeros included), or a character nothing draws (a tag character, a zero-width space), which Raw shows as its code point ("U+E0041"). A character reference counts as the character it stands for: one standing for a character nothing draws flags its line, and its own letters and digits count as shown only where it stands for a character a person can see or for a space that draws as one. The inbox finds them by drawing the plan with the very pipeline its Rendered draws with and measuring which words of the source no text it drew covers. Markdown's own syntax counts only where the page draws what it stands for: a link's destination, where micromark finds it, on a link the page draws with an href it keeps (http(s), irc(s), mailto, xmpp or a relative path) and that draws a letter or digit of its own, never its title; a footnote label of digits; a reference label that is its link's text; the number an ordered list draws, or its first again, as written; a task's box; and a fence's language from a fixed list. A long token on a line in Raw wraps inside the card. A plan's Rendered draws an HTML comment as nothing, as a browser does; markdown everywhere else, which has no Raw, shows it as written. Approve is a split button carrying the mode Claude Code works in next (Ask before edits, Accept edits or Auto, never Bypass), Accept edits until the person picks another (`loopback.planMode` in local storage); its menu opens above it, or in a sheet on a phone. Keep planning asks for the plan's next round, and becomes the main move, with ⌘↵, once a new comment is drafted. Words in the box go with the approval ⌘↵ makes, as on a review. Ask back and Dismiss work as on every other ask. Comments on a plan are a review's, laid out as the person last chose for either, Inline until they choose. On a phone the header says "Claude Code in billing-api · finished a plan" and Approve and its mode take a row of their own, and the Rendered | Raw switch sits beside the file's name as on a wide screen. `unified` 11.0.5, `remark-parse` 11.0.0 and `remark-rehype` 11.1.2, the pipeline react-markdown draws with, and `micromark` 4.0.3 and `micromark-util-decode-string` 2.0.1, the tokenizer and decoder remark-parse runs, are dependencies of the inbox. A review's title on a phone is 26/32.
- A closed ask is drawn as it ended, with no dock. Its header says how and when it ended ("You answered at 14:10", "on 12 Nov", "yesterday"; "Closed by Claude Code at 09:12"), with "Archived" in a quiet chip once archived, and when it was asked ("asked at 14:02"); Archive, or Unarchive, sits at the far right, its box alone on a phone, and what the header says wraps beside it, as beside an open ask's Snooze, until too little room is left to read in: the buttons then go under it. Where the agent closed it, its reason comes first under the title ("Claude Code's reason"). Then the content as it closed: a question's answers, each under its header (several questions are headed by their headers, listed), then the person's comment beside their avatar, name and time; a review's or a plan's content, its comments (all resolved, an approval's included) folded into the line that counts them ("Round 2 · 2 comments, both resolved"), which opens them out in full under what each is on, or on a phone in the sheet its "N comments" opens, and where the agent closed it, under "The review when it closed" in a box of its own, that line beside; an action's steps and the person's done note or reason; an update as it was read. An ask the inbox's lists don't hold (archived, found by a search, linked to, or taken out of the inbox) is loaded by its id, and stays on screen as it was while it loads: one Loopback can't find says "This ask is gone", and one that fails to load says why. While such an ask is open, the inbox leaves it out of its lists even as the feed hears the agent change it, so it is fetched again each time the inbox changes, one fetch at a time, until it closes or the lists hold it: the agent's new version, or its close, reaches the open card. On a phone, the way back to the list stays above "This ask is gone", "This ask didn't load" and the loader, as above an ask. An unarchive's answer is remembered, as an archive's is where the ask is still open, so it is drawn as it now is until the inbox hears it change again. A closed ask's headline is tracked -0.02em, as the closed boards set it.
- An ask waiting on an agent that has gone closes on its own, as the server build now expires it at its origin; the closed ask says "The agent didn't respond".
- An ask on its agent's move, of every kind, has a dock with × Dismiss for whoever may dismiss it (`permissions.dismiss`), so one whose agent has gone can be cleared; it sends the same `dismissed` reply as every dock, and the dock has no other words. Someone who can't dismiss it sees no dock. `useWaitingDock` is the one piece all six kinds draw it with.
- An agent shows waiting on an ask only until the moment the ask gives (`Ask.waitingUntil`), where the server sees the agent waiting with no connection open, which it sends from its next release: the list's "Agent waiting" and its orange, and an update's Ask back and box, go then, without a reload, on the page's one clock.
- The Waiting on the agent section folds, closed by default, with its count in the heading (`loopback.theirs` in local storage, as Recent's `loopback.recent`). The rail no longer draws those asks, and "Nothing needs you right now." shows whenever Your turn is empty, whatever waits on an agent.
- A closed ask whose close has origin `expiry`, the server's own after an hour with nothing waiting, reads as the server's: its header says "Closed at 09:12" with no agent named, and the close's own line sits under the title alone, with no heading, in the server's words, in place of "Claude Code's reason". `endingOf` marks it `server`.
- An open ask can be snoozed, for the person alone, while its agent keeps waiting. Snooze sits first at the far right of an open ask's header, which makes that line as tall as the button; its menu offers In an hour, This evening (while it is before 18:00), Tomorrow morning and Next week, each with when it wakes ("Thu 09:00"), then Pick a date and time, Kumo's calendar from today on and a time field, which refuses a moment already past, and, while an agent waits on the ask, "Claude Code keeps waiting while it's snoozed." beside the waiting orange. On a phone a clock in the bar at the top opens the same items in a sheet. A snoozed ask's button reads "Until Thu 09:00", and its menu's first item, Unsnooze, wakes it. The ask each snooze and wake answers with is remembered, so the card shows the change before the feed hears of it. A snoozed ask leaves Your turn for Snoozed, never opens by itself, and neither counts in the tab's title nor raises a notification; opened from Snoozed it shows its full view and dock, and can be answered there. It comes back the moment it wakes, without a reload: the list, the ask that opens by itself and `useAttention`'s title and notifications follow it then, not up to half a minute late.
- Search everything asked and answered, from the sidebar. `SearchButton`, the magnifier, sits before the bell in the app's header, in full and on the rail, and opens search in the list's place: a field that searches 200 ms after the last key, All | Open | Closed, "All projects" (every project the inbox and the results know; a sheet on a phone), "N results", an ask found only where it holds every word searched for, and each result with its kind, its title, the line that matched under it, "project · date" and how it ended, or Archived. The line is the first that holds a word searched for: the person's answer as the board phrases it ("You chose Neon, on the Scale plan", or "Database: Neon, on the Scale plan" in an ask of several), then the thread's words, newest first, then what the ask shows, as the server reads it; it is cut to its sentence, at most 120 characters, at the edges of words. Its words are bold, in the title too, where they are a word searched for: split and folded as the server's search reads them (`splitWords`, `foldWord`), case and accents aside and never stemmed. Results come newest first, a page at a time as the end of the results comes on screen, a search by words as a list without words does (Recent's "Show all N" opens Closed, no words): a search by words reads at most the newest 20,000 asks a page, so one may come back empty and carry on, and "No results" shows only once the search has read to the end. Results are remembered, so one opens by its id though the inbox's lists don't hold it. While search stays open, the ask opened from its results marks the words searched for: in its title, its markdown (never in code, and never in what a plan's Raw measures), and a question's labels, choices and answers; the marks go when search closes. Search opens the list out from a review's rail while it is open, and the rail comes back after; on a phone it takes the screen, with Cancel. Escape closes it. The inbox exports `SearchButton`, `useSearch` and `SearchFilter`; search takes `--loopback-search-*` and `--loopback-hit` colours, which `@loopbacktools/app/styles.css` sets. The playground's list pages lists without words, and a Search workspace holds the four asks the search board finds.
- Asks are named by their owner and id everywhere, as asks shared from several people's stores can share an id. Every key goes through the contract's `askKey`; a reply, a snooze, a wake, an archive, a fetch of one ask and an upload go to the store of the ask's owner (`?owner=`); and the app links an ask as `/w/<space>/asks/<id>?owner=<owner>`, which opens that owner's, while a link with no `?owner=` names no ask and shows "Nothing here". The open list is followed past its first page to its end, and Recent loads its next page while it comes back short; a page that fails is tried again, and the list says "Some asks didn't load." with Try again until it does. Someone an ask is shared with is offered only the moves Loopback lets them make: Ask back and the box, a final answer only where the ask's audience lets them decide, and never Dismiss; a plan's review or a permission prompt, which a hook opened, is theirs only to see, with no move at all. An agent's token is turned away at the inbox, with a page saying to sign in with the inbox token. A note on lines of a diff of several files names the file they are in (`lines.file`), as the inbox names it. An ask the server takes out of the inbox (`ask.removed`) leaves it, and one open says it is gone.
- `InboxNavigation` names an ask by its owner and id: `selected: AskRef | null`, `onSelect(ask: AskRef | null)` and `hrefFor(ask: AskRef)`. `useAttention`'s `open` gets an `AskRef`, and `workspacePath(workspace, ask?)` takes one, putting its owner in `?owner=`.
- Claude Code's permission prompts are answered in the inbox, as the permission prompt boards draw them, wherever the server sends the tool call with the question (`QuestionAsk.permission`). The card says "asked for permission" and is titled with the question as the server worded it, never read as markdown. It shows the whole call: a command, with "Why, in Claude Code's words"; an edit as its diff under "Change" and the file, from the project's folder (only what changes is marked, the lines common to both ends kept as context, unnumbered); a Write's file, every line of it; a fetch's URL; input that isn't a JSON object, as it came; then every other field as a key and value row under "Other input" (a string as it is, anything else as compact JSON), or under "Input" for a tool the inbox doesn't know, where every field is a row. Everything wraps and nothing is cut, a Write's lines and an edit's included. The line "Claude Code is asking in your terminal too. Whichever you answer first counts." ends the card on a wide screen. The dock's box takes a reason or a question back: Allow is the main move, with ⌘↵, and sends Allow alone; once the box has words, Deny is, carrying them as the deny's message, and comes first. Ask back and Dismiss are as on every ask; someone the prompt is shared with may only see it, with no move: Ask back is greyed out, and nothing in the box is sent. On a phone Allow and Deny share a row, and Ask back and Dismiss the row under them. A closed prompt keeps its call, then says "Allowed" or "Denied" with the person's reason, its header "You allowed this" or "You denied this"; one the terminal answered first has Claude Code's reason first. The list marks a permission prompt with a shield, and a closed one Allowed or Denied. Under its question, in the list and on the card, a command's prompt says what the agent says it is for, marked as the agent's: `Claude Code: “Deploy billing-api to production”`, or `Zane Brooks's agent: “…”` on someone else's, by the contract's `agentWords` (one line, every character that draws nothing taken out but the joiners and emoji selectors words need, cut at 120); nothing where the call says nothing. The question stays the server's, worded from the call, with each character in it that draws nothing shown as its code, and a notification tells of the prompt by it too. A prompt that came without its call, too large for the server to carry it, is drawn as the question it is. A Write's file wraps its lines inside its box, and an edit is drawn as the permission boards draw one.
- A plan's fenced code wraps inside its box in Rendered, as its Raw lines do, so no word of a command it hands Claude Code scrolls out of sight. A review's code scrolls sideways.
- A plan's lists and headings are set as the plan boards set them: each number in a column of its own at the left, and on a phone the plan boards' sizes and spacing.
- Mermaid is the only diagram language the inbox draws. A dot diagram an agent sent is shown as its source, so the inbox drops Graphviz and its worker, and a page's Content-Security-Policy no longer needs `'wasm-unsafe-eval'` in `script-src` or `worker-src`. Each diagram's source is drawn once, however often it is shown.
- Every Mermaid diagram in a review can be edited, and the edits go back with the reply. A review of one diagram opens in diagram mode: the diagram fills the space beside the list, with the ask's card at its top left, the tools down the right and the reply docked at the bottom, on a phone as on a wide screen. In a review of more than a diagram, each Mermaid diagram has Edit at its figure's top right, which opens it in diagram mode, and Back to the review, or Esc with nothing selected, returns; the reply, its draft and its comments are the same in both. Box-and-arrow diagrams (flowcharts, class, state, ER, architecture and C4) are edited on a canvas: add, rename, connect, group, move and delete boxes and arrows, each box with an icon picked from what it is. A sequence is edited as columns and message rows, a gantt chart as bars on their dates, and a chart (pie, xychart, quadrant, sankey, radar, treemap, packet, journey, venn, wardley) by its numbers in a table beside it. Every diagram has its Mermaid source a press of Source away, where it can be typed in, every type that has no editor of its own opening there. An edit changes only the lines it is about, the agent's own lines and comments staying as they were, and where boxes were put is kept in the source, so the agent's next round opens the same. The person's edits are drawn in white; someone else in the diagram at the same time is shown in their own colour, with their pointer, what they select and what they change, and the dock counts everyone's edits ("2 edits, 1 comment"). With an edit, Request changes is the main move, and Approve sends the diagram as edited. A reply the edited diagrams would make too large to send is warned of before it can be sent, its moves held until edits are undone. Comments can be pinned on a box, an arrow, a row, a bar, a chart's row or a line of the source, and are listed in the card. An update's diagram has Source, read only. The list marks a review of one diagram with two boxes joined by a line, where other reviews have the eye.
- A diagram's first view and Fit (⇧1) show every box clear of the floating parts: at 100%, centred in the room the card, the dock, the rail and an open source panel leave, where it fits there, else fitted to that room, as far down as 10% (the rail's levels still stop at 50%). Fit used to stop at 50% and centre in the whole stage, so a wide diagram's ends went under the list and the rail. An edit the room replays to a tab that rejoins (`past`) is drawn but not announced, so no one hears of an edit from before they arrived; the person's own Undo and Redo are ("You undid an edit", "You redid an edit"), and the same words twice are said twice. The 256 KiB warning says "Shorten your comment or undo some edits to send it." when the comment is part of what is over. Beside an open source panel a review's card may take half the stage's height, where it takes 40% at full width, so a short thread's last reply shows whole.
- A draft comment follows its words when a new version moves them to another part, and a comment on lines, a spot or a whole part follows a part that only moved.
- Someone a review is shared with who can't give it a verdict has nothing to comment on or reply to: only the dock's box, to ask back with. Someone a plan is shared with has not even that: a hook opened it, so it is theirs only to see.
- A diff's lines are drawn and numbered from the contract's parse (`diffFiles`, through the client), so the inbox numbers only the lines a note may be on: a line past what its hunk's range counts, as an agent's hand-written diff can give, is drawn unnumbered, where the inbox's own parse numbered it and the note on it was refused.
- Typing beside a long review is as quick as beside a short one: a diff's files are read once for its text, a quote's place once for its block, and a diff's or code's lines are drawn again only when their marks change.
- Code in a table's cells and head is never set under 14px.
- An image on a phone is drawn at its own shape, as tall as it is; only a wide screen caps its height.
- An Edit that changes only line endings shows its lines as changed: CRLF to LF with each carriage return drawn (␍), and a last line break added or taken away marked "No newline at end of file", as git marks it.
- The inbox README says that only a page-wide Content-Security-Policy keeps agent content from fetching outside, with the policy hosted Loopback serves.
- When the agent changes an ask while the person is typing, they stay in the box they were writing in, caret and all, so a digit they type goes into their words rather than picking a choice. Where the change took focus somewhere they didn't put it, a digit picks nothing until they click or focus something.
- Got it sends the words written in an update's box with the read, and stays the main move, with ⌘↵; Ask back, beside it, sends them as a question. Someone who may only ask back has Ask back as the main move. A closed update shows the words.
- Every dock says what went wrong one way: a refused move (Allow with words in the box, a request for changes that says nothing) is said until the next move, and a move that then fails says why it failed, never the old refusal.
- The thread says the agent has the person's question only after they asked one back, as the waiting-on-the-agent board does; after a request for changes or a "can't" it says nothing more. What the agent said as it changed an ask is headed "Changed 3 min ago".
- Someone an agent's ask is shared with who can't answer it gets Ask back as the main move, with ⌘↵, once they write, on every kind of ask. A hook's ask, a permission prompt or a plan, offers them no move: its Ask back is greyed out, and nothing in the box is sent.
- Each ask offers its reader the moves the server stamps on it for them (`Ask.permissions`), in place of the inbox's own rule: Ask back, a final answer and Dismiss each only where it says, so no one is offered a move the server refuses. An ask offers no move until Loopback says who is reading. A whoami that never reached Loopback, or met it failing, is asked again five times, backing off from half a second; one refused for any other reason, or still failing, is a failure, never no one: the inbox says so above the list, with Try again (`useWhoamiResult`, `useAskWhoamiAgain`).
- The app opens a workspace's inbox only once the server says who is signed in, and shows a whoami that failed as a failure, with Try again and Sign out. Its page for an agent's credential takes its words from the deployment's session (`agentCredential`), and names no way of signing in where it gives none.
- The app's `Session` takes a required `reauthenticate(next)`: the deployment's way through a fresh sign-in for someone already signed in, and back to `next`. Where the server refuses a change for a stale sign-in (403 `auth.reauthenticate`: removing a group, setting who is in one, or changing who may decide an ask), a page that runs it through `useSignInAgain` asks the person to "Sign in again to do this", Sign in or Cancel, and shows neither the refusal nor the change as done; they make the change again once signed in. Any other refusal reaches the page as before. `next` is the path as `safeNext` keeps it, and the app exports `safeNext` for the deployment's way back to check it again. A way in that throws or rejects leaves the prompt to be pressed again or cancelled, and says so itself.
- What is kept in the browser for an ask (its draft words, picks, comments and ticks, a reply flagged as a secret included) is let go once the ask closes, however it closed. A draft kept in an older shape, which the inbox no longer reads back, is let go the next time the inbox looks, whether or not its ask has closed.
- An action with one step counts "0 of 1 step ticked".
- The list's resize handle is drawn in the label grey: orange means only an agent waiting.
- Search's results follow the inbox: a row shows the same copy of its ask as the card it opens (the inbox's as its feeds hear it change, or the card's own for an ask they don't hold), so an answered ask's row says Answered rather than Agent waiting. A one-question ask's matched line never repeats its question, its title.
- The inbox restates none of the contract's and the client's rules, and reads them instead: search's words and the hits it bolds (`searchWords`), a permission prompt's parts, the agent's words for its call and its Allow and Deny (`toolCallParts`, `agentWords`, `ALLOW`, `DENY`, `allowsCall`), what a review showed at a version, its blocks and the whole of it (`contentAt`, `promptAt`), an ask's key read back (`refOfKey`), the limits on a search's words and a note's quote (`LIMITS`), refusal codes (`CODES`), which asks are the person's (`needsYou`, `isSnoozed`) and the list of notes in a sentence (`listNotes`). "My agents'" lists the asks the person's store holds (`owner`).
- A question ask's answers are checked as Loopback checks them before they are sent (`answersProblem`), and a choice a kept draft holds twice is sent once, so it is never refused for it.
- A note's quote is kept to the 1,000 characters Loopback takes, cut where the last word that fits ends, so selecting more no longer has the whole review refused.
- The inbox keeps no asks of its own beside the client's: an ask the person moved on (answered, snoozed, woken, unarchived) shows as the client's feeds hear it, and an ask open beside the list that they hold none of, archived or older than the lists, is fetched once by its owner and id, or shown as the search it was opened from found it, or as its archive answered. It is no longer fetched again each time the inbox changes: what the feeds heard of it past where the lists stop (`heard`) is what it shows. A fetch for an ask the person has moved on from is called off.
- The app routes by the contract's paths (`INBOX_ROUTES`: `/w/:space`, `/w/:space/asks/:askId`, `/w/:space/connect`) and links with its `inboxPath` and `connectPath`: the app's own `workspacePath` and `connectPath` are gone, and a deployment's page beside a workspace's list names it `:space`. The inbox no longer exports `needsYou`: it is the client's.
- The page on connecting an agent names where the workspace's Loopback is served, as its client does (`baseUrl`), with the contract's commands (`connectCommands`), not the page's own origin, which an inbox served elsewhere doesn't serve MCP or `llms.txt` from. Where agents sign in with OAuth it gives the plugin's install alone, which holds the MCP server, and the server's name to sign in to in `/mcp`; where they send a token, the MCP server's alone, as the plugin signs in with OAuth only.
- On a narrow screen, search hides the host's header rather than unmounting it, so the tab's count and notifications (`useAttention`) carry on while it is open.
- Search closes when the host switches workspace, its words, filter and project going with it.
- `useNow(asks?)` is exported: the time from the page's one clock, ticking every half minute and the moment the first of `asks` the person snoozed wakes. Every caller reads the same time, as hosted's wall will. The inbox's own parts share that clock.
- On a Sunday the snooze menu leaves out Next week, which is the same moment as Tomorrow morning.
- The app's Copy copies nothing, and throws nothing, where the browser has no clipboard, as on a self-hosted inbox served over plain http.
- A closed question's icon is Phosphor's plain ChatCircle, as the closed and search boards draw it; an open one is ChatCircleDots.
- The playground ranks search results as FTS5's bm25 does, so the search board's come in its order.
- The playground's in-memory server takes Got it on an update while its agent answers a question back, as loopback-server does. Its Boards workspace holds an update asked back on and one no agent follows.
- The packages take the server line from npm at one exact version, `@loopbacktools/client` as a peer from the workspace's catalog. `scripts/release.test.ts` holds the install to the server line's release, pinned in code (`checkReleases` from `@loopbacktools/server/release`), so no server build is kept in the repository, and `pnpm vendor:server` and `pnpm pack:unreleased` are gone.
- Recent, opened, lists its four most recent asks, then "Show all N" for every one; Show all opens search on Closed with no words.
- One list of the patterns a secret is known by, which the inbox exports as `@loopbacktools/inbox/secrets` for hosted's events Worker to scrub shared text with too: `looksLikeSecret`, `withoutSecrets`, and `redactSecrets(text, replacement)`. It imports nothing, so it runs in a Worker as well as the page. It holds hosted's scrubber's patterns as well as the inbox's, each marked as knowing a key by its own shape or a secret by the words that name it.
- The reply warning, its Remove it and the rule that keeps a draft that looks like a secret out of storage read a key by its own shape alone: a private key, PEM's or PGP's; a JWT, an unsigned one too; a Slack or Discord webhook's address (Discord's with an API version in the path too); credentials in a URL; `sk-` keys; Stripe's keys (`rk_test_` too) and webhook signing secrets; GitHub (`ghu_` and `ghr_` too), GitLab (`glpat-`), npm (`npm_`) and Slack tokens; AWS access key ids; Google API keys; and a long run of random characters. Where both lists knew a shape, eight characters after its prefix are enough. Words that only name a secret don't warn, as they come up as often with none ("Tokens: 1500 used", `const token = getToken();`): a value given to a password, secret, token or key by its name, Bearer tokens and Basic credentials (after `Basic` in any case) are replaced by `redactSecrets` alone, which keeps what names each secret (`Bearer `, `Basic `, a key's name and its `=` or `:`, a URL's `scheme://` and its `@`).
- Remove it takes out each secret the warning read, as `redactSecrets` would replace it, so one press clears what it warned of: from a URL, its user and password, leaving `scheme://` and the `@` (`postgres://@db.internal:5432/app`), so the host and its path stay apart from the `//`. A Slack or Discord webhook's secret is the whole link, to the next space, as the address is the credential: what rides on it past where its path stops (a query after `?`, a `.`, a `#`, or a `/` after Discord's token) goes with it, where it was left on its own to read as a key and needed a second press. The punctuation that ends the link stays: a run of full stops, commas, `;`, `:`, `!` and `?` at its end, and a `)` or `]` the link doesn't open, so a sentence keeps its full stop and `[the hook](…)` its `)`. `redactSecrets` replaces the whole link too. A long run of random characters that starts with a key's name and its `=`, as `.env` and a shell write one with no space (`STRIPE_KEY=…`), loses the key after them and keeps the name, for Remove it and `redactSecrets` alike, where the whole run went: as `=` and `_` are a key's characters, the name was read as part of the key. An `=` with only more `=` after it is base64's padding and names nothing, and the name goes with the key where it reads as a key on its own, where another secret starts inside it, where a key's character follows what is taken out, which the name would join, where an `@` does before the next space, as credentials in a URL, which end at one, could then be read in what is left, or where another secret ends after the last space before the name, which it would join once that is taken out: so one press still clears it. Whether a name stays is decided once, from the keys the warning reads, so `redactSecrets` replaces all that Remove it takes; it takes the name as well only where words that name a secret reach into it (`token: STRIPE_KEY=…` gives `token: [redacted]`). A private key runs to an END line of its own kind, PEM's or PGP's, or to the end of the text.
- A secret typed hard against the word or link beside it goes in one press of Remove it too, where it needed a second, and a third where the joins ran two deep. Taken out alone, it would join its neighbours into a key or bare one that its neighbour hid: a webhook's address after a key, which no word boundary started (`Post to <key>https://hooks.slack.com/…`); credentials in a URL after a key, their scheme then more than 32 characters from a word boundary; a link's path once a token took its `https` (`ghp_…https://grafana.internal/d/<id>/overview`); a JWT whose middle a webhook signing secret broke (`eyJhdr.ab-whsec_…+=.sig`). The run between spaces around each place Remove it closes up is read again, and each key found there goes with it, as the next press would have taken it, and is read around in turn until nothing more is found, however deep the joins go, up to a sixteenth of the text's length and 16,384 characters read again in all. A run past that, or a private key's first line, which holds spaces, can still need another press: `Pull from <key>https://ci:t0ken@git.internal/repo` gives `Pull from https://@git.internal/repo`. `redactSecrets` replaces the same, so a glued link redacts a little more than it did (`[redacted]https://[redacted]@git.internal/repo`); what the warning reads is unchanged.
- 200,000 characters of `eyJ-`, which an agent could send, took the JWT pattern six seconds in the person's tab and now take milliseconds. Each pattern is held to under 100 ms of the test process's own CPU time, not the clock's, which counts the time other tests running beside it are given, on 200,000 characters built to make it read a run again from each start: its own start repeated; for credentials in a URL, which are read back from their `@`, runs with an `@` too; for a webhook's address, which runs to the next space, webhooks with a tail one after another with no space between, and one with punctuation it leaves off to the end; and for the rule that knows a key by what it is made of, one long run, runs one character short of a key, and runs each after a key's name and its `=`; and secrets glued one after another, each one's going joining or baring the next, as Remove it and redaction read again what taking them out would leave, among them a chain of joins as deep as the text is long, alone and glued after runs one character short of a key, as one run too long to read again. The patterns that know a key by its own shape are timed through `looksLikeSecret`, `redactSecrets` and `withoutSecrets`; the ones that know a secret by the words that name it (Bearer, Basic, a key's name) through `redactSecrets`, which alone reads them.
- A question's choice is picked or ticked from anywhere in its row, its picture too: a click whose hand moves a little on the picture no longer drags the picture away instead, and the row shows the pointing hand. An action's step is ticked from anywhere in its row as well, its words and the room around them, not only its box; its command and message, there to copy, tick nothing, nor does selecting its words.
- One question has one box for words, the dock's: its own box under the choices is gone. With nothing picked, the dock's words are the answer in the person's own words; with a choice picked or ticked, they go with it, as the own box's words did, so the agent gets the same answer. Ask back still sends them as a question back. Its placeholder says so: "Answer in your own words, or ask a question back", or on a question that takes several choices "Add your own answer, or ask a question back". A question with no choices is answered from the dock's box too. A draft kept for it shows in the dock's box, with a comment kept beside it. Several questions keep a box each, and the dock's box stays a comment or a question back; someone who can't answer sees what they saw before.
- Words selected anywhere on the page, the list, a sheet or a menu as in an ask, sit on a faint tint of the page's text colour and keep their own colour, where the system's own fill could be as light as the words in the dark theme: the quietest grey reads 4.9:1 on it. A commented passage stays underlined in the strong colour, 16:1. The `loopback-ask` class is gone.
- Going to another ask and coming back finds it as the person left it, for as long as the page holds the inbox: scrolled where it was, with every unsent word, pick, tick and comment, words that read as a secret too (kept for the page, never in storage), and what they had open: the question open among several, an action's box asking why they can't, a plan shown as written, a comment being written on a review. `forgetDrafts()` lets go of what the page holds as well.
- The thread reads in time order, the newest last: what the agent said as it changed an ask, an answer to a question asked back above all, stays in the thread under the question it answers, where it was said, never pulled up into the Changed line over the ask, which now says only when it changed; a "can't" stays in its place too, no longer quoted there. An ask opens at its latest message the first time the page opens it (at its top where nothing has been said on it), a new turn arriving brings the latest into view, and coming back to an ask opens it where it was left unless a new turn came since, when it opens at the latest.
- Which project an ask is from reads at a glance again: the open ask's header names it in the default colour and semibold, set apart from the grey around it ("Claude Code in **billing-api** asked 2 min ago"), as the inbox did before the canvas, so it shows with the list folded to its rail too; each list row and search result sets it in the body's colour, a weight above the grey of when ("**billing-api** · 2 min").
- Beside a review's or a plan's comments the column takes less of a narrow window (`clamp(280px, 36vw, 360px)`, 360 as before from 1000 wide), so in a 1280 window at 150% zoom the card keeps room for the dock's moves on two lines, every label kept, where a plan's Dismiss wrapped onto a third.
- An ask with pictures, a diagram or anything else that lays out after it opens comes back where it was left, and opens after a new turn with its latest message above the dock: the inbox holds the place as the ask's own boxes change size, where it was watching a box that draws nothing. Left before it finished laying out, it keeps the place it was being held at, which React's StrictMode's second mount no longer overwrites, and a place kept from before an ask closed is let go once it closes.
- What the person had open in an ask is kept only for the turn they left it on, as each turn's view kept it before: an action the agent answered after a can't opens with Done again, not "Why can't you?", and a new version of several questions opens at the first one not answered; a comment being written on a review's last version becomes a draft like any other on the next.
- A plan's next version opens as every plan does, in Raw under the warning wherever a line hides, whatever was chosen on the last version: the Rendered or Raw choice is kept only on the turn it was made on, so it no longer carries a hidden line past approval unseen. What the person had open in an ask (`usePageDraft`) is always kept by the ask's turn.
- Double-clicking a word in an action's step selects it, and a triple click selects the step's words, leaving the step ticked or not as it was: only a single click on the row ticks it, so a name or value in a step can be selected to copy.
- A narrow dock keeps its moves on one row: where they don't fit with their keycaps, it leaves the keycaps out and draws the moves closer, as a phone's dock has none, then leaves out the icons beside their words, Dismiss's × kept as part of its name; only where none of these fits on one row do the moves wrap, and onto two rows. Every move keeps its words, and ⌘↵ still presses the main move. In a narrow window the list gives way to the ask, which is never drawn narrower than 360 beside it, so a plan's moves take two rows at most, and the list keeps the width the person chose for a wider window. In a short window with a mouse or trackpad (520px tall or less, as a desktop browser zoomed to 200% or more makes it), the reply rests at the end of the ask instead of covering what is read, and the list scrolls whole, its header and footer with it. Nothing runs past its box in a narrow card or column: a plan's Rendered | Raw switch goes under its file's name, a review's Open and Resolved tabs under "Comments", and a part of a command on the connect page wider than its box breaks inside itself.
- A review's comments column resizes by its left edge, as the list does by its right: drag it, or focus it and move it with the arrow keys, with the width shown while dragging; it is remembered in this browser (`loopback.comments` in local storage), and a double click sets it back. By default it is still 36% of the window between 280 and 360, and the person can set it from 280 to the larger of 360 and half the window, so it widens as the list does (to 640 in a 1280 window). It never widens past where the card beside it would be narrower than 360, so the dock keeps its moves to one row, or two at most. Where the list is opened out over a review in a window with no room for the column beside a card that wide, the comments are drawn Inline, with no Side to switch to, and the list stays open; folding it gives the review its column back.
- With several questions, their own boxes never stand in the dock's way: an empty one holds back neither Send nor Ask back, typing in one keeps focus there with ⌘↵ still making the dock's main move, and the dock's words always go as the dock's, a comment or a question back. Ask back sends everything written: the dock's words, then each question's own under its name ("Region: Why not Paris?"), which are then let go, so none is sent later as an answer; what is picked stays. Words written in the dock's box while an ask had one question stay there when the agent adds questions, rather than becoming the first question's own answer: one question's words are kept as the dock's box's draft (`loopback.draft.<ask>.comment`), and words kept under a question's own box from before still show in the dock's box ahead of them.
- When the agent answers a review, its turn in the thread, where the review opens, says plainly what came back: its message, then each comment it replied on as a short thread, the comment and the reply under it, each it resolved folded to one line ("Resolved by Claude Code: …", opening to the comment), and how many comments are still open ("2 open comments"). A turn that sent a new version is headed by its round ("The agent sent round 2"), as the card's header counts it. It is said in the agent's latest turn, each comment as it stood then, the same in Side, Inline and on a phone; an earlier turn keeps only its message, and a turn that only moved comments, which drew nothing before, is drawn while it is the latest. Reply and Resolve stay on each comment's own card. A latest turn taller than the room above the dock opens at its head, which on a phone now sits under the bar at the top rather than behind it.
- An open ask's owner shares it from Share, beside Snooze: with everyone in the workspace, with
  groups or with people, and whether they can answer it or only see it and ask back. Where the
  workspace has both groups and other people, a Groups and a People tab list them, each with its own
  search ("Find a group", "Find someone"), the ticked first; it opens on People where only people
  are ticked. A person's row shows their email where the deployment gives one, and the owner is never
  listed. The button names people as it names groups ("Priya Shah", "Design +1"), and describes
  everyone it is shared with ("Shared with Design and Priya Shah · they can answer"). A hook's ask, a
  permission prompt or a plan, is shared to be seen only. Each change is sent as it is made, through
  the host's sign-in-again where it needs a recent sign-in, and reads `/groups` and `/people` as it
  goes, so a group or a person removed meanwhile is dropped rather than refused; it sends no
  `people` where no one is chosen. A closed shared ask names whom it was shared with.
- An ask shared with the person to see and ask back lists under Waiting on others, after Your turn
  and in the rail, with whose agent asked and whose answer it waits for ("{owner}'s agent", "Waiting
  for {owner}", or "Blocking"). It never counts in the tab's title, notifies or opens by itself.
  When its owner stops sharing an ask that is open, the view moves on as after a reply, to the next
  ask or the list; "This thread is gone" is kept for a link to an ask the inbox never held.
- Someone an ask is shared with gets a dock of their own: where they can ask back, "Ask {owner}'s
  agent a question" with Ask back as the main move; on a hook's ask, one line, "Only {owner} can
  answer this." Its header says "Waiting for {owner}" where the owner reads "Waiting for your
  answer", and keeps "Blocking: …".
- `needsMe(ask, now)` is what Your turn, the title's count, notifications and the ask that opens by
  itself go by: the person's move, and theirs to decide by the `permissions` the server stamps on
  the ask, so an ask shared with them to see only never counts.
- `InboxProvider` takes a host's `signInAgain` (a `SignInAgain`), which the inbox runs its changes
  through where the server may want a recent sign-in; `useSignInAgainPort()` is the one in hand. The
  app hands over its own.
- The app's Groups pages: `groupsPages(base)` mounts a workspace's groups and each group's page, and
  `groupsMenuItem` leads there. Owners and admins make, rename and remove groups and choose who is
  in them; anyone else only reads. `GroupsPage` and `GroupPage` are the framed pages, and
  `GroupsList` and `GroupDetail` the same with no page or h1 of their own, for a deployment's page
  to hold. `AddPeople`, `pageOf` and `matches` are exported too. They read the inbox's groups and
  people (`groupsAtom`, `peopleAtom`), and every change reads the groups again (`useGroupsAgain`),
  so New group opens the group it made and the list never shows one from before a change. A member
  `/people` doesn't list shows as having left; a failed read says so in one line and offers no
  change that hangs on it.
- `Page`'s `title` is optional, for a page whose content heads itself, and `Page` draws whatever
  children are passed, `null` too, ending at its description only where none are. `Row` takes
  `roomy`, for taller rows, and `oneLine`, which keeps what can be done on the row's line however
  narrow, cutting a long name short: a group's people and the Groups list keep Remove and the way in
  beside each name on a phone.
- While Loopback says its core is on its way (`core.retry_later`), whoami is asked again for as long
  as the page holds it, as long after each refusal as its `Retry-After` asks (the client's
  `retryAfter`), never sooner than half a second, and with none, backing off to at most 10 seconds
  apart. The inbox opens as soon as it answers, where it gave up after about fifteen seconds and said
  it couldn't say who you are.
- Snooze goes back to the inbox's home once Loopback has the snooze, from the menu, the phone's sheet or a picked date and time alike, as the phone's way back goes: on a phone the list; on a wide screen the list, with whatever else needs the person opened by itself, or All done. The ask that had opened by itself is let go, and the ask just snoozed never opens there by itself, even before the feed hears of the snooze. A snooze that fails leaves the person on the ask, saying why, and Unsnooze leaves them where they are. Archive does the same, and an ask just replied to never opens by itself again before the feed hears of the reply.
- A note in an update's box is never dropped unasked when its agent stops following it: the box stays, holding the note, for the rest of the visit even if emptied, with Ask back greyed out and "No agent is following this update now." beside it. Got it, or ⌘↵, then asks first in the dock's row, "Discard your note" in red beside Cancel (Escape), and only Discard your note sends the read and lets the note go; ⌘↵ presses nothing while it asks. Dismiss goes at once, as on every ask, and a phone has the same moves and step. With no note there is no box, as before, and while an agent follows nothing changes.
- Paused asks, as at a plan's limit, whose the feeds say are (`InboxState.paused`). Asks read and are searched as ever, but offer no snooze or archive, and nothing says an agent waits, or is orange: not the open ask, a row, the rail or search's results. Every dock's box and moves, on every kind, give way to a line saying until when. `Inbox`'s `walled` (`Walled`, `{ line, onSubscribe? }`) and the app's `Extensions.useWalled(workspace)` are a host's own words for the person's, and, with `onSubscribe`, a Subscribe button. ⌘↵ presses nothing, and a question's choices and the boxes under them can't be picked or written in. Drafts, picks, ticks and a review's comments are kept, and the dock comes back with them once the asks carry on, with nothing to reload. The playground pauses with `?walled` or `?walled=member`.
- Approve sends the replies drafted on a review's or a plan's comments with it, each on its comment; it was refused while one had words. Every comment is done with an approval.
- Anything the agent wrote in a review or a plan takes a comment, as its content does: its title, its summary, and each of the agent's answers in its thread, by the words selected or, from the keyboard, the whole of it. Words of a title, a summary and an answer are underlined as a block's are, a title's by the same rule as markdown's (`marking`), read as plain text; a comment on title words the title no longer holds is drawn under it, underlining nothing. A comment from an earlier round on the whole title or the whole summary sits on it only while it reads as it did, as one on lines sits only while its part is as it was (`promptAt`); once the agent rewrote it, the comment is listed under its round. A drafted one is kept on the new round on the same terms. A triple-clicked title, summary paragraph or last paragraph of a part, or a list item or cell with a comment drawn under its words, offers Comment on the whole of its words: Chrome ends such a selection at the start of what follows, outside the part, which offered nothing; a selection that takes words past the passage still offers nothing. Side and a phone's sheet list them as the review reads, its thread last, and a closed review draws those on its answers after the rest. A draft on a title or a summary goes once its words are gone from a new version, and one on an answer never does.
- Pictures: `WorkspaceTile` and `Avatar` take a `picture` address, drawn over the letter or initials, which show while it loads and if it can't, with an `xl` tile (72px) and an `lg` avatar (56px) heading a workspace's settings and a person's account. `PictureControl`, from the app, changes one: the tile (`kind: "workspace"`) or the avatar (`kind: "person"`), Upload picture while there's none, else Change picture and Remove, and under them what a picture may be (on a phone, that it can be a photo), or in its place the refusal of the last change. At a desk the face is centred on the buttons and that line together, 16px from the buttons for a person and 20px for a workspace; on a phone it is centred on the buttons, 16px from them, with the line under both. The host heads it with its own `Section` or row and makes the change through its own routes, as `upload(file)` and `remove()`, which reject with an `Error` whose message the control says as it is; `disabled` holds both buttons while something else on the page is under way.
- `AccountPage`, from the app, is the person's account as every deployment draws it (board 5): "Your account", who is signed in, and "You" with their Picture, Name and Email rows, each changed through a port the deployment gives (`picture`, `rename`, `changeEmail`) and drawn as it is without one, then the deployment's own sections and its `footer`. `about` says who sees their name and picture, hosted's words where it isn't given. A person with no `name` has no Name row, and the figure for a face where they have no picture. `Failed` and `Done`, what a change was refused with and that it went through, are the app's too. `Page`'s `description` takes `undefined` for none.
- The account menu's button is named by the person's name alone, `Account: Sam Rivera`, as the boards draw it; their email no longer follows the name in it.
