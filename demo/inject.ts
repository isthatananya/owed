// Sends fake bank SMS to the Android emulator. It refuses to run against anything that is not an emulator.
// With --file it adds the same messages to local/demo-sms.json instead, and no phone or emulator is involved.
// Usage: node demo/inject.ts fail | refund | noise [take] [--file]
// "fail" is a UPI payment to a person made 4 days ago; "refund" is the same money coming back today.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { today } from "../skill/owed/lib/dates.ts";

const args = process.argv.slice(2).filter((a) => a !== "--file");
const file = process.argv.includes("--file") ? fileURLToPath(new URL("../local/demo-sms.json", import.meta.url)) : null;

const adb = process.env.ADB ?? "adb";
const serial = process.env.EMULATOR ?? "emulator-5554";
if (!/^emulator-\d+$/.test(serial)) throw new Error("EMULATOR must be an emulator serial such as emulator-5554");

const DAY = 86_400_000;
const now = today({ OWED_NOW: process.env.OWED_NOW });
const dmy = (daysAgo: number) => new Date(Date.parse(now) - daysAgo * DAY).toISOString().slice(2, 10).split("-").reverse().join("-");
// The reference changes with the date and the take number (1 to 9), so each take opens a new case.
const take = args[1] ?? "1";
if (!/^[1-9]$/.test(take)) throw new Error("The take number must be 1 to 9");
const ref = `6${now.replaceAll("-", "").slice(2)}7700${take}`;
const paid = dmy(4);

const SETS: Record<string, [string, string][]> = {
  fail: [
    ["HDFCBK", `Rs.500.00 debited from a/c **4410 on ${paid} to VPA 9812300011@ybl (UPI Ref No ${ref}). Not you? Call 18002586161`],
    ["HDFCBK", `UPI txn of Rs.500.00 to VPA 9812300011@ybl on ${paid} has failed. Ref ${ref}. Amount debited will be reversed.`],
  ],
  refund: [["HDFCBK", `Rs.500.00 has been reversed to your HDFC Bank A/c XX4410 on ${dmy(0)} for failed UPI txn Ref ${ref}`]],
  noise: [
    ["HDFCBK", "482913 is your OTP for txn of Rs.500.00 at SHOPKART. Do not share it with anyone."],
    ["9812300066", "Dinner at 8? Bring the charger"],
    ["AXISBK", "Win cashback up to Rs 500 on your next UPI payment. T&C apply. Axis Bank"],
  ],
};
const set = SETS[args[0] ?? ""];
if (!set) throw new Error("Usage: node demo/inject.ts fail | refund | noise [take] [--file]");
const inbox: { id: string; address: string; body: string; date: number }[] = file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
for (const [from, body] of set) {
  if (file) inbox.push({ id: `demo-${inbox.length + 1}`, address: from, body, date: Date.now() });
  else execFileSync(adb, ["-s", serial, "emu", "sms", "send", from, body], { stdio: ["ignore", "ignore", "inherit"] });
  console.log(`${from}: ${body}`);
}
if (file) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(inbox, null, 2) + "\n");
  console.log(`Added ${set.length} to local/demo-sms.json`);
}
