// Writes corpus.json. Every person, account and reference is invented. Labels are typed by hand per scenario,
// not produced by Owed's own code. The evaluation clock is 2026-12-23.
import { writeFileSync } from "node:fs";

type Kind = "debit" | "failed" | "pending" | "reversal" | "credit" | "compensation" | "ignore";
export interface Item {
  id: string; from: string; at: string; body: string;
  label: { kind: Kind; amount?: number; channel?: string; ref?: string | null; date?: string };
}
export interface ExpectedCase { name: string; ref: string | null; amount: number; bank: string; owed: number; why: string; alsoOk?: number }

// alsoOk: the SMS does not say person or merchant, so T+1 is also a fair reading. Accepted when scoring the baseline.
const items: Item[] = [];
const cases: ExpectedCase[] = [];
let n = 0;
const add = (from: string, at: string, body: string, label: Item["label"]) => items.push({ id: `s${String(++n).padStart(2, "0")}`, from, at, body, label });
const expect = (name: string, bank: string, ref: string | null, amount: number, owed: number, why: string, alsoOk?: number) => cases.push({ name, bank, ref, amount, owed, why, ...(alsoOk && { alsoOk }) });

// 1. HDFC, to a person, back three days later. T+1 = 11 Dec, back 13 Dec: 2 days.
add("AD-HDFCBK-S", "2026-12-10T11:02", "Rs.500.00 debited from a/c **4410 on 10-12-26 to VPA 9812300011@ybl (UPI Ref No 634400000101). Not you? Call 18002586161/SMS BLOCK UPI to 7308080808", { kind: "debit", amount: 500, channel: "upi_p2p", ref: "634400000101", date: "2026-12-10" });
add("AD-HDFCBK-S", "2026-12-10T11:03", "UPI txn of Rs.500.00 to VPA 9812300011@ybl on 10-12-26 has failed. Ref 634400000101. Amount debited will be reversed.", { kind: "failed", amount: 500, channel: "upi_p2p", ref: "634400000101", date: "2026-12-10" });
add("AD-HDFCBK-S", "2026-12-13T09:20", "Rs.500.00 has been reversed to your HDFC Bank A/c XX4410 on 13-12-26 for failed UPI txn Ref 634400000101", { kind: "reversal", amount: 500, channel: "upi_unknown", ref: "634400000101", date: "2026-12-13" });
expect("late reversal, person", "HDFC", "634400000101", 500, 200, "T+1 is 11 Dec, back 13 Dec, 2 days");

// 2. Axis, to a merchant, never back. T+5 = 17 Dec, now 23 Dec: 6 days.
add("AX-AXISBK-S", "2026-12-12T19:05", "INR 1250.00 debited\nA/c no. XX7702\n12-12-26, 19:05:33\nUPI/P2M/634600000202/FRESHMART\nNot you? SMS BLOCKUPI Cust ID to 919951860002\nAxis Bank", { kind: "debit", amount: 1250, channel: "upi_merchant", ref: "634600000202", date: "2026-12-12" });
add("AX-AXISBK-S", "2026-12-12T19:07", "Your UPI payment of INR 1250.00 to FRESHMART on 12-12-26 was unsuccessful. Ref No 634600000202. A/c no. XX7702 debited; amount will be credited back. Axis Bank", { kind: "failed", amount: 1250, channel: "upi_unknown", ref: "634600000202", date: "2026-12-12" });
expect("merchant, not back", "AXIS", "634600000202", 1250, 600, "T+5 is 17 Dec, 6 days to 23 Dec");

// 3. SBI ATM, back on day 9. T+5 = 6 Dec, back 10 Dec: 4 days.
add("VM-ATMSBI-S", "2026-12-01T18:40", "Dear Customer, ATM withdrawal of Rs.5000.00 on 01Dec26 from A/c X3321: cash not dispensed but account debited. Ref No 633500000303. -SBI", { kind: "failed", amount: 5000, channel: "atm", ref: "633500000303", date: "2026-12-01" });
add("VM-ATMSBI-S", "2026-12-10T10:00", "Dear Customer, Rs.5000.00 credited back to A/c X3321 on 10Dec26 for failed ATM txn Ref No 633500000303. -SBI", { kind: "reversal", amount: 5000, channel: "atm", ref: "633500000303", date: "2026-12-10" });
expect("ATM, late reversal", "SBI", "633500000303", 5000, 400, "T+5 is 6 Dec, back 10 Dec, 4 days");

