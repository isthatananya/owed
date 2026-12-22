import { DATE_SOURCE, parseBankDate } from "./dates.ts";
import type { Channel } from "./types.ts";

export const AMOUNT_SOURCE = String.raw`(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d{1,2})?`;

export function toPaise(text: string): number | null {
  const n = Number(text.replace(/^(?:rs\.?|inr|₹)\s*/i, "").replaceAll(",", ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

/** First amount that is not a balance or a limit. */
export function findAmount(body: string): number | null {
  // SBI writes "debited by 500.0" with no currency sign.
  const bare = /\b(?:debited|credited) by ([\d,]+(?:\.\d{1,2})?)(?![\d-])/i.exec(body);
  if (bare) return toPaise(bare[1]!);
  const re = new RegExp(AMOUNT_SOURCE, "gi");
  for (const m of body.matchAll(re)) {
    const before = body.slice(Math.max(0, m.index - 22), m.index);
    if (/(?:bal(?:ance)?|lmt|limit|avl)\b[^a-z]*(?:is)?[^a-z]*$/i.test(before)) continue;
    const paise = toPaise(m[0]);
    if (paise) return paise;
  }
  return null;
}

export function findDate(body: string): string | null {
  for (const m of body.matchAll(new RegExp(`(?<![\\d/-])(?:${DATE_SOURCE})`, "gi"))) {
    const d = parseBankDate(m[0]);
    if (d) return d;
  }
  return null;
}

/** UPI reference or RRN: 12 digits. A labelled 6 to 16 digit number also counts. Phone numbers with a 91 prefix do not. */
export function findRef(body: string): string | null {
  const labelled = /(?:ref(?:erence)?|rrn|utr|txn\s*id|transaction\s*(?:id|number))\s*(?:no|number|id)?\s*[.:#-]*\s*(?:is\s+)?(\d{6,16})(?!\d)/i.exec(body);
  if (labelled) return labelled[1]!;
  return /(?:upi|imps|p2a|p2m)\s*[-/:]?\s*(\d{12})(?!\d)/i.exec(body)?.[1] ?? /(?<![\d+])(?!91[6-9]\d{9})(\d{12})(?!\d)/.exec(body)?.[1] ?? null;
}

const VPA = /(?<![\w.-])([\w.-]{2,})@([a-z][a-z0-9]{1,})(?![\w.])/i;

export function findCounterparty(body: string): string | null {
  const vpa = VPA.exec(body);
  if (vpa) return `${vpa[1]}@${vpa[2]}`;
  const named = /(?:trf to|transfer from|\bto|\bat|\bfrom)\s+([A-Z][A-Za-z&.' ]{1,40}?)(?=\s*(?:\n|\.|;|,|\bon\b|\bref|\bupi\b|\(|$))/.exec(body);
  const name = named?.[1]?.trim();
  if (!name || /\b(?:bank|a\/?c|acct|account|your|card)\b/i.test(name)) return null;
  return name;
}

export function maskCounterparty(cp: string | null): string | null {
  if (!cp) return null;
  const [user, handle] = cp.split("@") as [string, string | undefined];
  const masked = `${user.slice(0, 2)}***`;
  return handle ? `${masked}@${handle}` : masked;
}

const MERCHANT_VPA = /(?:qr[\w.-]*@|^paytm-|bharatpe|^q\d{6,}@|razorpay|@rzp|\.rzp@|^gpay-\d|payu|cashfree|billdesk|ccavenue|^vyapar|merchant)/i;

/** Person or merchant is claimed only on positive evidence. Otherwise upi_unknown. */
export function findChannel(body: string): Channel {
  if (/\batm\b|cash\s+(?:not\s+dispensed|dispens|withdraw)|cash wdl/i.test(body)) return "atm";
  if (/card\s*(?:to|2)\s*card/i.test(body)) return "card_to_card";
  if (/\bimps\b/i.test(body)) return "imps";
  if (/\bwallet\b/i.test(body) && !/\bupi\b/i.test(body)) return "wallet_on_us";
  const vpa = VPA.exec(body)?.[0];
  if (/\bupi\b|\bvpa\b/i.test(body) || vpa) {
    if (/\bp2m\b|\bmerchant\b/i.test(body) || (vpa && MERCHANT_VPA.test(vpa))) return "upi_merchant";
    // A mobile number, whole or masked like 98765XXXXX, means a person.
    if (/\bp2[ap]\b/i.test(body) || /\bto\s+(?:91)?[6-9]\d{4}[x*]{5}(?!\w)/i.test(body) || (vpa && /^(?:91)?[6-9]\d{9}(?:-\d)?@/.test(vpa))) return "upi_p2p";
    return "upi_unknown";
  }
  if (/\bcard\b/i.test(body)) {
    if (/\bpos\b|swipe|tap\b|charge\s*slip/i.test(body)) return "card_pos";
    if (/e-?com|online|internet|website/i.test(body)) return "card_online";
    // Both card payment rows are T+5, so an unlabelled card payment is safe as PoS.
    return "card_pos";
  }
  return "unknown";
}
