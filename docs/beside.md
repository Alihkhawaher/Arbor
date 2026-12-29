# Beside the work

## The browser

The installed Chrome, Edge or Chromium, run for Arbor alone: without a window, with a profile of its own, so the user's own sign-ins
are not in it. Its page is drawn in a tab of Arbor's, where the user sees what the model does and can click and type as well.

- **Tools:** `browser_open`, `browser_act` (fill, click, type, press, select, scroll and so on), `browser_read` (text, screenshot,
  console, requests), `browser_run` (JavaScript), `browser_storage` (cookies and storage), `browser_ads` (what is left out). What the model reads has numbers for all
  it can use, and each answer ends with what went wrong since the last look: errors in the console, requests that failed.
- **Beside a chat** the user opens a page for its session: the model hears of it once, and goes on with that page as with one it opened itself.
- **`show_visual` shows a page to the user**, a web page or an HTML file, as a picture in the chat with a caption. It is drawn in a window of
  1280 × 800 that no list shows and that closes at once, with the sign-ins of the browser's other tabs; a file has what lies beside it. A press
  opens the page itself in a tab. The model gets its title and its address, and on a page of this computer what went wrong. A page asks
  nothing, a file outside of the project asks as reading it does. In Secure it is a page of the internet, without sign-ins. The model's own open
  page stays as it is. In the terminal the caption and the address stand in the row.
- **The user's hand comes first:** their first click, key or address on a page takes it, and counts at once. The model's next deed there waits, as
  long as it takes, and goes on by itself four seconds after the last click or key, twenty when the user is in a field that has text in it, and at
  once when they send the session a message. It is told that something was changed there. To move the mouse or to scroll is only looking,
  and what the model only reads doesn't wait. The user's stop ends the wait.
- **Asking:** the user's own pages (`localhost`, a file of the project) are used without a question. On the pages of others, using
  one in the user's name asks once for each place, and so does sending something; buying asks each time. In Bypass only buying asks. What a button
  does is judged by what it is and what stands on it. Loading a page again that came by a form would send the form once more, so it
  asks as the form did and is refused in Plan. Back and forward send nothing: they show what the browser kept.
- **Whose a page is:** a page without an address of its own (`about:blank`, a frame or window that a page wrote itself) is of the site
  that made it, as the browser itself says. Where it doesn't say (`data:`, a frame in a sandbox), it counts as a strange site, also in the
  user's own page, and no yes to it lasts. If the page goes elsewhere between the question and the click, nothing is done.
- **Where a press lands:** a click reaches only what was judged, in its own frame. What lies over it counts as covering it, however faint
  it is, and the browser itself is asked through all frames. While the model presses, every frame stops what wasn't meant for it, before
  the page hears of it: also a frame that comes between the look and the press or before the second press of a double click, and one whose
  page is busy and sees the press only later. A button or link of its own inside of what was meant isn't pressed in its place. Keys go only
  to the field that was meant, or on to another one of the same frame when the page itself leads there after a letter, as with a code.
  When something else takes the focus away, typing stops after the letter that caused it. The model hears why. Before Enter it
  is judged once more what that does where the letters have led: if it does more than was asked for, it isn't pressed. One gap is left: a frame
  that takes the focus and writes itself anew at the same moment may hear one letter, or a long text that was meant for an editor.
  The user's own clicks and keys go on as they are.
- **A page that hangs**, with a script that never ends, gives no answer for five seconds as another address is opened, on Back or as it is
  loaded again. Then Arbor ends it first: the next one comes in the same place, and the sign-ins stay. The model hears of it.
- **No page is heard** until the user turns its sound on, with a toggle for each page. It holds until the page closes, wherever that goes meanwhile; a window
  that it opens begins silent. Each tab is muted by the browser itself before the page's first line runs, speech included. For that Arbor
  gives its browser a tiny extension of its own, a name and an empty page without any right (`src/extras/browser/sound.ts`), written anew at each
  start. In a private page, and in a browser that doesn't take the extension, nothing can be muted page by page: there all stays silent, and there is no toggle.
