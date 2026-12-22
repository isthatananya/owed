import { daysBetween, istDate } from "./dates.ts";
import type { Channel, Flag, MatchedCase, Txn } from "./types.ts";

const RESEND_WINDOW_MS = 10 * 60_000;
/** Without a reference, a failure notice must follow its debit within this many days. */
const FAILURE_WINDOW_DAYS = 1;
/** Without a reference, a reversal is only paired within this many days. */
const REVERSAL_WINDOW_DAYS = 45;

export interface MatchResult {
  cases: MatchedCase[];
  /** Reversals and compensation credits that could not be tied to one case. */
  unmatched: Txn[];
}

/** A message with an amount. Everything except a bare failure notice. */
type Sized = Txn & { amountPaise: number };

interface Draft { case: MatchedCase; events: Txn[]; credits: Sized[]; moneyLeft: boolean; failed: boolean }

const sameRef = (a: { ref: string | null; bank: string }, b: { ref: string | null; bank: string }) =>
  a.ref !== null && a.ref === b.ref && a.bank === b.bank;

function specificity(c: Channel): number {
  return c === "unknown" ? 0 : c === "upi_unknown" ? 1 : 2;
}

function newDraft(t: Sized): Draft {
  return {
    case: {
      key: t.ref ? `${t.bank}:${t.ref}` : `${t.bank}:${t.rawId}`,
      bank: t.bank, channel: t.channel, amountPaise: t.amountPaise, ref: t.ref, counterparty: t.counterparty, failed: false,
      txnDate: t.txnDate, reversedPaise: 0, reversalDate: null, compensationPaise: 0, flags: [], txnIds: [],
    },
    events: [], credits: [], moneyLeft: false, failed: false,
  };
}

function attach(d: Draft, t: Txn): void {
  const c = d.case;
  d.events.push(t);
  c.txnIds.push(t.rawId);
  c.ref ??= t.ref;
  c.counterparty ??= t.counterparty;
  if (specificity(t.channel) > specificity(c.channel)) c.channel = t.channel;
  if (t.kind === "debit" || t.kind === "failed" || t.kind === "pending") {
    d.moneyLeft ||= t.saysDebited;
    d.failed ||= t.kind !== "debit";
    // The debit message is the best witness for the transaction date and amount.
    if (t.kind === "debit") { c.txnDate = t.txnDate; c.amountPaise = t.amountPaise!; }
  }
}

/** Drops a message the bank or phone delivered twice. */
function dropResends(txns: Txn[]): Txn[] {
  const kept: Txn[] = [];
  for (const t of txns) {
    const twin = kept.some((k) => sameRef(k, t) && k.kind === t.kind && k.amountPaise === t.amountPaise
      && Math.abs(k.receivedAt - t.receivedAt) <= RESEND_WINDOW_MS);
    if (!twin) kept.push(t);
  }
  return kept;
}

/**
 * Pairs debits, failures, reversals and compensation. A case needs evidence of both halves:
 * money left the account, and the payment failed (a failure notice, or the money coming back).
 */
