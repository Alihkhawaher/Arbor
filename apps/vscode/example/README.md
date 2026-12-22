# Arbor's example

A made-up hat shop (`shop/index.html`, `shop/app.js`) with two bugs in its cart. *Run the example* (in the
walkthrough *Try Arbor's example*, or the command **Arbor: Run the Example**) starts a session here that shows what
Arbor adds to Cline:

1. **The browser pane.** The session opens the shop in a real browser beside the chat, adds a hat to the cart, sees
   the error the page throws, fixes `app.js`, reloads and checks the cart. You can click in the pane too.
2. **Sessions that start and message each other.** It starts a second session with `start_session`, on another
   provider or model if you have one set up, to review the fix. The reviewer works in its own tab and sends its
   verdict back with `send_to_session`; the first session picks it up and answers you.
3. **Connectors.** It asks the bundled *quick-checks* connector for the time, and could write a connector of its own.
4. **Session memory.** Ask a later session "what did the example fix?": it finds it with `memory_search`.
5. **The vault.** A connector that needs an API key asks you for it in a password box; it is kept encrypted, and
   each use is logged (**Arbor: Manage the Vault**, **Arbor: Show the Vault's Log**).

The project *Arbor example* also holds two recorded tasks, a run like this one with its reviewer sub task, to open
before any model runs. They are recordings: no model ran them.

This folder is a copy, and each run starts from a fresh one; the earlier copy is kept aside.
