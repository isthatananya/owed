import { readFileSync } from "node:fs";
import { daysBetween } from "./dates.ts";
import type { Change, LedgerCase } from "./ledger.ts";
import type { Rulebook } from "./rules.ts";
import type { Bank } from "./types.ts";

const BANK_NAMES: Record<Bank, string> = {
  HDFC: "HDFC Bank", SBI: "State Bank of India", ICICI: "ICICI Bank", AXIS: "Axis Bank", KOTAK: "Kotak Mahindra Bank", PNB: "Punjab National Bank",
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The Ombudsman accepts a complaint 30 days after the bank received one (RBI FAQ on RB-IOS 2026, Q17). */
export const OMBUDSMAN_AFTER_DAYS = 30;

export const rupees = (paise: number) => (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });
export const day = (d: string) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
const maskRef = (ref: string | null) => (ref ? `…${ref.slice(-4)}` : "not in the SMS");

const isActive = (c: LedgerCase) => c.state === "open" || c.state === "owed" || c.state === "drafted";
export const isClaim = (c: LedgerCase): c is LedgerCase & { claim: NonNullable<LedgerCase["claim"]> } => c.claim !== null;

function headline(c: LedgerCase): string {
  return `#${c.id} ${c.bank}, ${c.claim?.rule.label ?? "payment"}, Rs ${rupees(c.amountPaise)}, ${day(c.txnDate)}`;
}

function status(c: LedgerCase): string {
  if (!isClaim(c)) return c.failed ? "Failed payment, but the SMS does not say what kind, so no rule applies yet." : "Same payment debited twice. Check with the bank.";
  const { claim } = c;
  if (c.state === "recovered") return `Closed. Recovered Rs ${rupees(c.recoveredPaise ?? 0)}.`;
  if (c.state === "closed_on_time") return "Money came back on time. Nothing owed.";
  const partial = c.reversedPaise > 0 && claim.running ? ` Only Rs ${rupees(c.reversedPaise)} is back.` : "";
  if (claim.daysLate === 0) return `Not back yet. The bank has until ${day(claim.deadline)}.${partial}`;
  const paid = c.compensationPaise ? ` after Rs ${rupees(c.compensationPaise)} already paid` : "";
  return claim.running
    ? `Not back yet, ${days(claim.daysLate)} late. Rs ${rupees(claim.outstandingPaise)} owed${paid}, plus Rs ${claim.rule.per_day_inr} a day.${partial}`
    : `Money back, but ${days(claim.daysLate)} late. Rs ${rupees(claim.outstandingPaise)} compensation still owed${paid}.`;
}

function notes(c: LedgerCase): string[] {
  const out: string[] = [];
  if (c.claim?.assumed) out.push("The SMS does not say person or merchant, so Owed used the longer merchant deadline.");
  if (c.flags.includes("ambiguous_match")) out.push("A reversal of the same amount arrived without a reference and fits more than one case. Check your statement before claiming.");
  if (c.failed && c.flags.includes("duplicate_debit")) out.push("This reference was debited more than once.");
  return out;
}

export function board(cases: LedgerCase[], recoveredPaise: number, today: string, demo: boolean, lastScan: number | null = null, fromFile = false): string {
  const active = cases.filter(isActive);
  const owed = active.reduce((n, c) => n + (c.claim?.outstandingPaise ?? 0), 0);
  const lines = [`Owed board, ${day(today)}${demo ? " (demo clock)" : ""}`, active.length ? `${active.length} open, Rs ${rupees(owed)} owed so far` : "Nothing open. No bank owes you money that Owed can see."];
  for (const c of active) lines.push("", headline(c), status(c), ...notes(c));
  if (recoveredPaise) lines.push("", `Recovered so far: Rs ${rupees(recoveredPaise)}`);
  if (active.some((c) => (c.claim?.outstandingPaise ?? 0) > 0)) lines.push("", 'Say "draft case N" for the complaint.');
  const checked = lastScan && new Date(lastScan).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  if (fromFile) lines.push("", `Demo: made-up SMS from a file, not a phone. ${checked ? `Last read: ${checked}` : "Not read yet."}`);
  else lines.push("", checked ? `Phone last read: ${checked}` : "The phone has not been read yet.");
  return lines.join("\n");
}

