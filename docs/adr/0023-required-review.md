# 0023. A project or message can require a person's review

- **Status:** Accepted
- **Date:** 2026-12-27

## Context

A machine draft is written with state `new` ([0018](0018-machine-translation.md)), but the build treated `new` like any other state, so nothing stopped unreviewed text from shipping. A review could be recorded only from code.

The requirement could cover only machine drafts, which have an `origin`, or every new translation. The owner chose every new translation, so that nothing ships unreviewed. That includes a bare string in a JSON file, which records no state and was read as `translated`.

## Decision

**`requiresReview` is opt-in**, in the config for every message or on one message, whose own value wins. Without it nothing changes.

**`unreviewed-translation`, an error, is reported for a translation nobody has vouched for**: one whose state is `new` or `stale`, or that has no recorded state. The loader still gives a bare string the state `translated`, so that `translate` never overwrites it, and marks it with `assumedState`. A state someone wrote down, `translated` included, is taken at its word.

**`effect-l10n review` records a review**, and must be told who made it and which translations it covers. It takes the text as it is, so it also records the current `sourceHash` and `contextHash`. A translation with an error can't be reviewed.

## Consequences

- Recording a review of a bare string turns it into an object in its file.
- A reviewed translation whose source then changes is `stale-translation`, a warning, and not unreviewed. A project that wants to stop those too raises that severity.
- TypeScript translations are always `final`, so they never need a recorded review. The code review of the module is the review.
