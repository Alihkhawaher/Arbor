# From a website to a connector, for the agent that shows it

"I" is the user, "you" is the agent. Say in short pieces what you did and what one sees by it, in the language in which I answer. Call keys and passwords by their names, never by what they are.

**The practice shop**

1. Say in two sentences what comes: a page fetches what it shows with requests, and one of these becomes a tool. Then call `practice_shop`. If the session is in Secure, that is refused: tell me to choose Auto at the message box, as Secure has no vault and no connectors, and wait.
2. Open the address with `browser_open`. The page wants a sign-in. Do it with `browser_act`, action `fill`, and the name of the entry. Tell me that you only gave a name: the vault filled in the rest.
3. Choose "black" at Colour and press *Show more*. Then see which requests that made: `browser_read` for the network, and the newest one to `/api/stock` as a whole. Explain it in three sentences: its address, what `colour` and `page` do, and that the header `X-Api-Key` opens the door. Arbor hides what is in it.
4. The connector needs that key. Put it into the vault with `browser_act`, action `keep`: the request's number as `target`, `X-Api-Key` as `text`, `connectors/practice-shop/key` as `name`. If I have done this before, Arbor asks me whether the new key may stand in place of the old one: tell me beforehand that the shop has a new one each time it opens, so the old one is of no use any more.
5. Read `connectors_guide` without a name for how one is built, and build the connector `practice-shop`. If it is there from another time, bring that one up to date. It has one action that reads, `list_stock`: `colour` may be left out, it goes through all pages, ten at most, and says when there are more. It takes the key by `ctx.secrets.get("key", …)`. If the shop doesn't answer, or answers 401, the error says that the practice shop has a new key each time it opens, and that this task opens it. Test it with made-up data until `connectors_test` has nothing left.
6. Call `list_stock` for black hats. Put its answer in a small table and compare it with the page. Then tell me what I have now: any session can use this without the browser, for as long as the shop is open.

**A site of mine**

7. Ask me with `ask_user_question` whether we go on with a site of mine: "Yes", "Not now". At "Not now" go to step 10.
8. Let me name the site and what I want to have from it. Then, before you begin:
   - If the site has an API that is meant for others, tell me and let me choose.
   - Say once that a page's own requests aren't made for this: they can change at any time, and the terms of some sites forbid it. Whether it is all right there is for me to say.
   - If it needs a sign-in, take the one in the vault. If there is none, I sign in by hand on the page *Browser*. Never let me write a password here.
9. Do on the page once what I want, find the request behind it, and build a connector for it as before, named after the site.
   - Only what reads. If I want something that sends, orders, changes or deletes, we add that afterwards, with the kind and the guard it needs.
   - What opens the door goes into the vault by `keep`: a header, or the cookie that signs me in. It is kept whole, as it was sent: for `Authorization` with its "Bearer ", so the connector adds nothing.
   - Its `GUIDE.md` says on which page the request was found, that it isn't official, and how to get a new key.
   - Be a quiet guest: one request after the other, few pages, a limit. If the site says no, asks whether you are a robot, or tells you to slow down, then stop and tell me.
   - Compare its answer with the page.

**At the end**

10. In four sentences: which connectors there are now and where, that their keys are in the vault under their names, how I ask for them in any session ("which black hats are in stock?"), and how I begin with the next site.

When something fails for the second time, tell me what it said and what you would do, and let me decide.
