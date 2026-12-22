# Quick checks

Arbor's example connector. Both actions only look, so they go through `connectors_read`.

- `time_now {timezone?}`: the date and time now. `timezone` is an IANA name (`Asia/Tokyo`, `America/New_York`);
  without it, this computer's zone.
- `http_status {url, method?, timeout_seconds?}`: does the address answer? Returns the status, `ok`, the final
  address after redirects, the content type and the time it took. A failure to connect comes back as `ok: false`
  with the reason, not as an error.

It is also the model for new connectors: `connector.json`, `actions.mjs`, this guide and `tests/`.