- **Ads are left out** on the sites of others: what a page wants from the large networks for ads and for watching visitors isn't fetched,
  so pages come faster and the model doesn't read the ads. The list, `src/extras/browser/ads.txt`, is short and written by
  hand: smaller networks get through, and so does what a worker shared by several tabs asks for. Never touched are pages of this computer
  and of the user's own network, a network's own site, Google's tools for advertisers, and a page that a click
  on an ad leads to. The model hears of it once for each site, and the list of requests says "left out (ad)". Settings, "Browser": a
  switch, and the sites that keep their ads.
  - **Site by site:** the page *Browser* says how much was left out of the page that is open, by network. *Let in* loads it anew with everything, own
    rules included, and counts for the site from then on; the same way back. Of a private page it holds until that closes and is written down nowhere.
  - **Own rules** come before the list, and count on the user's own pages too. They have the writing of ad blockers' lists: `||ads.example^`
    leaves an address out, `@@||cdn.example^` lets one through, `shop.example##.banner` hides a place on a page, `shop.example#@#.banner` shows it again.
    After a `$` may stand the kind (`script`, `image`, `xhr`, `frame` and so on), `third-party`, and `domain=`. What can't be read, or would be nearly every
    address, is refused with the reason. They stand in `~/.arbor/extras/browser/rules.txt`, over each who added it, when and on which site; the file may be edited by hand.
  - **With Arbor's Windows app** on the same computer, 0.1.26 or later, that decides, by its lists of many thousand rules, so both Arbors leave out and hide the
    same. Arbor starts it without a window beside its browser, and it ends with the browser. It knows more: which windows are ads, and what a page gets in
    place of a script that it wouldn't work without. The sites with ads and the own rules are then one set for both: at the first time each gets what
    the other has, and later what is changed in one counts in the other from the next page on. As they were before stands in
    `before-windows-app.txt`, beside the rules. A site let in on a private page is told to nobody. A rule that the app can't follow stays here, without effect while it is there.
  - **Nothing waits for it:** pages load before it is there, and what it doesn't answer in a quarter of a second is decided by the short list. One that says nothing at all
    isn't asked for half a minute, and then only once it has spoken again; while it writes a rule or a site down, only until that is done. When it is silent, ends or is taken off the computer, on a Mac and on Linux, the short list
    counts, with the sites and own rules as they were last.
  - **The model** does all of this as well, with `browser_ads` and without a question. The user sees each rule and whose it is, and the history has it.
- **Files of another computer** (`\\server\...`) ask each time, but in Bypass, as a look at them may send the user's sign-in there. What
  a page wants from there by itself is not fetched, unless a page of that computer was opened, with the user's yes or in Bypass.
- **Downloads** are in `~/.arbor/extras/browser/downloads`, those of a session in a folder with its id, 100 MB each at most. They go
  when the session is deleted. What the user downloads in a page of their own stays.
- **Secrets:** passwords, session cookies and keys are hidden from what the model reads and from the memory. A password that is
  typed into a page is shown nowhere.
- **A site's key for a connector:** with `keep` a header that a request sent, or a cookie, goes into the vault as `connectors/<connector>/<name>`. The
  model names the request and the header, and neither it nor the chat gets the value. On the pages of others it asks, but in Bypass;
  to put it in place of another value asks there too, as the old one is gone for good. In Plan and Secure it is refused.
- **Signing in from the vault:** when the page shows a sign-in form, the model reads which entries of the vault are for this site: their
  names and labels, never a value. With `fill` Arbor fills in the user name and the password, or the one of them that the page asks for, and
  sends the form in the same step. That needs no yes, also not in a schedule, as the vault is there for it, unless
  the entry's switch "Ask me each time" is on. Then the vault asks, and if the form is another one after your yes, nothing is filled in.
  In Plan it is refused.
  - **Where:** only on the origin that the entry was made for, as the browser itself names it, and in a frame only when that is of the
    page's own site. A form for a new password, with several fields for one, gets nothing.
  - **What asks all the same:** a form that sends to another origin, once in a session; one whose button says more than a sign-in, such as
    "Delete my account", or one with a password alone whose button Arbor doesn't know, as anything else that is sent; and buying, each time.
  - **Who gets the password:** the site. It is cut out of all that the model reads, the requests and errors among it, and the user name
    out of the field and the requests. If the page still shows the field afterwards, it is emptied. A script of the model's and a
    password of the vault are never on the same page: whichever comes second waits until the page is loaded again. What the site itself
    shows once it has signed the user in, the name among it, the model reads as on any page.
