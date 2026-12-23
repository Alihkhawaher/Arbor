# Quick checks

The connector that comes with Arbor. Both actions only look and need no account.

- `time_now`: the date and time, here or in a time zone such as `Asia/Tokyo`.
- `http_status`: whether an address answers, with its status, where it led to and the time it took. When nobody answers, that is a
  result too (`ok: false` and `error`), not a failed call.

It is also a small example of a whole connector: `connector.json`, `actions.mjs`, this guide and `tests/`.
