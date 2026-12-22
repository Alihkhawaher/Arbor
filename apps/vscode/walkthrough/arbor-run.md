# Run it

**Run the Example** starts a session in the project with one message. Watch it:

1. **The browser pane** opens beside the chat with the shop. The session adds a hat, reads the error the page throws,
   fixes `app.js` and checks the cart again. You can click in the pane too.
2. **A second session** opens in its own tab, listed under the first: a reviewer, on another model if you have one.
   It reads the fix and **sends its verdict back** with `send_to_session`.
3. The first session picks the verdict up by itself, asks the bundled *quick-checks* connector for the time, and
   tells you what happened.

Each run starts from a fresh copy; the one before is kept aside. Later, ask any session "what did the example fix?":
it finds the answer in the session memory.
