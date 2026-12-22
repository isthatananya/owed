import { test } from "node:test";
import assert from "node:assert/strict";
import { looksSecret } from "../skill/owed/lib/intake.ts";
import { parseSms } from "../skill/owed/lib/parse.ts";
import type { Bank, Channel, Kind } from "../skill/owed/lib/types.ts";
import { sms } from "./helpers.ts";

const R = "634512345678";
// bank, text, kind, channel, rupees, ref, says debited
const OK: [Bank, string, Kind, Channel, number, string | null, boolean][] = [
  ["HDFC", `Sent Rs.500.00\nFrom HDFC Bank A/C *1234\nTo SWIGGY\nOn 12/12/26\nRef ${R}\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808`, "debit", "upi_unknown", 500, R, true],
  ["HDFC", `Rs.500.00 debited from a/c **1234 on 12-12-26 to VPA 9876543210@ybl (UPI Ref No ${R}). Not you? Call 18002586161`, "debit", "upi_p2p", 500, R, true],
  ["HDFC", `UPI txn of Rs.500.00 to VPA 9876543210@ybl on 12-12-26 has failed. Ref ${R}. Amount debited will be reversed.`, "failed", "upi_p2p", 500, R, true],
  ["HDFC", `UPI txn of Rs.500.00 on 12-12-26 failed. Ref ${R}. If debited, amount will be reversed.`, "failed", "upi_unknown", 500, R, false],
  ["HDFC", `Rs.500.00 has been reversed to your HDFC Bank A/c XX1234 on 12-12-26 for failed UPI txn Ref ${R}`, "reversal", "upi_unknown", 500, R, false],
  ["SBI", `Dear UPI user A/C X1234 debited by 500.0 on date 12Dec26 trf to RAHUL Refno ${R}. If not u? call 1800111109. -SBI`, "debit", "upi_unknown", 500, R, true],
  ["SBI", `Dear SBI User, your A/c X1234-credited by Rs.500 on 12Dec26 transfer from RAHUL Ref No ${R} -SBI`, "credit", "unknown", 500, R, false],
  ["SBI", `Dear Customer, ATM txn of Rs.2000.00 on 12Dec26: cash not dispensed, A/c X1234 debited. Txn no 4821. -SBI`, "failed", "atm", 2000, null, true],
  ["ICICI", `ICICI Bank Acct XX123 debited for Rs 500.00 on 12-Dec-26; SWIGGY credited. UPI:${R}. Call 18002662 for dispute.`, "debit", "upi_unknown", 500, R, true],
  ["ICICI", `Dear Customer, IMPS of Rs 1,500.00 on 12-Dec-26 is pending. Acct XX123 is debited. RRN ${R}. ICICI Bank`, "pending", "imps", 1500, R, true],
  ["AXIS", `INR 500.00 debited\nA/c no. XX1234\n12-12-26, 14:05:33\nUPI/P2M/${R}/SWIGGY\nNot you? SMS BLOCKUPI Cust ID to 919951860002\nAxis Bank`, "debit", "upi_merchant", 500, R, true],
  ["AXIS", `INR 500.00 debited\nA/c no. XX1234\n12-12-26, 14:05:33\nUPI/P2A/${R}/RAHUL\nAxis Bank`, "debit", "upi_p2p", 500, R, true],
  ["KOTAK", `Sent Rs.500.00 from Kotak Bank AC X1234 to paytmqr123@paytm on 12-12-26.UPI Ref ${R}. Not you, https://kotak.com/KBANKT/Fraud`, "debit", "upi_merchant", 500, R, true],
  ["KOTAK", `Rs.100.00 compensation for delayed reversal of UPI Ref ${R} credited to your Kotak Bank AC X1234 on 12-12-26`, "compensation", "upi_unknown", 100, R, false],
  ["PNB", `A/c XX1234 debited INR 500.00 Dt 12-12-26 14:05 thru UPI:${R}.Bal INR 1234.00 Not u?Fwd this SMS to 9264092640 to block UPI.-PNB`, "debit", "upi_unknown", 500, R, true],
  ["PNB", `Card txn of Rs.900.00 on website declined on 12-12-26. A/c XX1234 debited. Ref ${R} -PNB`, "failed", "card_online", 900, R, true],
];

for (const [bank, body, kind, channel, rupees, ref, debited] of OK) {
  test(`${bank} ${kind} ${channel}: ${body.slice(0, 40).replaceAll("\n", " ")}`, () => {
    const r = parseSms(sms(body), bank);
    assert.ok(r.status === "parsed", JSON.stringify(r));
    const t = r.txn;
    assert.deepEqual([t.kind, t.channel, t.amountPaise, t.ref, t.txnDate, t.saysDebited], [kind, channel, rupees * 100, ref, "2026-12-12", debited]);
  });
}

test("the balance is never read as the amount", () => {
  const r = parseSms(sms(`Avl Bal INR 99,999.00. UPI txn failed for Rs 40.00 on 12-12-26 Ref ${R}`), "PNB");
  assert.equal(r.status === "parsed" && r.txn.amountPaise, 4000);
});

