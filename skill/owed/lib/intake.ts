import type { Bank, RawSms } from "./types.ts";
import { AMOUNT_SOURCE } from "./extract.ts";
import { DATE_SOURCE } from "./dates.ts";

// First gate for every message. Anything dropped here is never parsed, stored, logged or sent to a model.
// sms.search can filter only by phone number, not by a sender ID such as HDFCBK, so this runs in memory
// on the gateway right after the read.

/** Exact DLT sender headers, without the operator prefix (AD-) or type suffix (-S). */
export const SENDERS: Record<Bank, string[]> = {
  HDFC: ["HDFCBK", "HDFCBN"],
  SBI: ["SBIINB", "SBIUPI", "SBIPSG", "ATMSBI", "CBSSBI", "SBIBNK", "SBICRD"],
  ICICI: ["ICICIB", "ICICIT", "ICICBK"],
  AXIS: ["AXISBK", "AXISBN"],
  KOTAK: ["KOTAKB", "KOTAKM"],
  PNB: ["PNBSMS", "PNBBNK"],
};

const HEADER = /^(?:[A-Z]{2}-)?([A-Z]{6})(?:-[STPG])?$/;

/** Emulators may only accept numeric senders, so demos can map them: "5550001=HDFCBK,5550002=SBIUPI". */
export function parseAliases(spec: string | undefined): Map<string, string> {
  return new Map((spec ?? "").split(",").map((p) => p.trim().split("=")).filter((p) => p.length === 2)
    .map(([from, to]) => [from!.replace(/\D/g, ""), to!.toUpperCase()]));
}

export function bankForSender(address: string | null | undefined, aliases: Map<string, string> = new Map()): Bank | null {
  const raw = (address ?? "").trim().toUpperCase();
  const header = aliases.get(raw.replace(/\D/g, "")) ?? HEADER.exec(raw)?.[1];
  if (!header) return null;
  return (Object.keys(SENDERS) as Bank[]).find((b) => SENDERS[b].includes(header)) ?? null;
}

const SECRET_WORDS = /\botps?\b|one[\s-]*time[\s-]*(?:password|passcode|pin|code)|(?:do\s*not|don'?t|never)\s+(?:share|disclose)|verification\s+code|passcode/i;

// Numbers whose meaning is known. They are removed before looking for a loose 4 to 8 digit code.
const EXPLAINED = new RegExp([
  AMOUNT_SOURCE,
  String.raw`(?:debited|credited) by [\d,]+(?:\.\d{1,2})?`,
  DATE_SOURCE,
  String.raw`\d{1,2}:\d{2}(?::\d{2})?`,
  String.raw`[\w.-]+@[\w.-]+`,
  String.raw`https?://\S+`,
  String.raw`(?:a/?c|acct|account|card)(?:\s*(?:no\.?|ending(?: with| in)?))?\s*[x*]*\d{3,6}\b`,
  String.raw`(?:ref(?:erence)?|rrn|utr|txn|transaction)\s*(?:no|number|id)?\s*[.:#-]*\s*\d{4,16}\b`,
  String.raw`(?:call|dial|helpline)\s*(?:on\s*)?1(?:800|860)[\d -]{4,9}`,
].map((s) => `(?:${s})`).join("|"), "gi");

/** True for OTPs and anything resembling one. An unexplained 4 to 8 digit number is enough. */
export function looksSecret(body: string): boolean {
  if (SECRET_WORDS.test(body)) return true;
  return /(?<![\p{L}\d*])\d{4,8}(?![\p{L}\d])/u.test(body.replace(EXPLAINED, " ").replace(/(\d{3,4})[ -](\d{3,4})(?!\d)/g, "$1$2"));
}

export interface Admitted { bank: Bank; sms: RawSms }
export interface IntakeResult { admitted: Admitted[]; dropped: { sender: number; secret: number } }

/** Returns only bank messages with no secrets, plus drop counts that are safe to log. */
export function admit(messages: RawSms[], aliases?: Map<string, string>): IntakeResult {
  const out: IntakeResult = { admitted: [], dropped: { sender: 0, secret: 0 } };
  for (const sms of messages) {
    const bank = bankForSender(sms.address, aliases);
    if (!bank) out.dropped.sender++;
    else if (looksSecret(sms.body ?? "")) out.dropped.secret++;
    else out.admitted.push({ bank, sms });
  }
  return out;
}
