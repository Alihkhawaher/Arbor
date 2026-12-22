# Open the example

The example is a made-up hat shop: one page and a small script, with two bugs in its cart.

**Open the Example** copies it into Arbor's own storage, adds the project *Arbor example* to the Sessions view, and
shows its README. Your own folders are not touched.

The project comes with two recorded tasks to open before any model runs:

- **Fix the made-up hat shop**: the task opens the shop in the browser pane, finds both bugs, fixes them and starts
  a reviewer task on another model.
- **Review a fix**, under it: the reviewer reads the fix and sends its verdict back with `send_to_session`. The
  first task picks up the message and finishes.

They are recordings: no model ran them, and opening them costs nothing.
