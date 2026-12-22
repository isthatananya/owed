// Turns a blind story file into the corpus format. Expected amounts come from the story labels, by these rules only:
// - a story counts as a case only if its messages show both a debit and a failure (or the money coming back);
// - the deadline is T+1 for a person or IMPS, T+5 otherwise, and Rs 100 a day after it.
import { readFileSync, writeFileSync } from "node:fs";
import type { ExpectedCase, Item } from "./build-corpus.ts";
interface Story { bank: string; channel: string; failed: boolean; amount: number; ref: string; date: string; reversed_on: string | null; messages: { at: string; kind: Item["label"]["kind"]; body: string }[] }
const [inp, out] = process.argv.slice(2);
const raw = JSON.parse(readFileSync(inp!, "utf8")) as { stories: Story[]; noise: { bank: string; at: string; body: string }[] };
const FROM: Record<string, string> = { HDFC: "AD-HDFCBK-S", SBI: "VM-SBIUPI-S", ICICI: "JD-ICICIT-S", AXIS: "AX-AXISBK-S", KOTAK: "BZ-KOTAKB-S", PNB: "VK-PNBSMS-S" };
const CLOCK = "2026-12-23";
const dayNo = (d: string) => Date.parse(d) / 86_400_000;
const items: Item[] = [], cases: ExpectedCase[] = [], skipped: string[] = [];
let n = 0;
// A notice that prints no amount should be read as having none.
const printed = (body: string, amount: number) => body.replaceAll(",", "").replaceAll(/\d{12}/g, "").includes(String(amount));
const id = () => `b${String(++n).padStart(2, "0")}`;
for (const s of raw.stories) {
  const bank = s.bank.toUpperCase();
  for (const m of s.messages) items.push({ id: id(), from: FROM[bank]!, at: m.at, body: m.body, label: { kind: m.kind, ...(printed(m.body, s.amount) && { amount: s.amount }), channel: s.channel, ref: s.ref, date: m.kind === "reversal" ? s.reversed_on! : s.date } });
  if (!s.failed) continue;
  const kinds = s.messages.map((m) => m.kind);
  const back = kinds.includes("reversal");
  const left = back || kinds.includes("debit") || s.messages.some((m) => /debited/i.test(m.body) && !/if (?:already )?debited/i.test(m.body));
  if (!left || !(back || kinds.includes("failed") || kinds.includes("pending"))) { skipped.push(`${bank} ${s.ref}`); continue; }
  const owed = (tat: number) => 100 * Math.max(0, dayNo(s.reversed_on ?? CLOCK) - dayNo(s.date) - tat);
  const short = ["upi_p2p", "imps"].includes(s.channel);
  cases.push({ name: `${bank} ${s.channel}`, bank, ref: s.ref, amount: s.amount, owed: owed(short ? 1 : 5), why: `T+${short ? 1 : 5}`, ...(s.channel === "upi_unknown" && { alsoOk: owed(1) }) });
}
for (const m of raw.noise) items.push({ id: id(), from: FROM[m.bank.toUpperCase()]!, at: m.at, body: m.body, label: { kind: "ignore" } });
items.sort((a, b) => a.at.localeCompare(b.at));
writeFileSync(out!, JSON.stringify({ clock: CLOCK, items, cases }, null, 1) + "\n");
console.log(`${out}: ${items.length} messages, ${cases.length} cases; no evidence in the messages: ${skipped.join(", ") || "none"}`);
