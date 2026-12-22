import { BANKS } from "./banks/index.ts";
import { istDate } from "./dates.ts";
import { looksSecret } from "./intake.ts";
import { findAmount, findChannel, findCounterparty, findDate, findRef, maskCounterparty, toPaise } from "./extract.ts";
import type { Bank, Channel, Kind, ParseResult, RawSms, Txn } from "./types.ts";

const NOISE: [RegExp, string][] = [
  [/has requested money|collect request|requested (?:rs|inr|₹)|approve the request/i, "collect request"],
  [/will be (?:auto-?)?debited|mandate|autopay|e-?nach|standing instruction/i, "mandate notice"],
  [/pre-?approved|apply now|offer|cashback|reward points|voucher|discount|\bemi\b|\bloan\b|lucky|win\b/i, "promo"],
  [/statement|minimum due|total due|bill (?:is )?(?:due|generated)/i, "statement"],
];

const COMPENSATION = /compensation|penalty (?:credit|for delay)|tat (?:compensation|penalty)/i;
const FAILED = /\bfail(?:ed|ure)\b|unsuccessful|\bdeclined\b|not (?:be )?(?:completed|processed|successful)|could not be (?:completed|processed)|timed?[ -]?out|cash not dispensed|not dispensed/i;
const PENDING = /\bpending\b|under process|being processed|awaiting confirmation|deemed/i;
const REVERSED = /(?<!will be )(?<!shall be )(?<!to be )(?<!not )(?<!not been )(?<!get )(?<!if )\b(?:reversed|credited back|returned to)\b|\breversal (?:of|for|credited)\b/i;
const NO_DEBIT = /(?:not|no amount|without being|hasn't been) (?:been |was )?debited|no money (?:was|has been) debited|insufficient (?:funds|balance)|(?:incorrect|wrong|invalid) (?:upi )?(?:pin|mpin)/i;
const MAYBE_DEBIT = /\bif (?:the )?(?:amount |money |account )?(?:is |was |has been )?debited|debited,? if any|if any amount/i;

/** The kind of non-routine message, or null for an ordinary debit or credit. */
export function classifyEvent(body: string): Exclude<Kind, "debit" | "credit"> | null {
  if (COMPENSATION.test(body) && /credited|paid/i.test(body)) return "compensation";
  if (REVERSED.test(body)) return "reversal";
  if (FAILED.test(body)) return "failed";
  if (PENDING.test(body)) return "pending";
  return null;
}

/** True only when a failure message states, without an "if", that money left the account. */
export function saysDebited(body: string): boolean {
  return /\bdebited\b/i.test(body) && !NO_DEBIT.test(body) && !MAYBE_DEBIT.test(body);
}

export function buildTxn(sms: RawSms, bank: Bank, f: {
  kind: Kind; amountPaise: number; channel: Channel; counterparty?: string | null; source: Txn["source"];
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
  const body = sms.body.trim();
  if (looksSecret(body)) return { status: "ignored", reason: "possible code" };
  const format = BANKS.find((b) => b.bank === bank)!;

  const event = classifyEvent(body);
  const amount = findAmount(body);
  if (event) {
    if (amount === null) return { status: "unparsed", bank, reason: `${event} message without an amount` };
    return { status: "parsed", txn: buildTxn(sms, bank, { kind: event, amountPaise: amount, channel: findChannel(body), source: "rules" }) };
  }

  for (const { kind, re } of format.templates) {
    const m = re.exec(body);
    const paise = m && toPaise(m.groups!.amt!);
    if (paise) {
      return { status: "parsed", txn: buildTxn(sms, bank, { kind, amountPaise: paise, channel: findChannel(body), counterparty: m.groups!.cp?.trim() ?? null, source: "rules" }) };
    }
  }

  for (const [re, reason] of NOISE) if (re.test(body)) return { status: "ignored", reason };
  if (/\brefund(?:ed)?\b/i.test(body)) return { status: "ignored", reason: "merchant refund" };
  // Looks like money moved, but no template knows the format: let the redacted fallback try.
  if (/debited|credited|spent|withdrawn|\bsent\b|\btxn\b|transaction/i.test(body)) {
    return { status: "unparsed", bank, reason: "unknown format" };
  }
  return { status: "ignored", reason: "no transaction" };
}
