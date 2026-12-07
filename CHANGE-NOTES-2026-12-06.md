# Change notes — unparseable times fail closed (2026-12-06)

Prepared from public main `000a7cad77d267bca3459b8216062a4772fe8bcd`
(2026-11-29). Not pushed.

Three corrections, one rule: an unparseable time is never equal to
anything and never "not expired"; the check that depends on it
fails closed.

1. `reference/src/core/state-verification.ts` — `compareInstants`
   no longer returns "equal" for two identical unparseable strings.
   An unparseable time on either side is unalignable (`undefined`),
   and the dependent cancellation check is UNVERIFIABLE. Before:
   a DATE cancellation whose authorized date and established
   effective time were the same non-time string could be VERIFIED.
2. `reference/src/core/scq-engine.ts` — `validateCommit` treats an
   unparseable `expires_at` as expired (QUOTE_EXPIRED, status set
   to EXPIRED). Before: `now() > NaN` is false, so the quote passed
   the expiry check. The same correction is applied to the pilot
   preflight's `quote_not_expired` check
   (`reference/src/live/pilot/preflight.ts`): an unparseable expiry
   is a blocker, not a pass.
3. `reference/src/store/durable-store.ts` —
   `assertQuoteNotStaleAfterLanding` now parses `created_at` and
   `resolvedAt` before comparing (it compared the two as text).
   Both values are store-generated `toISOString()` strings, for
   which text order and instant order agree, so no stored record
   changes behaviour; an unparseable value on either side now
   blocks the dispatch, since the candidate cannot be shown to
   postdate the landing. In the same file, two silent-pass holes
   of the same shape are closed: an unparseable attempt
   `updatedAt` in the non-execution establishment path is now
   refused (its neighbours `observedAt` / `completeThrough` already
   were), and an unparseable evidence `observedAt` in
   `resolveAttempt` is now refused instead of silently passing the
   freshness window. Examined and left: the recovery grace check
   (`Date.now() - Date.parse(updatedAt) < graceMs`) — an
   unparseable value makes the attempt recoverable rather than
   skipped, and recovery blocks redispatch, which is the safe
   direction.

Cases added: `reference/tests/test71-unparseable-times.test.ts`
(4 tests). On the pre-correction code, 71.1 and 71.3 fail and
71.2 and 71.4 pass; on this tree all four pass.

No existing result changes: the full suite is 940/940 on this
tree (936 pre-existing tests, all passing unchanged, plus the 4
new ones), against 936/936 on the unmodified main.