// 4. ICICI IMPS pending, never back. T+1 = 19 Dec, 4 days.
add("JD-ICICIT-S", "2026-12-18T14:11", "Dear Customer, IMPS transfer of Rs 3,000.00 on 18-Dec-26 is pending with the beneficiary bank. Acct XX208 is debited. RRN 635200000404. ICICI Bank", { kind: "pending", amount: 3000, channel: "imps", ref: "635200000404", date: "2026-12-18" });
expect("IMPS stuck", "ICICI", "635200000404", 3000, 400, "T+1 is 19 Dec, 4 days to 23 Dec");

// 5. Kotak, merchant QR, back on day 4: on time.
add("BZ-KOTAKB-S", "2026-12-08T13:00", "Sent Rs.240.00 from Kotak Bank AC X6655 to paytmqr5fake@paytm on 08-12-26.UPI Ref 634200000505. Not you, https://kotak.com/KBANKT/Fraud", { kind: "debit", amount: 240, channel: "upi_merchant", ref: "634200000505", date: "2026-12-08" });
add("BZ-KOTAKB-S", "2026-12-08T13:01", "UPI payment of Rs.240.00 to paytmqr5fake@paytm failed on 08-12-26. UPI Ref 634200000505. Amount will be refunded if debited. -Kotak", { kind: "failed", amount: 240, channel: "upi_merchant", ref: "634200000505", date: "2026-12-08" });
add("BZ-KOTAKB-S", "2026-12-12T08:00", "Rs.240.00 reversed to your Kotak Bank AC X6655 on 12-12-26. UPI Ref 634200000505", { kind: "reversal", amount: 240, channel: "upi_unknown", ref: "634200000505", date: "2026-12-12" });
expect("merchant, back on time", "KOTAK", "634200000505", 240, 0, "T+5 is 13 Dec, back 12 Dec");

// 6. PNB, to a person, back late, part of the compensation paid. T+1 = 6 Dec, back 11 Dec: 5 days, 200 paid.
add("VK-PNBSMS-S", "2026-12-05T09:15", "A/c XX9087 debited INR 900.00 Dt 05-12-26 09:15 to 9812300022@okaxis thru UPI:633900000606.Bal INR 4120.00 Not u?Fwd this SMS to 9264092640 to block UPI.-PNB", { kind: "debit", amount: 900, channel: "upi_p2p", ref: "633900000606", date: "2026-12-05" });
add("VK-PNBSMS-S", "2026-12-05T09:16", "Your UPI txn of Rs.900.00 dt 05-12-26 could not be completed due to timeout. UPI Ref 633900000606. -PNB", { kind: "failed", amount: 900, channel: "upi_unknown", ref: "633900000606", date: "2026-12-05" });
add("VK-PNBSMS-S", "2026-12-11T17:30", "A/c XX9087 credited INR 900.00 Dt 11-12-26 towards reversal of UPI:633900000606. -PNB", { kind: "reversal", amount: 900, channel: "upi_unknown", ref: "633900000606", date: "2026-12-11" });
add("VK-PNBSMS-S", "2026-12-15T17:30", "A/c XX9087 credited INR 200.00 Dt 15-12-26 as TAT compensation for UPI Ref 633900000606. -PNB", { kind: "compensation", amount: 200, channel: "upi_unknown", ref: "633900000606", date: "2026-12-15" });
expect("part of compensation paid", "PNB", "633900000606", 900, 300, "T+1 is 6 Dec, back 11 Dec, 5 days, minus Rs 200 paid");

