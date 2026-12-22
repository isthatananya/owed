export type Bank = "HDFC" | "SBI" | "ICICI" | "AXIS" | "KOTAK" | "PNB";

export type Channel =
  | "upi_p2p" | "upi_merchant" | "upi_unknown" | "imps" | "atm"
  | "card_to_card" | "card_pos" | "card_online" | "wallet_on_us" | "unknown";

export type Kind = "debit" | "failed" | "pending" | "reversal" | "credit" | "compensation";

/** One message as sms.search returns it. */
export interface RawSms { id: string; address: string; body: string; date: number }

/** What Owed keeps from a message. The message text itself is never stored. */
export interface Txn {
  rawId: string;
  bank: Bank;
  kind: Kind;
  direction: "debit" | "credit";
  channel: Channel;
  /** Null only for a failure notice that names a reference but no amount. */
  amountPaise: number | null;
  ref: string | null;
  /** Masked, e.g. "ra***@ybl". */
  counterparty: string | null;
  /** Calendar date of the transaction in IST, YYYY-MM-DD. */
  txnDate: string;
  /** True when txnDate came from the message, false when it is the arrival date. */
  dateFromText: boolean;
  receivedAt: number;
  /** For failed or pending: does the message itself say money left the account? */
  saysDebited: boolean;
  source: "rules" | "llm";
}

export type ParseResult =
  | { status: "parsed"; txn: Txn }
  | { status: "ignored"; reason: string }
  | { status: "unparsed"; bank: Bank; reason: string };

export type Flag = "no_reversal" | "late_reversal" | "partial_reversal" | "duplicate_debit" | "ambiguous_match";

/** A failed debit together with everything that happened to it. */
export interface MatchedCase {
  key: string;
  bank: Bank;
  channel: Channel;
  amountPaise: number;
  ref: string | null;
  counterparty: string | null;
  /** False for a plain duplicate debit, which the circular does not compensate. */
  failed: boolean;
  txnDate: string;
  reversedPaise: number;
  /** Date the full amount was back, or null. */
  reversalDate: string | null;
  compensationPaise: number;
  flags: Flag[];
  txnIds: string[];
}

export type CaseState = "open" | "owed" | "drafted" | "recovered" | "closed_on_time";
