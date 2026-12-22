import { test } from "node:test";
import assert from "node:assert/strict";
import { admit, bankForSender, looksSecret, parseAliases } from "../skill/owed/lib/intake.ts";
import { redact } from "../skill/owed/lib/redact.ts";
import { parseWithFallback } from "../skill/owed/lib/fallback.ts";
import { parseSms } from "../skill/owed/lib/parse.ts";
import { sms } from "./helpers.ts";

test("only exact bank sender IDs pass", () => {
  for (const [a, b] of [["AD-HDFCBK-S", "HDFC"], ["VM-SBIUPI", "SBI"], ["ICICIB", "ICICI"], ["jd-axisbk-t", "AXIS"], ["BZ-KOTAKB", "KOTAK"], ["PNBSMS", "PNB"]] as const) {
    assert.equal(bankForSender(a), b, a);
  }
  for (const a of ["+919876543210", "HDFCBK1", "AD-HDFCXX-S", "Mum", "AMAZON", "", null, "MYHDFCBK"]) assert.equal(bankForSender(a), null, String(a));
});

test("a personal message quoting a bank is dropped by sender", () => {
  const r = admit([sms("HDFC Bank: Rs.500 debited", "2026-12-12", "+919876543210")]);
  assert.deepEqual([r.admitted.length, r.dropped.sender], [0, 1]);
});

test("numeric senders work only through an explicit alias", () => {
  assert.equal(bankForSender("+15550001", parseAliases("15550001=HDFCBK")), "HDFC");
  assert.equal(bankForSender("+15550002", parseAliases("15550001=HDFCBK")), null);
});

test("OTPs and loose codes are dropped", () => {
  for (const b of [
    "123456 is your OTP for Rs.500.00 at SWIGGY", "Your one time password is 9911", "One-Time Password: 88776655",
    "Do not share this with anyone. Rs 500 debited", "Don't share your PIN", "Never share your details",
    "482913 is your code for txn of Rs.500.00", "Use 4821 to log in", "Code: 48291377", "Enter 482 913 to continue",
    "Rs.500.00 debited from A/c XX1234. Authorise with 7781",
  ]) assert.ok(looksSecret(b), b);
});

test("amounts, dates, accounts, references and helplines are not mistaken for codes", () => {
  for (const b of [
    "Rs.5000.00 debited from a/c **1234 on 12-12-26 to VPA 9876543210@ybl (UPI Ref No 634512345678)",
    "Dear UPI user A/C X1234 debited by 5000.0 on date 12Dec26 trf to RAHUL Refno 634512345678",
    "ICICI Bank Acct XX123 debited for Rs 5000.00 on 12-Dec-26; SWIGGY credited. UPI:634512345678. Call 18002662 for dispute.",
    "INR 125000 spent on card ending 1234 on 12/12/2026 at 14:05:33",
  ]) assert.ok(!looksSecret(b), b);
});

test("redaction removes every private detail and keeps what matters", () => {
  const out = redact("Dear RAHUL SHARMA, Rs.5,000.00 debited from A/c XX1234 on 12-12-26 to priya.k-1@okaxis via UPI Ref 634512345678 failed. Avl Bal Rs.98,765.43. Call 9876543210 https://x.co/ab प्रिया");
  for (const leak of ["RAHUL", "SHARMA", "1234", "priya", "okaxis", "634512345678", "98,765", "9876543210", "x.co", "प्रिया"]) assert.ok(!out.includes(leak), `${leak} in ${out}`);
  for (const keep of ["Rs.5,000.00", "12-12-26", "failed", "debited", "UPI"]) assert.ok(out.includes(keep), `${keep} missing from ${out}`);
});

test("the model sees only redacted text, and never a possible code", async () => {
  const seen: string[] = [];
  const complete = async (p: string) => { seen.push(p); return '{"kind":"failed","channel":"upi_unknown"}'; };
  const m = sms("Txn of Rs 750.00 by RAHUL to priya@okaxis, UPI 634512345678 a/c XX1234 debited, not honoured on 12-12-26");
  const r = await parseWithFallback(m, "HDFC", complete);
  assert.equal(r.status, "parsed");
  assert.equal(r.status === "parsed" && r.txn.ref, "634512345678");
  assert.equal(seen.length, 1);
  assert.ok(!/RAHUL|priya|634512345678|1234/.test(seen[0]!));
  await parseWithFallback(sms("Rs 750 txn code 482913"), "HDFC", complete);
  assert.equal(seen.length, 1);
});

test("bad model replies are rejected", async () => {
  const m = sms("Rs 750.00 moved on 12-12-26");
  for (const reply of ["sure!", '{"kind":"hack","channel":"atm"}', '{"kind":"failed","channel":"moon"}']) {
    assert.equal((await parseWithFallback(m, "HDFC", async () => reply)).status, "unparsed", reply);
  }
});

test("a parsed transaction carries no message text and a masked counterparty", () => {
  const r = parseSms(sms("Rs.500.00 debited from a/c **1234 on 12-12-26 to VPA rahul.s@okaxis (UPI Ref No 634512345678)"), "HDFC");
  assert.ok(r.status === "parsed");
  assert.equal(r.txn.counterparty, "ra***@okaxis");
  assert.ok(!/rahul|1234\b|debited from/.test(JSON.stringify(r.txn).replace("634512345678", "")));
});
