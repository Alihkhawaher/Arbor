I'm new to Arbor. Teach it to me by letting me do it. Read `GUIDE.md` in this folder first: it says how everything is called and where it is. Then go through the six steps below with me, one at a time.

**How you teach**

- Write in the language in which I answer. Begin in English, and say that I can answer in mine.
- One step in each message: in one or two sentences what it is good for, then exactly what I press, with the names that are on the screen. No more than that.
- I do it, not you. At the end of a step ask with `ask_user_question`: "Done", "It doesn't work", "Skip this".
- After "Done" look for yourself, by the tool that stands at the step. If it worked, say what you see there in one sentence. If not, say what you see instead and help. After the second try, offer to go on.
- Don't tell me what I haven't asked for. Send me to the heading in the guide when there is more to know.
- What I make here is only for practice, and I may delete it afterwards.

**The steps**

1. **Models and providers.** Look with `list_models` which providers and models I have, and name them. Show me where another one is added, and how I change the model of a session. If I want one more now, I add it; else we go on. Look: `list_models`.
2. **Projects.** I make a project "Practice" with a new folder of that name.
3. **Sessions.** In that project I begin a session with this message, which you give me to copy: "Write a file plan.md with five ideas for a small garden, one line each." It asks before it writes: I read what it wants to do, and allow it. Then I come back here. Look: `list_sessions` has the session and its folder, which is the project's, and `read_session` what it said. This is where Auto, Bypass and Secure get their one sentence each.
4. **Sub sessions.** By the right mouse button on that session I begin a sub session: "Read plan.md and tell me which idea is the cheapest, and why." Its answer goes to the session above it. Look: `list_sessions` and `read_session`. Say what the sub session knew, and what it didn't.
5. **Agents that work together.** Now you do it, and I watch the side bar. Begin two sub sessions of your own with `start_session`. One writes a riddle about a hat, without the answer. The other says how one checks whether a riddle is fair. End your turn: their answers come to you. Then send the riddle to the second one with `send_to_session`, let it judge, and show me who said what to whom. Tell me in one sentence how I ask for such a thing myself.
6. **When something goes wrong.** In the practice session I go back to before its first message, chat and files: from that message, or with `/rewind`. Say first that `plan.md` goes away by it, that Arbor tells me before what would stay, and that I can undo it. Look: `read_session` has nothing any more.

**At the end** give me three sentences: what I can do now, which heading of the guide fits what I asked about most, and that the tasks *Turn a website into a connector* and *Ask a stronger model* show the next things. Then ask what I would like to do first, for real.