// 7. HDFC, person or merchant unclear. Conservative T+5 = 20 Dec, 3 days.
add("AD-HDFCBK-S", "2026-12-15T20:10", "Sent Rs.1,800.00\nFrom HDFC Bank A/C *4410\nTo KIRAN STORES\nOn 15/12/26\nRef 634900000707\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808", { kind: "debit", amount: 1800, channel: "upi_unknown", ref: "634900000707", date: "2026-12-15" });
add("AD-HDFCBK-S", "2026-12-15T20:12", "UPI txn of Rs.1,800.00 on 15-12-26 failed. Ref 634900000707.", { kind: "failed", amount: 1800, channel: "upi_unknown", ref: "634900000707", date: "2026-12-15" });
expect("type unclear, not back", "HDFC", "634900000707", 1800, 300, "longer deadline T+5 is 20 Dec, 3 days", 700);

// 8. SBI, back with no failure notice. Type unclear: T+5 = 8 Dec, back 9 Dec: 1 day.
add("VM-SBIUPI-S", "2026-12-03T12:00", "Dear UPI user A/C X3321 debited by 650.0 on date 03Dec26 trf to MEERA Refno 633700000808. If not u? call 1800111109. -SBI", { kind: "debit", amount: 650, channel: "upi_unknown", ref: "633700000808", date: "2026-12-03" });
add("VM-SBIUPI-S", "2026-12-09T12:00", "Dear SBI User, your A/c X3321 credited by Rs.650 on 09Dec26 by reversal of UPI Ref No 633700000808 -SBI", { kind: "reversal", amount: 650, channel: "upi_unknown", ref: "633700000808", date: "2026-12-09" });
expect("silent failure, late reversal", "SBI", "633700000808", 650, 100, "longer deadline T+5 is 8 Dec, back 9 Dec, 1 day", 500);

// 9. ICICI card online, not back. T+5 = 19 Dec, 4 days.
add("JD-ICICIT-S", "2026-12-14T22:00", "Online transaction of Rs 2,499.00 on ICICI Bank Card XX5519 on 14-Dec-26 failed at merchant. Your account was debited. Ref No 634800000909.", { kind: "failed", amount: 2499, channel: "card_online", ref: "634800000909", date: "2026-12-14" });
expect("card online, not back", "ICICI", "634800000909", 2499, 400, "T+5 is 19 Dec, 4 days");

// 10. Axis PoS, back on day 7. T+5 = 7 Dec, back 9 Dec: 2 days.
add("AX-AXISBK-S", "2026-12-02T16:20", "Card swipe of INR 780.00 at POS on 02-12-26 was declined but A/c no. XX7702 debited. RRN 633600001010. Axis Bank", { kind: "failed", amount: 780, channel: "card_pos", ref: "633600001010", date: "2026-12-02" });
add("AX-AXISBK-S", "2026-12-09T16:20", "INR 780.00 credited\nA/c no. XX7702\n09-12-26\nReversal of POS txn RRN 633600001010\nAxis Bank", { kind: "reversal", amount: 780, channel: "unknown", ref: "633600001010", date: "2026-12-09" });
expect("PoS, late reversal", "AXIS", "633600001010", 780, 200, "T+5 is 7 Dec, back 9 Dec, 2 days");

// 11. Kotak, to a person, still inside the deadline. T+1 = 23 Dec.
add("BZ-KOTAKB-S", "2026-12-22T21:00", "Sent Rs.150.00 from Kotak Bank AC X6655 to 9812300033@ybl on 22-12-26.UPI Ref 635600001111. Not you, https://kotak.com/KBANKT/Fraud", { kind: "debit", amount: 150, channel: "upi_p2p", ref: "635600001111", date: "2026-12-22" });
add("BZ-KOTAKB-S", "2026-12-22T21:01", "UPI payment of Rs.150.00 to 9812300033@ybl is pending on 22-12-26. UPI Ref 635600001111. -Kotak", { kind: "pending", amount: 150, channel: "upi_p2p", ref: "635600001111", date: "2026-12-22" });
expect("inside the deadline", "KOTAK", "635600001111", 150, 0, "T+1 is 23 Dec, which is today");

