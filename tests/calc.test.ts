import { test } from "node:test";
import assert from "node:assert/strict";
import { claimFor } from "../skill/owed/lib/calc.ts";
import { addDays, istDate, parseBankDate, today } from "../skill/owed/lib/dates.ts";
import { loadRules } from "../skill/owed/lib/rules.ts";
import type { Channel } from "../skill/owed/lib/types.ts";
import { matched } from "./helpers.ts";

const book = loadRules();
const TAT: [Channel, number][] = [
  ["upi_p2p", 1], ["upi_merchant", 5], ["imps", 1], ["atm", 5], ["card_to_card", 1], ["card_pos", 5], ["card_online", 5], ["wallet_on_us", 1],
];

test("the rulebook holds exactly the expected rows", () => {
  assert.deepEqual(book.rules.map((r) => [r.id, r.tat_days]), TAT);
  assert.ok(book.rules.every((r) => r.per_day_inr === 100));
});

for (const [channel, tat] of TAT) {
  test(`${channel}: free through T+${tat}, then Rs 100 a day`, () => {
    const c = matched(channel, "2026-12-01");
    const on = (d: number) => claimFor(c, book, addDays("2026-12-01", d))!;
    assert.equal(on(tat).owedPaise, 0);
    assert.equal(on(tat + 1).owedPaise, 100_00);
    assert.equal(on(tat + 7).owedPaise, 700_00);
    assert.equal(on(tat).deadline, addDays("2026-12-01", tat));
  });
}

test("reversal on the exact deadline day owes nothing", () => {
  const c = claimFor(matched("upi_p2p", "2026-12-01", { reversalDate: "2026-12-02", reversedPaise: 50000 }), book, "2026-12-20")!;
  assert.deepEqual([c.daysLate, c.owedPaise, c.running], [0, 0, false]);
});

test("UPI transfer back three days later: Rs 200, and it stops growing", () => {
  const c = matched("upi_p2p", "2026-12-01", { reversalDate: "2026-12-04", reversedPaise: 50000 });
  assert.equal(claimFor(c, book, "2026-12-04")!.owedPaise, 200_00);
  assert.equal(claimFor(c, book, "2026-12-30")!.owedPaise, 200_00);
});

test("weekends count, because T + n is in calendar days", () => {
  // 2026-12-04 is a Friday.
  assert.equal(claimFor(matched("upi_p2p", "2026-12-04"), book, "2026-12-07")!.daysLate, 2);
});

test("month, year and leap-day boundaries", () => {
  assert.equal(claimFor(matched("imps", "2026-11-30"), book, "2026-12-03")!.daysLate, 2);
  assert.equal(claimFor(matched("atm", "2026-12-29"), book, "2027-01-04")!.daysLate, 1);
  assert.equal(claimFor(matched("upi_p2p", "2028-02-28"), book, "2028-03-01")!.daysLate, 1);
});

test("a partial reversal keeps the clock running", () => {
  const c = claimFor(matched("upi_p2p", "2026-12-01", { reversedPaise: 20000 }), book, "2026-12-05")!;
  assert.deepEqual([c.daysLate, c.running], [3, true]);
});

test("compensation already paid is subtracted", () => {
  const c = claimFor(matched("upi_p2p", "2026-12-01", { reversalDate: "2026-12-05", reversedPaise: 50000, compensationPaise: 10000 }), book, "2026-12-10")!;
  assert.deepEqual([c.owedPaise, c.outstandingPaise], [300_00, 200_00]);
});

test("unknown UPI type uses the longer deadline and says so", () => {
  const c = claimFor(matched("upi_unknown", "2026-12-01"), book, "2026-12-06")!;
  assert.deepEqual([c.rule.id, c.assumed, c.owedPaise], ["upi_merchant", true, 0]);
});

test("no claim for uncovered channels or plain duplicates", () => {
  assert.equal(claimFor(matched("unknown", "2026-12-01"), book, "2026-12-30"), null);
  assert.equal(claimFor(matched("upi_p2p", "2026-12-01", { failed: false }), book, "2026-12-30"), null);
});

test("OWED_NOW and IST dates", () => {
  assert.equal(today({ OWED_NOW: "2026-12-25" }), "2026-12-25");
  assert.equal(today({ OWED_NOW: "2026-12-24T20:00:00Z" }), "2026-12-25");
  assert.throws(() => today({ OWED_NOW: "soon" }));
  assert.equal(istDate(Date.parse("2026-12-31T18:29:59Z")), "2026-12-31");
  assert.equal(istDate(Date.parse("2026-12-31T18:30:00Z")), "2027-01-01");
});

test("bank date formats", () => {
  for (const s of ["12-12-26", "12/12/2026", "12Dec26", "12-Dec-26", "12 Dec 2026"]) assert.equal(parseBankDate(s), "2026-12-12", s);
  assert.equal(parseBankDate("31-02-26"), null);
});
