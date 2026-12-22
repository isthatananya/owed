import { AMOUNT_SOURCE } from "./extract.ts";
import { DATE_SOURCE } from "./dates.ts";

// Redaction by allowlist: a word survives only if it is ordinary banking vocabulary.
// Names, UPI IDs, references and account digits are never on the list, so they cannot leak.
const SAFE = new Set(`a about account ac acct after all amount an and any are as at atm auto axis back balance bal bank
be been being beneficiary by call card cash charge check completed compensation confirmation could credit credited customer date day days
dear debit debited declined deemed delay dispensed do due entry error failed failure for from funds goods hdfc has have
icici if imps in incorrect india info initiated inr insufficient into is issue it kotak late limit machine merchant message money net no not of on
online or our out paid payment pending person pin pnb pos process processed processing purchase received ref reference refund refunded reversal reversed returned rrn rs
sbi sent server service slip soon spent status successful successfully technical the this timeout to towards transaction transfer transferred trf txn unable
unsuccessful upi us using via vpa wallet was were will with withdrawal withdrawn within working you your`.split(/\s+/));

const TOKEN = new RegExp(`(?<amount>${AMOUNT_SOURCE})|(?<date>(?<![\\d/-])(?:${DATE_SOURCE}))|(?<vpa>[\\w.-]+@[\\w.-]+)|(?<url>https?://\\S+|www\\.\\S+)|(?<word>[\\p{L}\\p{M}]+)|(?<num>[\\p{L}\\p{M}\\d*]*\\d[\\p{L}\\p{M}\\d*]*)`, "giu");

export function redact(body: string): string {
  return body.replace(TOKEN, (match, ...args) => {
    const g = args.at(-1) as Record<string, string | undefined>;
    const offset = args.at(-3) as number;
    if (g.amount) return /bal(?:ance)?\b[^a-z]*(?:is)?[^a-z]*$/i.test(body.slice(Math.max(0, offset - 16), offset)) ? "[BALANCE]" : match;
    if (g.date) return match;
    if (g.vpa) return "[UPI_ID]";
    if (g.url) return "[LINK]";
    if (g.num) return "[NUM]";
    return SAFE.has(match.toLowerCase()) ? match : "[X]";
  });
}