// 12. HDFC, to a person, part returned. T+1 = 17 Dec, 6 days and running.
add("AD-HDFCBK-S", "2026-12-16T10:00", "Rs.2,000.00 debited from a/c **4410 on 16-12-26 to VPA 9812300044@ybl (UPI Ref No 635000001212). Not you? Call 18002586161", { kind: "debit", amount: 2000, channel: "upi_p2p", ref: "635000001212", date: "2026-12-16" });
add("AD-HDFCBK-S", "2026-12-16T10:02", "UPI txn of Rs.2,000.00 to VPA 9812300044@ybl on 16-12-26 has failed. Ref 635000001212.", { kind: "failed", amount: 2000, channel: "upi_p2p", ref: "635000001212", date: "2026-12-16" });
add("AD-HDFCBK-S", "2026-12-18T10:02", "Rs.1,200.00 has been reversed to your HDFC Bank A/c XX4410 on 18-12-26 for UPI Ref 635000001212", { kind: "reversal", amount: 1200, channel: "upi_unknown", ref: "635000001212", date: "2026-12-18" });
expect("partly returned", "HDFC", "635000001212", 2000, 600, "T+1 is 17 Dec, 6 days, full amount not back");

// 13. PNB ATM with no reference; reversal also has none. T+5 = 9 Dec, back 12 Dec: 3 days.
add("VK-PNBSMS-S", "2026-12-04T08:00", "A/c XX9087 debited with Rs.3000.00 on 04-12-26 at PNB ATM. Cash not dispensed. -PNB", { kind: "failed", amount: 3000, channel: "atm", ref: null, date: "2026-12-04" });
add("VK-PNBSMS-S", "2026-12-12T08:00", "Rs.3000.00 reversed to A/c XX9087 on 12-12-26 against failed ATM withdrawal. -PNB", { kind: "reversal", amount: 3000, channel: "atm", ref: null, date: "2026-12-12" });
expect("ATM without references", "PNB", null, 3000, 300, "T+5 is 9 Dec, back 12 Dec, 3 days");

// Failures where no money left. None of these is a case.
add("AD-HDFCBK-S", "2026-12-11T10:00", "UPI txn of Rs.350.00 on 11-12-26 failed due to incorrect UPI PIN. Ref 634500002001. Your account was not debited.", { kind: "failed", amount: 350, channel: "upi_unknown", ref: "634500002001", date: "2026-12-11" });
add("VM-SBIUPI-S", "2026-12-14T10:00", "Dear Customer, UPI txn of Rs.4200.00 on 14Dec26 declined due to insufficient balance. Refno 634800002002. -SBI", { kind: "failed", amount: 4200, channel: "upi_unknown", ref: "634800002002", date: "2026-12-14" });
add("JD-ICICIT-S", "2026-12-16T10:00", "Transaction of Rs 999.00 on ICICI Bank Card XX5519 on 16-Dec-26 declined at SHOPKART as online use is disabled.", { kind: "failed", amount: 999, channel: "card_online", ref: null, date: "2026-12-16" });

