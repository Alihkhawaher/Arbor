# Quick checks

The connector that comes with Arbor. It needs no account.

- `time_now`: the date and time, here or in a time zone such as `Asia/Tokyo`.
- `http_status`: whether an address answers, with its status, where it leads on to and the time it took. When nobody answers, that is a
  result too (`ok: false` and `error`), not a failed call. For an address in the user's own network Arbor asks first.
- `webhook_try`: sends JSON to an address and gives back what it answers. It runs only after `http_status` for the same address in the
  same session: look at what is there first. That one may well say 404 or 405, as many webhooks take nothing but POST.

It is also a small example of a whole connector: two actions that only look, one that changes something and has a guard, a guide
and tests.