test("failures where no money left are not debits", () => {
  for (const why of ["incorrect UPI PIN", "insufficient balance", "server error. Your account was not debited"]) {
    const r = parseSms(sms(`UPI txn of Rs.500.00 failed due to ${why}. A/c XX1234 debited: no`), "HDFC");
    assert.equal(r.status === "parsed" && r.txn.saysDebited, false, why);
  }
});

test("wording found in public samples", () => {
  const kinds: [Bank, string, Kind | "ignored"][] = [
    ["AXIS", "Spent INR 385 \nusing Axis Bank Credit Card no. XX1234 on 12-12-26 12:14:05 IST at \nSHOP. \nAvl limit: INR 41250.30. Not you? SMS BLOCK 1234 to +919951860002.", "debit"],
    ["PNB", "A/c XX1234 debited with Rs.5000.00,12-12-2026 15:41:08 thru card XX9239. Bal 18450.00 CR. Block card/call 18001800/18002021-PNB", "debit"],
    ["PNB", "Your a/c no XX1234 is debited for Rs 1000 on 12-12-26 12:00:00 and a/c XX456 credited (IMPS Ref no 634512345678).-PNB", "debit"],
    ["SBI", "Rs.90.00 𝗌𝗉𝖾𝗇𝗍 𝗈𝗇 𝗒𝗈𝗎𝗋 𝖲𝖡𝖨 Card ending 5667 at SHOP on 12/12/26. GOI helpline for cyber fraud 1930", "debit"],
    ["ICICI", "Your account has been debited with Rs 299.00 on 12-12-26. RRN 634512345678. Duplicate request not processed as bill already paid.", "debit"],
  ];
  for (const [bank, body, want] of kinds) {
    assert.ok(!looksSecret(body), `dropped: ${body}`);
    const r = parseSms(sms(body), bank);
    assert.equal(r.status === "parsed" ? r.txn.kind : r.status, want, body);
  }
});

test("noise is ignored", () => {
  for (const b of [
    "Get a pre-approved loan of Rs 5,00,000. Apply now", "Rs 499 will be auto-debited on 15-12-26 for NETFLIX mandate",
    "RAHUL has requested money Rs 200 on UPI", "Statement for card XX1234: total due Rs 4,000", "Refund of Rs 300 from MYNTRA credited to card XX1234",
  ]) assert.equal(parseSms(sms(b), "HDFC").status, "ignored", b);
});

test("an unknown money message goes to the fallback instead of being guessed", () => {
  assert.equal(parseSms(sms("Your UPI payment of Rs 75.00 did not go through"), "HDFC").status, "unparsed");
});

test("reversals worded as a credit or a refund, and failures that print no amount", () => {
  const rows: [string, Kind | "ignored", number | null][] = [
    [`Credit of Rs.450.00 received in A/c x1234 on 12-Dec-2026 against failed txn ${R}. Bal: Rs.9,350.00`, "reversal", 45000],
    [`Rs 5000 credited to Ac xx1234 on 12/12/26 as refund for ATM txn ${R}. Bal Rs 20,200.`, "credit", 500000],
    ["Rs 200.00 credited to your Ac xx1234 on 12/12/26 as refund from SHOPKART. Bal Rs 15,400.", "ignored", null],
    [`Your transaction with ref ${R} has failed due to technical error.`, "failed", null],
    [`Rs.300.00 debited but could not be credited to payee, txn failed. Ref ${R}`, "failed", 30000],
    [`UPI txn of Rs.300.00 failed. Amount will be credited in 5 days. Ref ${R}`, "failed", 30000],
    [`INR 3200.00 dr from ac xxxxx1234 at SHOP on 12/12/26. Ref:${R}. Bal: INR 12,400.50`, "debit", 320000],
  ];
  for (const [body, want, paise] of rows) {
    const r = parseSms(sms(body), "ICICI");
    assert.equal(r.status === "parsed" ? r.txn.kind : r.status, want, body);
    if (r.status === "parsed") assert.equal(r.txn.amountPaise, paise, body);
  }
});

test("a masked mobile number is a person; a helpline number is not a reference", () => {
  const p = parseSms(sms("Rs 1500.00 debited from a/c XX1234 on 12-Dec-26 via UPI to 98765XXXXX. SMS BLOCK to +919951860002."), "HDFC");
  assert.ok(p.status === "parsed");
  assert.deepEqual([p.txn.channel, p.txn.ref], ["upi_p2p", null]);
});

test("an 'if it failed' line is not a failure", () => {
  const rows: [string, Kind][] = [
    [`INR 5,000.00 debited from A/c XX1234 on 12-Dec-26 at ATM Cash Withdrawal. Txn ID ${R}. If cash not dispensed, refund will follow.`, "debit"],
    [`Cash could not be dispensed at ATM. Your account was debited for Rs.10000.00. Txn ID ${R}. Amount will be reversed.`, "failed"],
    [`UPI txn of Rs.500.00 failed. Ref ${R}. If debited, amount will be reversed.`, "failed"],
    [`You have paid INR 450.00 from A/C **1234 to Merchant SHOP.QR@icici on 12-12-26. Txn Ref ${R}.`, "debit"],
  ];
  for (const [body, want] of rows) {
    const r = parseSms(sms(body), "ICICI");
    assert.equal(r.status === "parsed" && r.txn.kind, want, body);
  }
});
