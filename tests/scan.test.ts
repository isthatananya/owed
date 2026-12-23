import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger } from "../skill/owed/lib/ledger.ts";
import { readMessages, searchFile } from "../skill/owed/lib/openclaw.ts";
import { loadRules } from "../skill/owed/lib/rules.ts";
import { scan, type SearchParams } from "../skill/owed/lib/scan.ts";
import { alerts, board, draft, showCase } from "../skill/owed/lib/text.ts";
import type { RawSms } from "../skill/owed/lib/types.ts";
import { at } from "./helpers.ts";

const R = "634512345678";
const msg = (id: string, body: string, date: string, address = "AD-HDFCBK-S"): RawSms => ({ id, address, body, date: at(date) });
const DEBIT = msg("1", `Rs.500.00 debited from a/c **1234 on 01-12-26 to VPA 9876543210@ybl (UPI Ref No ${R})`, "2026-12-01");
const FAILED = msg("2", `UPI txn of Rs.500.00 on 01-12-26 has failed. Ref ${R}.`, "2026-12-01");
const BACK = msg("3", `Rs.500.00 has been reversed to your a/c XX1234 on 04-12-26 for UPI Ref ${R}`, "2026-12-04");
const phone = (all: RawSms[], calls: SearchParams[] = []) => async (p: SearchParams) => {
  calls.push(p);
  return all.filter((m) => m.date >= p.startTime).sort((a, b) => b.date - a.date).slice(p.offset, p.offset + p.limit);
};
const fresh = () => new Ledger(":memory:", loadRules());

