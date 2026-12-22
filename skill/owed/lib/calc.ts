import { addDays, daysBetween } from "./dates.ts";
import { ruleFor, type Rule, type Rulebook } from "./rules.ts";
import type { MatchedCase } from "./types.ts";

export interface Claim {
  rule: Rule;
  /** True when the SMS did not say person or merchant and the longer deadline was used. */
  assumed: boolean;
  /** Last day the bank could reverse without owing anything. */
  deadline: string;
  daysLate: number;
  owedPaise: number;
  /** Owed minus compensation already credited. */
  outstandingPaise: number;
  /** Still growing, because the money is not fully back. */
  running: boolean;
}

/** Rs 100 per calendar day after the deadline, until the full amount is back. */
export function claimFor(c: MatchedCase, book: Rulebook, todayDate: string): Claim | null {
  if (!c.failed) return null;
  const found = ruleFor(book, c.channel);
  if (!found) return null;
  const deadline = addDays(c.txnDate, found.rule.tat_days);
  // A reversal dated after "today" has not happened yet (possible with OWED_NOW).
  const back = c.reversalDate !== null && c.reversalDate <= todayDate ? c.reversalDate : null;
  const daysLate = Math.max(0, daysBetween(deadline, back ?? todayDate));
  const owedPaise = daysLate * found.rule.per_day_inr * 100;
  return {
    ...found, deadline, daysLate, owedPaise,
    outstandingPaise: Math.max(0, owedPaise - c.compensationPaise),
    running: back === null,
  };
}
