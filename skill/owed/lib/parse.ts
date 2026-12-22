import { istDate } from "./dates.ts";
import { looksSecret } from "./intake.ts";
import { findAmount, findChannel, findCounterparty, findDate, findRef, maskCounterparty } from "./extract.ts";
import type { Bank, Channel, Kind, ParseResult, RawSms, Txn } from "./types.ts";

const NOISE: [RegExp, string][] = [
  [/has requested money|collect request|requested (?:rs|inr|₹)|approve the request/i, "collect request"],
  [/will be (?:auto-?)?debited|mandate|auto-?\s?pay|e-?nach|standing instruction/i, "mandate notice"],
  [/pre-?approved|apply now|offer|cashback|reward points|voucher|discount|\bemi\b|\bloan\b|lucky|win\b/i, "promo"],
  [/statement|minimum due|total due|bill (?:is )?(?:due|generated)/i, "statement"],
];

const COMPENSATION = /compensation|penalty (?:credit|for delay)|tat (?:compensation|penalty)/i;
const FAILED = /\bfail(?:ed|ure|s)?\b|unsuccessful|\bdeclined\b|not (?:be )?(?:completed|processed|successful)|could not be (?:completed|processed)|timed?[ -]?out|(?:not|not be) dispensed/i;
const PENDING = /\bpending\b|under process|being processed|awaiting confirmation|deemed/i;
const REVERSED = /(?<!will be )(?<!shall be )(?<!to be )(?<!not )(?<!not been )(?<!get )(?<!if )\b(?:reversed|credited back|returned to)\b|\breversal (?:of|for|credited)\b/i;
const NO_DEBIT = /(?:not|no amount|without being|hasn't been) (?:been |was )?debited|no money (?:was|has been) debited|insufficient (?:funds|balance)|(?:incorrect|wrong|invalid) (?:upi )?(?:pin|mpin)/i;
const MAYBE_DEBIT = /\bif (?:the )?(?:amount |money |account )?(?:is |was |has been )?debited|debited,? if any|if any amount/i;

const DEBIT_VERB = /\b(?:debited|debit:|dr\.? from|withdrawal|spent|withdrawn|deducted|(?:have |has )paid|used for (?:rs|inr|₹)|purchase of|sent (?:rs|inr|₹)|(?:payment|txn|transaction) successful|transaction (?:of|number \d+ for) (?:rs|inr|₹))/i;
const CREDIT_VERB = /\b(?:credited|credit of|cr\.? to|deposited|received (?:rs|inr|₹))/i;

/** Boilerplate like "If cash not dispensed, refund will follow" says nothing about this payment. */
const CONDITIONAL = /\b(?:if|in case)\b[^.\n]*/gi;

/** NFKC turns the styled Unicode letters some senders use into plain ones. */
export function clean(body: string): string {
  return body.normalize("NFKC").trim();
}

/** The kind of non-routine message, or null for an ordinary debit or credit. */
export function classifyEvent(body: string): Exclude<Kind, "debit" | "credit"> | null {
  if (/already paid|duplicate request/i.test(body)) return null;
  if (COMPENSATION.test(body) && /credited|paid/i.test(body)) return "compensation";
  if (REVERSED.test(body)) return "reversal";
  // "Credit of Rs 450 received against failed txn": the money is already in, whatever word is used.
  if (creditedForFailure(body)) return "reversal";
  if (FAILED.test(body.replace(CONDITIONAL, ""))) return "failed";
  if (PENDING.test(body)) return "pending";
  return null;
}

function creditedForFailure(body: string): boolean {
  const credit = CREDIT_VERB.exec(body);
  if (!credit || /(?:will|shall|to|if|not|not been) (?:be |get )?$/i.test(body.slice(0, credit.index))) return false;
  // "Rs 500 debited, could not be credited": a debit verb first means this is the failure itself.
  if ((DEBIT_VERB.exec(body)?.index ?? Infinity) < credit.index) return false;
  return /\b(?:failed|unsuccessful|declined|reversal|not dispensed)\b/i.test(body);
}

/** True only when a failure message states, without an "if", that money left the account. */
export function saysDebited(body: string): boolean {
  return /\bdebited\b/i.test(body) && !NO_DEBIT.test(body) && !MAYBE_DEBIT.test(body);
}

export function buildTxn(sms: RawSms, bank: Bank, f: {
  kind: Kind; amountPaise: number | null; channel: Channel; counterparty?: string | null; source: Txn["source"];
}): Txn {
  const fromText = findDate(sms.body);
  const received = istDate(sms.date);
  // A date after the message arrived is a due date or a misread, not the transaction date.
  const usable = fromText !== null && fromText <= received;
  return {
    rawId: sms.id, bank, kind: f.kind,
    direction: f.kind === "credit" || f.kind === "reversal" || f.kind === "compensation" ? "credit" : "debit",
    channel: f.channel, amountPaise: f.amountPaise, ref: findRef(sms.body),
    counterparty: maskCounterparty(f.counterparty ?? findCounterparty(sms.body)),
    txnDate: usable ? fromText : received, dateFromText: usable,
    receivedAt: sms.date,
    saysDebited: f.kind === "debit" || ((f.kind === "failed" || f.kind === "pending") && saysDebited(sms.body)),
    source: f.source,
  };
}

/** Expects a message that passed admit(). The secret check is repeated as a second lock. */
export function parseSms(sms: RawSms, bank: Bank): ParseResult {
  const body = clean(sms.body);
  sms = { ...sms, body };
  if (looksSecret(body)) return { status: "ignored", reason: "possible code" };

  const event = classifyEvent(body);
  const amount = findAmount(body);
  if (event) {
    const usable = amount !== null || ((event === "failed" || event === "pending") && findRef(body) !== null);
    if (!usable) return { status: "unparsed", bank, reason: `${event} message without an amount` };
    return { status: "parsed", txn: buildTxn(sms, bank, { kind: event, amountPaise: amount, channel: findChannel(body), source: "rules" }) };
  }

  for (const [re, reason] of NOISE) if (re.test(body)) return { status: "ignored", reason };
  if (/\brefund(?:ed)?\b/i.test(body.replace(CONDITIONAL, ""))) {
    // Some banks call a reversal a refund. With a reference it goes on as a plain credit, which the matcher
    // accepts only when that reference is a known failed payment.
    if (amount === null || !CREDIT_VERB.test(body) || !findRef(body)) return { status: "ignored", reason: "merchant refund" };
    return { status: "parsed", txn: buildTxn(sms, bank, { kind: "credit", amountPaise: amount, channel: findChannel(body), source: "rules" }) };
  }

  // The first money verb decides: "Acct XX1 debited for Rs 5; SHOP credited" is a debit.
  const debit = DEBIT_VERB.exec(body)?.index ?? Infinity;
  const credit = CREDIT_VERB.exec(body)?.index ?? Infinity;
  if (amount !== null && debit !== credit) {
    return { status: "parsed", txn: buildTxn(sms, bank, { kind: debit < credit ? "debit" : "credit", amountPaise: amount, channel: findChannel(body), source: "rules" }) };
  }
  // Mentions a payment in wording the rules do not know: let the redacted fallback try.
  if (amount !== null && /\b(?:txn|transaction|payment|transfer|paid|upi|imps)\b/i.test(body)) {
    return { status: "unparsed", bank, reason: "unknown wording" };
  }
  return { status: "ignored", reason: "no transaction" };
}
