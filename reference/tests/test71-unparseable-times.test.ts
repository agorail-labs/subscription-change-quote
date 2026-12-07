import { test } from "node:test";
import assert from "node:assert/strict";
import type {
  PostCommitObservedSnapshot,
  PostCommitStateExpectation,
  PostCommitStateObservation,
  SubscriptionChangeProposal,
} from "../src/core/types.js";
import { SCQError } from "../src/core/types.js";
import { verifyPostCommitState } from "../src/core/state-verification.js";
import { validateCommit } from "../src/core/scq-engine.js";
import { QuoteStore, type StoredQuote } from "../src/store/quote-store.js";

// Test 71 — unparseable times fail closed (2026-12-06 corrections).
//
// Three rules, each pinned by a case that behaves differently on the
// pre-correction code:
//   1. An unparseable time is never "equal" to anything — not even
//      to an identical string. state-verification's compareInstants
//      previously returned "equal" when both sides were the same
//      unparseable string, so a DATE cancellation whose authorized
//      date and established effective time were the same non-time
//      could be VERIFIED. It is now unalignable → UNVERIFIABLE.
//   2. An unparseable expires_at is never "not expired":
//      validateCommit previously compared now() against NaN, which
//      is false, so a quote with a malformed expiry passed the
//      expiry check. It now throws QUOTE_EXPIRED.
//   3. (Covered in durable-store code, exercised by the existing
//      suite's stale-after-landing cases with well-formed times:
//      the created_at / resolvedAt comparison in
//      assertQuoteNotStaleAfterLanding is parsed, and an
//      unparseable side blocks the dispatch.)

const SRC = "test71 fixture: simulated post-commit provider read";
const LATE = "2026-11-20T00:00:00.000Z";

function snap(
  items: PostCommitObservedSnapshot["items"],
  overrides: Partial<PostCommitObservedSnapshot> = {}
): PostCommitObservedSnapshot {
  return {
    id: "sub_1",
    version: "v2",
    status: "active",
    items,
    billing: { currency: "usd", cadence: "MONTHLY" },
    ...overrides,
  };
}

function observe(
  snapshot: PostCommitObservedSnapshot | undefined,
  extra: { cancellationSchedule?: { kind?: "TERM_END" | "DATE" | "IMMEDIATE"; effectiveAt?: string }; observedAt?: string } = {}
): PostCommitStateObservation {
  return { snapshot, source: SRC, ...extra } as unknown as PostCommitStateObservation;
}

const cancelProposal = (intent: SubscriptionChangeProposal["effectiveIntent"]): SubscriptionChangeProposal => ({
  changes: [{ action: "CANCEL" }],
  effectiveIntent: intent,
});

test("Test 71.1: identical unparseable strings on both sides of a DATE cancellation are NOT equal — UNVERIFIABLE, never VERIFIED", () => {
  const result = verifyPostCommitState(
    { proposal: cancelProposal({ type: "DATE", at: "not-a-date" }) } as PostCommitStateExpectation,
    observe(snap([], { status: "cancelled" }), {
      cancellationSchedule: { kind: "DATE", effectiveAt: "not-a-date" },
      observedAt: LATE,
    })
  );
  assert.equal(result.verdict, "UNVERIFIABLE");
  assert.deepEqual(result.contradictions, []);
});

test("Test 71.2: an unparseable authorized date against a parseable established instant — UNVERIFIABLE", () => {
  const result = verifyPostCommitState(
    { proposal: cancelProposal({ type: "DATE", at: "not-a-date" }) } as PostCommitStateExpectation,
    observe(snap([], { status: "cancelled" }), {
      cancellationSchedule: { kind: "DATE", effectiveAt: "2026-11-15T00:00:00.000Z" },
      observedAt: LATE,
    })
  );
  assert.equal(result.verdict, "UNVERIFIABLE");
  assert.deepEqual(result.contradictions, []);
});

test("Test 71.3: a quote with an unparseable expires_at is treated as expired at commit validation (QUOTE_EXPIRED), not as unexpired", () => {
  const store = new QuoteStore();
  const quoteId = "scq_test71_bad_expiry";
  const stored: StoredQuote = {
    quote_id: quoteId,
    provider: "stripe",
    subscription_id: "sub_x",
    subscription_version_at_quote: "fp_1",
    proposal: { changes: [{ action: "CHANGE_QUANTITY", itemId: "i_1", quantity: 2 }], effectiveIntent: { type: "IMMEDIATE" } },
    effective_guarantee_mode: "REVALIDATE",
    guarantee_coverage: { immediateFinancialEffect: "REVALIDATE", recurringFinancialEffect: "REVALIDATE", termEffect: "UNKNOWN", effectiveAt: "REVALIDATE" },
    multi_change_consistency: "ATOMIC",
    provider_preview_input: {},
    quoted_effect: {},
    created_at: "2026-08-01T00:00:00.000Z",
    expires_at: "not-a-timestamp",
    status: "ACTIVE",
  };
  store.put(stored);
  assert.throws(
    () => validateCommit(store, quoteId, "fp_1", () => new Date("2026-08-01T00:01:00.000Z")),
    (err: unknown) => {
      assert.ok(err instanceof SCQError);
      assert.equal(err.code, "QUOTE_EXPIRED");
      return true;
    }
  );
  assert.equal(store.get(quoteId)!.status, "EXPIRED");
});

test("Test 71.4 (control): a quote with a parseable future expires_at still passes the expiry check", () => {
  const store = new QuoteStore();
  const quoteId = "scq_test71_good_expiry";
  const stored: StoredQuote = {
    quote_id: quoteId,
    provider: "stripe",
    subscription_id: "sub_x",
    subscription_version_at_quote: "fp_1",
    proposal: { changes: [{ action: "CHANGE_QUANTITY", itemId: "i_1", quantity: 2 }], effectiveIntent: { type: "IMMEDIATE" } },
    effective_guarantee_mode: "REVALIDATE",
    guarantee_coverage: { immediateFinancialEffect: "REVALIDATE", recurringFinancialEffect: "REVALIDATE", termEffect: "UNKNOWN", effectiveAt: "REVALIDATE" },
    multi_change_consistency: "ATOMIC",
    provider_preview_input: {},
    quoted_effect: {},
    created_at: "2026-08-01T00:00:00.000Z",
    expires_at: "2026-08-01T01:00:00.000Z",
    status: "ACTIVE",
  };
  store.put(stored);
  const validated = validateCommit(store, quoteId, "fp_1", () => new Date("2026-08-01T00:01:00.000Z"));
  assert.equal(validated.quote_id, quoteId);
  assert.equal(store.get(quoteId)!.status, "ACTIVE");
});