- **Paying with a card of the vault:** when the page shows a payment form, the model reads which cards there are, by their names. With `fill`
  and such a name Arbor fills in the number, the name on the card, the date and the code, as far as the form asks and the vault has them.
  **It sends nothing.** Sending is the model's next click, and that asks as buying does, each time and in Bypass too, whatever is written on
  the button. In Plan and Secure it is refused.
  - **The question comes first:** the vault asks you before each filling in, with the card's last four digits and the site, as long as the
    card's switch "Ask me each time" is on. A form that sends to another origin is asked about besides, once in a session; in Bypass only where the vault doesn't ask.
  - **Where:** in a form of the page's own site. Many shops have the fields for the card in a frame of a payment service: there nothing
    is filled in, and you type it in by hand on the page *Browser*. So it is with four fields for one number, and with any field that
    doesn't take what the vault has: then all stay as they were.
  - **What the model has of it:** that the fields are filled in. The number is cut out of all that it reads, also when the page writes it in
    groups. Until the page is left or loaded again there is no picture of it, no script of the model's runs there, what stands in the
    fields can't be copied, and what the page sends stands in the list of requests without its content.
  - **Who gets it:** the site, as soon as it is filled in, as when you type.
- **A sign-in that you type into a page** is offered for the vault, in a line over the page *Browser*: *Keep*, *Not now* or *Never for this
  site*, which the settings keep as a list. For another password than the vault has, *Update*. It comes only when your own hand wrote the
  password, on the page's own site, and the page asks for none any more some seconds after it was sent. What the model types is never
  offered, and it hears nothing of the offer. Until you answer, the password is only in the program's memory, and it is gone with the page.
- **From the chat to the page:** a press on what a browser's step was about shows the page this session works on, on Arbor's page
  *Browser*. While the session works or waits for you, a line above the message box leads there as well.
- **Beside the chat:** the globe above a chat opens the browser beside it, in VS Code as a tab at its side, in `arbor web` on the same page. It
  shows the page of this session; an address typed there opens one for it. As it is the session's own, the agent looks at it without a question.
- **The bar over the page** has a toggle for its sound, a shield with the number of what was left out, by network, and the press that lets it in for this site,
  and a line that says whose page it is and who is at work on it.
- **In Secure a page is private** ("Incognito" stands above it). Each session has a context of its own there: none of the cookies, sign-ins and storage of the
  other pages, nothing of it on the disk, no downloads, nothing in the session memory. It is gone when the page closes, and the page closes when the user
  switches the session to Secure or back, or its browser off. Screenshots that the model takes stay with the chat. It leads to the internet only: all that a page asks for,
  also through redirects, frames, workers and sockets, goes through a small proxy of Arbor's (`src/extras/browser/way.ts`), which looks up each name itself and connects to nothing on
  this computer or in its network. Files aren't opened either. Behind a company's proxy such a page may find no way out.
- Each session has a page of its own, sixteen at most at the same time. The browser starts with the first one and ends with the
  last. It can't outlive Arbor, not even after a crash: it is driven through a pipe and ends when that closes. No other program can
  reach it.

## Session memory

What was said and done in every session, in one file on this computer (SQLite), to be searched by the user and the model. It can be
switched off.

- **What is in it:** messages, answers, steps, the browser's requests (the newest 20,000). Long texts are clipped. Of a file that
  was read only its name is kept, as it may hold a secret. Thinking and pictures are not kept.
- **Searching** finds parts of words, in any language. Accents, the forms of Arabic letters and upper or lower case make no
  difference. An entry is found when it has all the words. By project, by session, by days and by kind.
