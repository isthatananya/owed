import { test } from "node:test";
import assert from "node:assert/strict";
import { Ledger } from "../skill/owed/lib/ledger.ts";
import { loadRules } from "../skill/owed/lib/rules.ts";
import { txn } from "./helpers.ts";

const fresh = () => new Ledger(":memory:", loadRules());
const D = "2026-12-01";

test("open, owed, drafted, recovered", () => {
  const l = fresh();
  l.addTxns([txn("debit", D), txn("failed", D)]);
  assert.equal(l.refresh("2026-12-02")[0]!.state, "open");
  const owed = l.refresh("2026-12-04")[0]!;
  assert.deepEqual([owed.state, owed.claim!.owedPaise, owed.allFlags], ["owed", 200_00, ["no_reversal"]]);
  l.markDrafted(owed.id, "2026-12-04");
  assert.equal(l.refresh("2026-12-05")[0]!.state, "drafted");
  l.markRecovered(owed.id, 300_00, "2026-12-06");
  assert.equal(l.refresh("2026-12-30")[0]!.state, "recovered");
  assert.equal(l.recoveredPaise(), 300_00);
  assert.deepEqual(l.events(owed.id).map((e) => e.event), ["opened", "owed", "drafted", "recovered"]);
  l.close();
});

test("scanning twice adds nothing, and case numbers stay put", () => {
  const l = fresh();
  const a = [txn("debit", D), txn("failed", D)];
  assert.equal(l.addTxns(a), 2);
  assert.equal(l.addTxns(a), 0);
  const id = l.refresh(D)[0]!.id;
  l.addTxns([txn("debit", "2026-11-20", { ref: "1".repeat(12) }), txn("failed", "2026-11-20", { ref: "1".repeat(12) })]);
  const all = l.refresh("2026-12-02");
  assert.equal(all.length, 2);
  assert.equal(all.find((c) => c.ref === "634512345678")!.id, id);
  l.close();
});

test("back on time closes; back late stays owed", () => {
  const l = fresh();
  l.addTxns([txn("debit", D), txn("failed", D), txn("reversal", "2026-12-02")]);
  assert.equal(l.refresh("2026-12-10")[0]!.state, "closed_on_time");
  const m = fresh();
  m.addTxns([txn("debit", D), txn("failed", D), txn("reversal", "2026-12-04")]);
  const c = m.refresh("2026-12-10")[0]!;
  assert.deepEqual([c.state, c.claim!.owedPaise, c.allFlags], ["owed", 200_00, ["late_reversal"]]);
  l.close(); m.close();
});

test("a compensation SMS for the full amount closes the case; a smaller one does not", () => {
  const l = fresh();
  l.addTxns([txn("debit", D), txn("failed", D), txn("reversal", "2026-12-04"), txn("compensation", "2026-12-08", { amountPaise: 10000 })]);
  assert.equal(l.refresh("2026-12-08")[0]!.claim!.outstandingPaise, 100_00);
  l.addTxns([txn("compensation", "2026-12-09", { amountPaise: 10000 })]);
  assert.equal(l.refresh("2026-12-09")[0]!.state, "recovered");
  assert.equal(l.recoveredPaise(), 200_00);
  l.close();
});

test("the cursor survives, and unknown cases are errors", () => {
  const l = fresh();
  assert.equal(l.getMeta("cursor"), null);
  l.setMeta("cursor", "5"); l.setMeta("cursor", "9");
  assert.equal(l.getMeta("cursor"), "9");
  assert.throws(() => l.markDrafted(42, D), /No case 42/);
  l.close();
});