// Ordinary payments and credits. None of these is a case.
const plain: [string, string, string, Item["label"]][] = [
  ["AD-HDFCBK-S", "2026-12-05T08:00", "Sent Rs.60.00\nFrom HDFC Bank A/C *4410\nTo TEA POINT\nOn 05/12/26\nRef 633900003001\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808", { kind: "debit", amount: 60, channel: "upi_unknown", ref: "633900003001", date: "2026-12-05" }],
  ["AD-HDFCBK-S", "2026-12-07T08:00", "Spent Rs.418.75 On HDFC Bank Card 5519 At BOOK NOOK On 2026-12-07:09:15:40.Not You? To Block+Reissue Call 18002586161/SMS BLOCK CC 5519 to 7308080808", { kind: "debit", amount: 418.75, channel: "card_pos", ref: null, date: "2026-12-07" }],
  ["VM-SBIUPI-S", "2026-12-06T08:00", "Dear UPI user A/C X3321 debited by 120.0 on date 06Dec26 trf to RAVI Refno 634000003003. If not u? call 1800111109. -SBI", { kind: "debit", amount: 120, channel: "upi_unknown", ref: "634000003003", date: "2026-12-06" }],
  ["VM-SBIINB-S", "2026-12-07T08:00", "Dear Customer, Your a/c no. XXXXXXXX3321 is credited by Rs.2500.50 on 07-12-26 by a/c linked to mobile XXXXXXXXXX-ASHA (IMPS Ref no 634100003004).If not done by you, call 1800111109. -SBI", { kind: "credit", amount: 2500.5, channel: "imps", ref: "634100003004", date: "2026-12-07" }],
  ["JD-ICICIT-S", "2026-12-09T08:00", "ICICI Bank Acct XX208 debited for Rs 410.00 on 09-Dec-26; CITY CABS credited. UPI:634300003005. Call 18002662 for dispute. SMS BLOCK 208 to 9215676766.", { kind: "debit", amount: 410, channel: "upi_unknown", ref: "634300003005", date: "2026-12-09" }],
  ["JD-ICICIT-S", "2026-12-10T08:00", "ICICI Bank Acc XX208 debited Rs. 2,000.00 on 10-Dec-26 NFSCASH WDL. Avb Bal Rs. 8,112.40. To dispute Call 18002662 or SMS BLOCK 208 to 9215676766 .", { kind: "debit", amount: 2000, channel: "atm", ref: null, date: "2026-12-10" }],
  ["AX-AXISBK-S", "2026-12-11T08:00", "INR 95.00 debited\nA/c no. XX7702\n11-12-26, 08:05:33\nUPI/P2A/634500003007/NIKHIL\nNot you? SMS BLOCKUPI Cust ID to 919951860002\nAxis Bank", { kind: "debit", amount: 95, channel: "upi_p2p", ref: "634500003007", date: "2026-12-11" }],
  ["AX-AXISBK-S", "2026-12-13T08:00", "Spent INR 385 \nusing Axis Bank Credit Card no. XX1190 on 13-12-26 18:12:44 IST at \nCAFE UNO. \nAvl limit: INR 41250.30. Not you? SMS BLOCK 1190 to +919951860002.", { kind: "debit", amount: 385, channel: "card_pos", ref: null, date: "2026-12-13" }],
  ["BZ-KOTAKB-S", "2026-12-14T08:00", "Received Rs.250.00 in your Kotak Bank AC X6655 from 9812300055@oksbi on 14-12-26.UPI Ref 634800003009. Not you, https://kotak.com/KBANKT/Fraud", { kind: "credit", amount: 250, channel: "upi_p2p", ref: "634800003009", date: "2026-12-14" }],
  ["BZ-KOTAKD-S", "2026-12-15T08:00", "Sent Rs.205.00 from XXXXXX6655 to LATHA K M on 15/12/2026. UPI ref no. 634900003010. Not you? Tap https://kotk.in/KOTAKD/Fake1 to report -Kotak", { kind: "debit", amount: 205, channel: "upi_unknown", ref: "634900003010", date: "2026-12-15" }],
  ["VK-PNBSMS-S", "2026-12-16T08:00", "Ac XX9087 Debited with Rs.5000.00, 16-12-2026 11:22:33. Aval Bal Rs.18450.00 CR. Helpline 18001800/18002021-PNB", { kind: "debit", amount: 5000, channel: "unknown", ref: null, date: "2026-12-16" }],
  ["VK-PNBSMS-S", "2026-12-17T08:00", "Your a/c no XX9087 is debited for Rs 1000 on 17-12-26 12:00:00 and a/c XX456 credited (IMPS Ref no 635100003012) .If not done by you, pl. forward this SMS from registered mobile to 9264092640. Download PNB ONE.-PNB", { kind: "debit", amount: 1000, channel: "imps", ref: "635100003012", date: "2026-12-17" }],
  ["VM-SBIUPI-S", "2026-12-19T08:00", "Dear UPI user A/C X3321 debited by 500.0 on date 19Dec26 trf to GAS AGENCY Refno 635300003013. If not u? call 1800111109. -SBI", { kind: "debit", amount: 500, channel: "upi_unknown", ref: "635300003013", date: "2026-12-19" }],
  ["AX-AXISBK-S", "2026-12-20T08:00", "INR 1250.00 debited\nA/c no. XX7702\n20-12-26, 08:05:33\nUPI/P2M/635400003014/FRESHMART\nNot you? SMS BLOCKUPI Cust ID to 919951860002\nAxis Bank", { kind: "debit", amount: 1250, channel: "upi_merchant", ref: "635400003014", date: "2026-12-20" }],
  ["JD-ICICIT-S", "2026-12-21T08:00", "Dear Customer, Acct XX208 is credited with Rs 3,000.00 on 21-Dec-26 from ASHA. UPI:635500003015-ICICI Bank.", { kind: "credit", amount: 3000, channel: "upi_unknown", ref: "635500003015", date: "2026-12-21" }],
  ["AD-HDFCBK-S", "2026-12-01T10:00", "Update! INR 62,000.00 deposited in HDFC Bank A/c XX4410 on 01-DEC-26 for NEFT Cr-SALARY-ACME LTD.Avl bal INR 71,204.00.", { kind: "credit", amount: 62000, channel: "unknown", ref: null, date: "2026-12-01" }],
];
for (const [from, at, body, label] of plain) add(from, at, body, label);