export function matchTxns(input: Txn[]): MatchResult {
  const txns = dropResends([...input].sort((a, b) => a.receivedAt - b.receivedAt || a.rawId.localeCompare(b.rawId)));
  const drafts: Draft[] = [];
  const unmatched: Txn[] = [];
  const is = (...kinds: Txn["kind"][]) => txns.filter((t) => kinds.includes(t.kind));
  const sized = (...kinds: Txn["kind"][]) => is(...kinds).filter((t): t is Sized => t.amountPaise !== null);

  for (const t of sized("debit")) {
    const twin = drafts.find((d) => sameRef(d.case, t));
    if (twin) {
      twin.case.txnIds.push(t.rawId);
      if (!twin.case.flags.includes("duplicate_debit")) twin.case.flags.push("duplicate_debit");
      continue;
    }
    const d = newDraft(t);
    attach(d, t);
    drafts.push(d);
  }

  for (const t of is("failed", "pending")) {
    let d = drafts.find((x) => sameRef(x.case, t));
    // A shared reference is proof. Without one, accept only a single close candidate.
    if (!d) {
      const near = drafts.filter((x) => !x.failed && x.case.bank === t.bank && x.case.amountPaise === t.amountPaise
        && (x.case.ref === null || t.ref === null) && Math.abs(daysBetween(x.case.txnDate, t.txnDate)) <= FAILURE_WINDOW_DAYS);
      if (near.length === 1) d = near[0];
    }
    if (!d) {
      // No amount and no debit with this reference: nothing to claim on.
      if (t.amountPaise === null) continue;
      d = newDraft(t as Sized);
      drafts.push(d);
    }
    attach(d, t);
  }

  for (const t of sized("reversal", "credit")) {
    // A plain credit counts only on a payment already known to have failed. Otherwise a transfer
    // between two accounts at one bank, which shares a reference, would look like a failure.
    let d = drafts.find((x) => sameRef(x.case, t) && (t.kind === "reversal" || x.failed));
    if (!d && t.kind === "reversal") {
      const open = drafts.filter((x) => x.failed && x.case.bank === t.bank && x.case.amountPaise === t.amountPaise
        && x.case.reversedPaise < x.case.amountPaise && (x.case.ref === null || t.ref === null)
        && daysBetween(x.case.txnDate, t.txnDate) >= 0 && daysBetween(x.case.txnDate, t.txnDate) <= REVERSAL_WINDOW_DAYS);
      if (open.length === 1) d = open[0];
      else for (const x of open) if (!x.case.flags.includes("ambiguous_match")) x.case.flags.push("ambiguous_match");
    }
    if (!d) { if (t.kind === "reversal") unmatched.push(t); continue; }
    d.case.txnIds.push(t.rawId);
    d.credits.push(t);
    // Money that came back proves it left, and that the payment did not stand.
    d.moneyLeft = d.failed = true;
    d.case.reversedPaise += t.amountPaise;
    if (specificity(t.channel) > specificity(d.case.channel)) d.case.channel = t.channel;
  }

  for (const t of sized("compensation")) {
    let d = drafts.find((x) => x.failed && sameRef(x.case, t));
    if (!d && t.ref === null) {
      const candidates = drafts.filter((x) => x.failed && x.moneyLeft && x.case.bank === t.bank);
      if (candidates.length === 1) d = candidates[0];
    }
    if (!d) { unmatched.push(t); continue; }
    d.case.txnIds.push(t.rawId);
    d.case.compensationPaise += t.amountPaise;
  }

  const cases = drafts
    .filter((d) => (d.failed && d.moneyLeft) || d.case.flags.includes("duplicate_debit"))
    .map(({ case: c, credits, failed, moneyLeft }) => {
      c.failed = failed && moneyLeft;
      if (c.reversedPaise >= c.amountPaise) c.reversalDate = creditDate(credits, c);
      else if (c.reversedPaise > 0) c.flags.push("partial_reversal");
      return c;
    });
  return { cases, unmatched };
}

/**
 * The day the running total reached the full amount. A date printed in the message wins when it is
 * after the transaction, so a late SMS never adds days. If the message prints only the original
 * transaction date, the arrival date is used.
 */
function creditDate(credits: Sized[], c: MatchedCase): string {
  let sum = 0;
  for (const t of credits) {
    sum += t.amountPaise;
    if (sum >= c.amountPaise) return t.dateFromText && t.txnDate > c.txnDate ? t.txnDate : istDate(t.receivedAt);
  }
  throw new Error("creditDate called before the full amount was back");
}

/** Adds the flags that depend on the deadline. */
export function allFlags(c: MatchedCase, daysLate: number): Flag[] {
  if (!c.failed) return c.flags;
  if (c.reversalDate) return daysLate > 0 ? [...c.flags, "late_reversal"] : c.flags;
  return c.reversedPaise === 0 ? [...c.flags, "no_reversal"] : c.flags;
}