test("the whole story: stuck, late, back, still owed", async () => {
  const l = fresh();
  const inbox = [DEBIT, FAILED, msg("9", "123456 is your OTP", "2026-12-01"), msg("8", "Dinner at 8?", "2026-12-01", "+919800000000")];
  const s = await scan(l, phone(inbox), at("2026-12-01", "20:00"), null);
  assert.deepEqual(s, { read: 4, notBank: 1, possibleCode: 1, added: 2, unread: 0 });
  assert.match(alerts(l.refresh("2026-12-01"), l.changes)!, /^New stuck payment\n#1 HDFC, UPI transfer to a person, Rs 500, 1 Dec 2026\nNot back yet\. The bank has until 2 Dec 2026/);
  assert.equal(alerts(l.refresh("2026-12-02"), l.changes), null);
  assert.match(alerts(l.refresh("2026-12-04"), l.changes)!, /^Deadline passed\n.*\nNot back yet, 2 days late\. Rs 200 owed, plus Rs 100 a day\./);

  await scan(l, phone([...inbox, BACK]), at("2026-12-04", "20:00"), null);
  assert.match(alerts(l.refresh("2026-12-04"), l.changes)!, /^Money is back\n.*\nMoney back, but 2 days late\. Rs 200 compensation still owed\./);
  assert.equal(alerts(l.refresh("2026-12-05"), l.changes), null);
  assert.match(board(l.refresh("2026-12-05"), 0, "2026-12-05", true), /^Owed board, 5 Dec 2026 \(demo clock\)\n1 open, Rs 200 owed so far/);
  l.close();
});

test("the demo file gives the same result as a phone, and the board says it is a file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "owed-"));
  const path = join(dir, "sms.json");
  try {
    const inbox = [DEBIT, FAILED, BACK, msg("9", "123456 is your OTP", "2026-12-01")];
    writeFileSync(path, JSON.stringify(inbox));
    const a = fresh(), b = fresh();
    const now = at("2026-12-05");
    assert.deepEqual(await scan(a, searchFile(path), now, null), await scan(b, phone(inbox), now, null));
    assert.equal(alerts(a.refresh("2026-12-05"), a.changes), alerts(b.refresh("2026-12-05"), b.changes));
    const text = board(a.refresh("2026-12-05"), 0, "2026-12-05", false, now, true);
    assert.match(text, /Demo: made-up SMS from a file, not a phone\./);
    assert.doesNotMatch(text, /Phone last read/);
    writeFileSync(path, "not json");
    await assert.rejects(searchFile(path)({ startTime: 0, limit: 1, offset: 0 }), /^Error: Reading the demo SMS file failed$/);
    a.close(); b.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("paging reads everything; the cursor moves on with a day of overlap", async () => {
  const l = fresh();
  const calls: SearchParams[] = [];
  const many = Array.from({ length: 450 }, (_, i) => msg(`x${i}`, "hi", "2026-12-01", "MUM"));
  assert.equal((await scan(l, phone(many, calls), at("2026-12-02"), null)).read, 450);
  assert.deepEqual(calls.map((c) => c.offset), [0, 200, 400]);
  await scan(l, phone(many, calls), at("2026-12-02"), null);
  assert.equal(calls.at(-1)!.startTime, at("2026-12-01") - 86_400_000);
  l.close();
});

test("a failed read keeps the cursor and stores nothing", async () => {
  const l = fresh();
  await assert.rejects(scan(l, async () => { throw new Error("offline"); }, at("2026-12-02"), null));
  assert.equal(l.getMeta("cursor"), null);
  l.close();
});

test("a model outage leaves the message for the next scan, and success is not repeated", async () => {
  const l = fresh();
  const odd = [msg("5", `Your UPI payment of Rs 75.00 on 01-12-26 did not go through, a/c debited. Ref ${R}`.replace("debited", "charged"), "2026-12-01")];
  let calls = 0;
  assert.equal((await scan(l, phone(odd), at("2026-12-01"), async () => { throw new Error("down"); })).unread, 1);
  const ok = async () => { calls++; return '{"kind":"failed","channel":"upi_unknown"}'; };
  assert.equal((await scan(l, phone(odd), at("2026-12-01"), ok)).added, 1);
  await scan(l, phone(odd), at("2026-12-01"), ok);
  assert.equal(calls, 1);
  l.close();
});

test("drafts: bank first, Ombudsman after 30 days, nothing before the deadline", async () => {
  const l = fresh();
  const book = loadRules();
  await scan(l, phone([DEBIT, FAILED]), at("2026-12-01", "20:00"), null);
  assert.throws(() => draft(l.refresh("2026-12-02")[0]!, book, "2026-12-02"), /Nothing is owed/);
  const bank = draft(l.refresh("2026-12-04")[0]!, book, "2026-12-04");
  assert.equal(bank.kind, "bank");
  for (const s of ["HDFC Bank", R, "Rs 500", "1 Dec 2026", "RBI/2019-20/67", "by 2 Dec 2026", "Rs 200 (2 days x Rs 100)", "grows by Rs 100"]) assert.ok(bank.text.includes(s), s);
  assert.ok(!/\{\{|undefined|null/.test(bank.text));
  l.markDrafted(1, "2026-12-04");
  assert.equal(draft(l.refresh("2027-01-02")[0]!, book, "2027-01-02").kind, "bank");
  const omb = draft(l.refresh("2027-01-03")[0]!, book, "2027-01-03");
  assert.equal(omb.kind, "ombudsman");
  assert.match(omb.text, /Integrated Ombudsman Scheme, 2026[\s\S]*cms\.rbi\.org\.in/);
  await scan(l, phone([BACK]), at("2026-12-04", "20:00"), null);
  assert.match(draft(l.refresh("2026-12-05")[0]!, book, "2026-12-05").text, /money came back on 4 Dec 2026, 2 days after[\s\S]*Please credit Rs 200 to my account/);
  l.close();
});

test("what the model relays never holds the full reference or UPI ID", async () => {
  const l = fresh();
  await scan(l, phone([DEBIT, FAILED]), at("2026-12-01", "20:00"), null);
  const c = l.refresh("2026-12-04");
  const seen = board(c, 0, "2026-12-04", false) + showCase(c[0]!, l.events(1), loadRules()) + alerts(c, l.changes);
  assert.ok(!seen.includes(R) && !seen.includes("9876543210"));
  assert.ok(seen.includes("…5678"));
  l.close();
});

test("node replies: nested or string payloads work, and errors never echo content", () => {
  const m = { id: 7, address: "HDFCBK", body: "private", date: 5, type: 1 };
  const sent = { ...m, id: 8, type: 2 };
  assert.deepEqual(readMessages(`log line\n${JSON.stringify({ payload: { messages: [m, sent] } })}`).map((x) => x.id), ["7:5"]);
  assert.equal(readMessages(JSON.stringify({ payloadJSON: JSON.stringify({ messages: [m] }) })).length, 1);
  assert.throws(() => readMessages('{"body":"private'), (e: Error) => !e.message.includes("private"));
});