export function showCase(c: LedgerCase, events: { on_date: string; event: string }[], book: Rulebook): string {
  const lines = [headline(c), status(c), "", `Reference: ${maskRef(c.ref)}`];
  if (c.counterparty) lines.push(`Paid to: ${c.counterparty}`);
  if (c.claim) {
    const r = c.claim.rule;
    lines.push(`Rule: back within T+${r.tat_days}, by ${day(c.claim.deadline)}. Then Rs ${r.per_day_inr} a day.`, `Source: ${book.circular.id}, ${r.para}`);
  }
  lines.push(...notes(c), "", "History:", ...events.map((e) => `${day(e.on_date)}: ${e.event.replaceAll("_", " ")}`));
  return lines.join("\n");
}

const ALERTS: Record<string, string> = { opened: "New stuck payment", owed: "Deadline passed", money_back: "Money is back", recovered: "Compensation received" };

/** One alert per case, led by its most important change. Null when there is nothing worth a ping. */
export function alerts(cases: LedgerCase[], changes: Change[]): string | null {
  const blocks: string[] = [];
  for (const c of cases) {
    const events = changes.filter((x) => x.id === c.id).map((x) => x.event);
    const lead = ["recovered", "money_back", "owed", "opened"].find((e) => events.includes(e));
    if (lead) blocks.push(`${ALERTS[lead]}\n${[headline(c), status(c), ...notes(c)].join("\n")}`);
  }
  return blocks.length ? blocks.join("\n\n") : null;
}

export interface Draft { kind: "bank" | "ombudsman"; text: string }

/** Contains the full reference number, so it goes to the user's chat and never to the model. */
export function draft(c: LedgerCase, book: Rulebook, today: string): Draft {
  if (!isClaim(c)) throw new Error(`Case ${c.id} has no RBI rule to claim under`);
  if (!isActive(c)) throw new Error(`Case ${c.id} is closed`);
  if (c.claim.outstandingPaise === 0) throw new Error(`Nothing is owed on case ${c.id} yet. The bank has until ${day(c.claim.deadline)}`);
  const { claim } = c;
  const kind = c.draftedOn && daysBetween(c.draftedOn, today) >= OMBUDSMAN_AFTER_DAYS ? "ombudsman" : "bank";
  const back = !claim.running;
  const missing = c.amountPaise - c.reversedPaise;
  const file = kind === "bank" ? "bank-complaint.txt" : "rbi-ombudsman.txt";
  const paid = c.compensationPaise ? ` You have paid Rs ${rupees(c.compensationPaise)} of this, so Rs ${rupees(claim.outstandingPaise)} is still due.` : "";
  const values: Record<string, string> = {
    bank: BANK_NAMES[c.bank], channel: claim.rule.label.replace(/^(?!UPI|IMPS|ATM)./, (x) => x.toLowerCase()), ref: c.ref ?? "[reference number from your statement]",
    txn_date: day(c.txnDate), amount: rupees(c.amountPaise), circular: book.circular.id, circular_date: day(book.circular.date),
    para: claim.rule.para, suo_moto_para: book.circular.suo_moto_para, per_day: String(claim.rule.per_day_inr), deadline: day(claim.deadline),
    drafted_on: c.draftedOn ? day(c.draftedOn) : "",
    status: back ? `The money came back on ${day(c.reversalDate!)}, ${days(claim.daysLate)} after the deadline.`
      : c.reversedPaise ? `Only Rs ${rupees(c.reversedPaise)} has come back. Rs ${rupees(missing)} is still missing as of ${day(today)}, ${days(claim.daysLate)} after the deadline.`
      : `As of ${day(today)}, the money has not come back. That is ${days(claim.daysLate)} after the deadline.`,
    claim: (back ? `The compensation due is Rs ${rupees(claim.owedPaise)} (${days(claim.daysLate)} x Rs ${claim.rule.per_day_inr}).`
      : `The compensation due so far is Rs ${rupees(claim.owedPaise)} (${days(claim.daysLate)} x Rs ${claim.rule.per_day_inr}), and it grows by Rs ${claim.rule.per_day_inr} each day until the money is back.`)
      + (kind === "bank" ? paid : paid.replace("You have", "The bank has")),
    ask: back ? `credit Rs ${rupees(claim.outstandingPaise)} to my account` : `return Rs ${rupees(missing)} and credit the compensation due up to the date of return`,
    reversal_attachment: back || c.reversedPaise ? " and the reversal" : "",
  };
  const text = readFileSync(new URL(`../templates/${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n")
    .replace(/\{\{(\w+)\}\}/g, (_, k: string) => { if (!(k in values)) throw new Error(`Unknown field ${k}`); return values[k]!; });
  return { kind, text };
}

