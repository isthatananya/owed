import { test } from "node:test";
import assert from "node:assert/strict";
import { matchTxns } from "../skill/owed/lib/match.ts";
import { at, txn } from "./helpers.ts";

const one = (...t: Parameters<typeof matchTxns>[0]) => { const r = matchTxns(t); assert.equal(r.cases.length, 1); return r.cases[0]!; };
const none = (...t: Parameters<typeof matchTxns>[0]) => assert.equal(matchTxns(t).cases.length, 0);
const D = "2026-12-01";

test("an ordinary payment is not a case", () => none(txn("debit", D)));
test("a failure with no money taken is not a case", () => none(txn("failed", D)));

test("debit, failure and reversal share one case", () => {
  const c = one(txn("debit", D), txn("failed", D), txn("reversal", "2026-12-04"));
  assert.deepEqual([c.reversalDate, c.reversedPaise, c.txnIds.length], ["2026-12-04", 50000, 3]);
});

test("a failure notice that says the account was debited is enough", () => assert.ok(one(txn("failed", D, { saysDebited: true })).failed));
test("a debit that comes back with no failure notice is a case", () => assert.equal(one(txn("debit", D), txn("reversal", "2026-12-03")).reversalDate, "2026-12-03"));

test("without a reference, one close candidate pairs", () => {
  const c = one(txn("debit", D), txn("failed", D, { ref: null }), txn("reversal", "2026-12-05", { ref: null }));
  assert.equal(c.reversalDate, "2026-12-05");
});

test("different references never pair, even for equal amounts", () => {
  const r = matchTxns([txn("debit", D), txn("failed", D), txn("reversal", "2026-12-03", { ref: "999999999999" })]);
  assert.deepEqual([r.cases[0]!.reversalDate, r.unmatched.length], [null, 1]);
});

test("two equal candidates are flagged, not guessed", () => {
  const r = matchTxns([
    txn("failed", D, { ref: "1".repeat(12), saysDebited: true }), txn("failed", D, { ref: "2".repeat(12), saysDebited: true }),
    txn("reversal", "2026-12-04", { ref: null }),
  ]);
  assert.ok(r.cases.every((c) => c.reversalDate === null && c.flags.includes("ambiguous_match")));
});

test("a transfer between two own accounts is not a failure", () => none(txn("debit", D), txn("credit", D)));
test("a plain credit with the reference of a failed payment is its reversal", () => {
  assert.equal(one(txn("debit", D), txn("failed", D), txn("credit", "2026-12-03")).reversalDate, "2026-12-03");
});

test("partial reversals add up, and the last one sets the date", () => {
  const part = one(txn("debit", D), txn("failed", D), txn("reversal", "2026-12-03", { amountPaise: 20000 }));
  assert.deepEqual([part.reversalDate, part.flags], [null, ["partial_reversal"]]);
  const full = one(txn("debit", D), txn("failed", D), txn("reversal", "2026-12-03", { amountPaise: 20000 }), txn("reversal", "2026-12-06", { amountPaise: 30000 }));
  assert.equal(full.reversalDate, "2026-12-06");
});

test("a late SMS does not add days when it prints the credit date", () => {
  const c = one(txn("debit", D), txn("failed", D), txn("reversal", "2026-12-03", { receivedAt: at("2026-12-09") }));
  assert.equal(c.reversalDate, "2026-12-03");
});

test("a reversal that prints the original date uses its arrival date", () => {
  const c = one(txn("debit", D), txn("failed", D), txn("reversal", D, { receivedAt: at("2026-12-05") }));
  assert.equal(c.reversalDate, "2026-12-05");
});

test("a second debit on one reference is flagged but is not a failure; a resend is ignored", () => {
  const dup = one(txn("debit", D, { receivedAt: at(D, "10:00") }), txn("debit", D, { receivedAt: at(D, "12:00") }));
  assert.deepEqual([dup.failed, dup.flags], [false, ["duplicate_debit"]]);
  none(txn("debit", D, { receivedAt: at(D, "10:00") }), txn("debit", D, { receivedAt: at(D, "10:02") }));
});

test("the more specific channel wins, whatever the order", () => {
  assert.equal(one(txn("debit", D, { channel: "upi_unknown" }), txn("failed", D)).channel, "upi_p2p");
});

test("banks are kept apart", () => none(txn("debit", D), txn("failed", D, { bank: "SBI" })));

test("a failure with no amount takes it from the debit with the same reference, or is dropped", () => {
  const bare = () => txn("failed", D, { amountPaise: null, saysDebited: true });
  assert.equal(one(txn("debit", D), bare()).amountPaise, 50000);
  none(bare());
});

test("a refund credit closes only the failed payment it names", () => {
  assert.equal(one(txn("debit", D), txn("failed", D), txn("credit", "2026-12-04")).reversalDate, "2026-12-04");
  assert.equal(one(txn("debit", D), txn("failed", D), txn("credit", "2026-12-04", { ref: "634599999999" })).reversalDate, null);
});
