import type { Bank, Channel, Kind, MatchedCase, RawSms, Txn } from "../skill/owed/lib/types.ts";

export const at = (date: string, time = "14:00") => Date.parse(`${date}T${time}:00+05:30`);
export const sms = (body: string, date = "2026-12-12", address = "AD-HDFCBK-S", id = "m1"): RawSms => ({ id, address, body, date: at(date) });

let n = 0;
export function txn(kind: Kind, date: string, over: Partial<Txn> = {}): Txn {
  return {
    rawId: `t${++n}`, bank: "HDFC", kind, direction: kind === "debit" || kind === "failed" || kind === "pending" ? "debit" : "credit",
    channel: "upi_p2p", amountPaise: 50000, ref: "634512345678", counterparty: "ra***@ybl", txnDate: date, dateFromText: true,
    receivedAt: at(date) + n * 3_600_000 / 100, saysDebited: kind === "debit", source: "rules", ...over,
  };
}

export function matched(channel: Channel, txnDate: string, over: Partial<MatchedCase> = {}): MatchedCase {
  return {
    key: "k", bank: "HDFC" as Bank, channel, amountPaise: 50000, ref: null, counterparty: null, failed: true, txnDate,
    reversedPaise: 0, reversalDate: null, compensationPaise: 0, flags: [], txnIds: [], ...over,
  };
}