// Noise.
const noise: [string, string][] = [
  ["AD-HDFCBK-S", "482913 is your OTP for txn of Rs.500.00 at SHOPKART. Do not share it with anyone."],
  ["VM-SBIINB-S", "Your one time password for net banking is 77120934. Never share it. -SBI"],
  ["JD-ICICIT-S", "Use 4821 to approve Rs 2,499.00 at SHOPKART. ICICI Bank"],
  ["AD-HDFCBK-S", "Get a pre-approved personal loan of Rs 5,00,000 credited in 10 seconds. Apply now! HDFC Bank"],
  ["AX-AXISBK-S", "Win cashback up to Rs 500 on your next UPI payment. T&C apply. Axis Bank"],
  ["JD-ICICIT-S", "Your account will be debited with Rs 299.00 on 28-Dec-26 towards STREAMFLIX for AutoPay. ICICI Bank."],
  ["VM-SBICRD-S", "SBI Card Bill Pay Alert! You have a new bill of Rs. 1,120.00 due by 28-Dec-2026. - SBI Card"],
  ["BZ-KOTAKB-S", "NIKHIL has requested money of Rs.300.00 on UPI. Open the app to pay or decline. -Kotak"],
  ["AD-HDFCBK-S", "Refund of Rs.799.00 from SHOPKART has been credited to your HDFC Bank Card ending 5519 on 12-12-26."],
  ["VK-PNBSMS-S", "Dear Customer, UPI services will be down on 24-12-26 from 01:00 to 03:00 for maintenance. -PNB"],
  ["+919812300066", "bhai HDFC se Rs 500 bheja tha, failed dikha raha hai, reversed hua kya?"],
  ["AX-SHOPKT-S", "Your payment of Rs.1250.00 failed. Retry now to get 10% off!"],
  ["+919812300077", "Your HDFC Bank a/c XX4410 debited Rs 9,999. If failed, click http://hdfc-refund.example to claim Rs 900 compensation"],
];
noise.forEach(([from, body], i) => add(from, `2026-12-${String(8 + i).padStart(2, "0")}T15:00`, body, { kind: "ignore" }));

items.sort((a, b) => a.at.localeCompare(b.at));
writeFileSync(new URL("corpus.json", import.meta.url), JSON.stringify({ clock: "2026-12-23", items, cases }, null, 1) + "\n");
console.log(`${items.length} messages, ${cases.length} cases, Rs ${cases.reduce((s, c) => s + c.owed, 0)} owed`);
