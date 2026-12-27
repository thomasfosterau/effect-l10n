# 0020. A project time zone, which a request or page can override

- **Status:** Accepted
- **Date:** 2026-12-27

## Context

A date or time placeholder without a `timeZone` option formats in the host's zone. A server in UTC and a browser in Melbourne can then render different text for the same instant, so the page changes on hydration or keeps a date that is wrong for the reader. Setting the option on every placeholder avoids it, but nothing reports one that is missed.

Options considered: one fixed zone in the config, which makes server and client agree but shows many readers the wrong local time; a zone per request only, which leaves a project that wants one zone to set it at every entry point; and both.

## Decision

- The config takes `timeZone`, an IANA zone name. An offset such as `+10:00` is rejected, because older browsers and Foundation don't take one as a zone.
- The zone of a placeholder is its own `timeZone` option, then the zone set for the request or page, then the config's, then the host's. With neither of the middle two, output is what it was.
- On the web the request's zone travels with its locale in the middleware's context, so concurrent requests can't see each other's. On Apple it is a task-local value, as the localization is.
- A zone from a request is untrusted: one `Intl` doesn't know is ignored, and one it knows is used under `Intl`'s own spelling, so the formatter cache holds one entry a zone and not one a spelling.
- A date/time literal without an offset is a time on the clock of the request's, page's or config's zone. Read as the host's time, it would name a different instant on each host. A time the clock shows twice is the first; one it skips is moved on by the length of the gap, as `Temporal`'s `compatible` does.
- `timeZone=input` ignores all of these.

## Consequences

- With a zone set, output no longer depends on where the code runs.
- An app that shows each reader their own zone still has to learn it, usually from a cookie the page writes, and to tell the page which zone the server used.
- Setting the page's zone doesn't render anything again.