- **For the model:** `memory_search` and `memory_read`. It is told to look there before it asks the user to say something again.
  What it finds goes to its provider, like the rest of a chat.
- Turns are written at their end, behind everybody's back. What was missed by a crash is added later. A broken
  file stays, and a new one takes over all that can still be read.
- **While it is switched off nothing is written,** no ids and times either, and what was said then never gets in. For that the file gets the
  time at which it was switched on again; a chat from before that isn't read any more. One exception: when the user has a session
  forgotten, its id and the time stay, so that it doesn't come back from its chat.
- **What the memory of an Arbor before version 5 has of deleted sessions** doesn't come over by itself (the owner, 2026-12-23). The memory's
  page says how much there is, with a button that brings it over at any time. The old file is only read.

## Timers

`continue_later` wakes a session with a note that the model writes to itself: in some minutes, at a time, again and again, or as
soon as a command, a file or an address says something else than now. So a model ends its turn instead of waiting in it.

- A timer outlives the program. When Arbor was closed, what was missed goes off once at the next start.
- The plain terminal (`arbor`) lets only the timers of sessions go off that had a turn in it, as nobody would see the others there. Those
  wait for VS Code or `arbor web`.
- A command that is asked again and again asks the user first, but in Bypass, as it runs while nobody looks. Watching ends after a
  day unless the model says otherwise.
- Ten for each session, thirty days ahead at most. They stand under their session in the list and can be stopped there.
- **Only what Arbor wrote goes off.** Any program can put a file into Arbor's folder, so each timer has a seal of the vault in it, over its
  session, its note, what it watches and how often. One without a seal that fits **waits**: it runs nothing and wakes nobody. It stands
  under its session with the reason and all that it would do, and only the user can allow it or take it away; the line over the message box
  says that it waits. The yes is for what was shown,
  also when the file says something else by then, and the note comes to the session as words from elsewhere, not as the user's or its own.

## Schedules

A schedule begins a **new session** at its times, with a message that the user wrote. It has a project or a folder, and a model, thinking and
mode if the user chose them. The session is named after the schedule and the day, it is always in Auto, and what it asks waits for the user.
As the words are the user's own, what they allowed for good counts in it.

- **When:** by this computer's clock, once at a time, or by the five fields of cron: minute, hour, day of the month, month, day of the
  week. There are `*`, numbers, lists, ranges, steps, and the names of days and months in English. When a day of the month and a day of
  the week are both given, one of them is enough, as in cron; when one of the two begins with `*`, both must fit. What never comes, such
  as 30 February, is refused. Everywhere it stands in words: "Monday to Friday at 08:00".
- **The clocks change:** what falls into the hour that is left out comes an hour later. In the hour that comes twice it goes off only the
  first time, so one that runs every ten minutes rests for an hour in that night.
- **Only while an Arbor runs that stays:** VS Code or `arbor web`, not `arbor -p` and not the plain terminal. What was missed goes off once, 5 seconds after the next start
  or when the computer wakes, and its message says for when it was. One that is new, was off, or got other times has missed nothing.
- **One time, one session,** however many programs run: for each time a file is made, which only one program can do, and then the session begins.
  If Arbor ends just between the two, this time is left out: better none than two. The page says so.
- **Passed over** is a time at which the session of the last time still works or waits for the user, or a sub session of it does. A command or
  a timer that it left running doesn't count.
- **It fails** without a model or a folder, or when its time can't be noted on the disk; then it is tried again every half a minute. The reason stands on the page and behind the bell. It stays on for its next time, however often it fails: nothing but the user, or the
  model with their yes, switches it off. One for a single time is off after that time, whatever came of it.
- **The clock is put back:** a time that was done isn't done again. Only when the clock was more than a day ahead does it begin anew from now.
- **By hand** it begins at once, also when it is off, and its times stay as they are.
- **Only what the user saved begins,** by a seal as with the timers, over all but the time from which on it counts. One that another program
  wrote or changed **waits**: it is off, stands on the page with the reason and all that it would begin, and can't be run by hand either. To
  allow it is to save it as it stands there. The model can't do that, only remove it.
- **The vault can't be opened:** then no timer and no schedule goes off, and each says so where it is listed. Without the vault nobody can tell
  the user's own from a planted one, and breaking the vault would else be the way around the seals. Arbor tries again every half a minute,
  and what was missed goes off then, once.
- **What the seals don't hold:** timers and schedules from before there were seals count as they lie there at the first start,
  if there was a vault already. In a new or emptied vault nothing is from before, so there they wait once for the user. An older
  file of Arbor's own that is put back counts again.
- **For the model:** `schedule` lists, makes, changes and removes them. Everything but the list asks each time, but in Bypass, and is refused in
  Plan. The question shows the whole message, the times in words, the folder and the model, and says so when words from elsewhere are in the turn.
  One that the user switched off stays off until a question says that it is switched on.

## The bell

What happened while the user looked at something else. Behind the bell stands what is still open, and on a page of its own all that was, by day, the newest
5,000. It is kept over a restart, for all windows together, in `~/.arbor/extras/notices.jsonl`.

- **What it tells of:** a schedule that failed, a session that finished, failed, or waits for an answer, and a new version of Arbor. Of a sub
  session only that it waits. `arbor -p` and the plain terminal tell nothing, as the user sees there what comes of it.
- **The same again is the same row,** with how often and since when: one for each schedule that fails, also when its sessions break off, with the last
  reason; and one for the good ends of each schedule.
- **Open until it is dealt with:** a question until it is answered, a session's end until the user looks at the session or it goes on, a
  schedule until it runs well, is saved or removed. The number at the bell is of the open rows that nobody has seen.
- **To find something:** words, the kind, the project, what is new, and from when on.
- A deleted session takes its rows along.

## Files

The page *Files* is an explorer as people know it: the folders as a tree (the projects, the user's own folders, the drives), what is in one
as a list with its date, kind and size, the way there to press or to type, and a search by name in the folder and below it.

- **What a file is** is seen by the colour and the shape of its icon. Folders come first; a press on a column orders by it, a second one turns it
  round. Hidden files and those left out of git are quieter.
- **Git's marks** stand beside the name: M changed, A new and known to git, U new and not known to it, a dot on a folder with one of these in it.
- **What can be done:** open, new folder, new file, rename, cut, copy, paste, to the recycle bin, copy the path, show in the system's own
  explorer, and start a session there. By the right mouse button, the buttons above, and the keys of any explorer: Enter, F2, Delete,
  Ctrl C, X, V and A, Alt with the arrows, Backspace, F5, Ctrl L for the address, Ctrl F for the search. Several are chosen with Ctrl and Shift.
  They do the same in VS Code, whatever it has them for itself. In a text field the keys do what they always do.
- **Nothing is written over and nothing is deleted for good.** So the recycle bin asks nothing, and a line says what went there. What couldn't be moved
  stays as it was, and the page says why.
- **Cut and copy** hold here only: files that were copied in another program can't be pasted, nor the other way.
- **It is looked at again** after each of these, when a session's turn ends, and when the user comes back to the page. Nobody watches a folder.

## History

The page *History* has what was done in all sessions, the newest first: files changed, commands run, what left this computer, what changed in skills, rules,
connectors, servers, memory, schedules and settings. What only reads isn't in it. What it knows, and what can be brought back: [sessions.md](sessions.md).

- **To find something:** words, one filter for the kind of change, commands, or what left this computer, one for who did it (the sessions, or the user on
  Arbor's pages), and one for the project.
- **A line** says when, what, where something was sent, how many lines came and went, and who let it: the user just then, an earlier "Don't ask again", a
  setting, or Bypass. Nothing stands there when nobody had to be asked.
- **Opened,** it shows the changes, each with before and after, and *Bring it back* where that can be done; else it says why it can't. Bringing back is a line of its own,
  which can be brought back in turn. *Show it in its session* leads to the step in the chat.
- **Signs that nobody sees** stand there by their number, as the lines have words of commands and models.
- **Forget** takes the lines of one session, or all, for good. Files, sessions and what was changed stay.
