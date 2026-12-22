import { parseWithFallback, type Complete } from "./fallback.ts";
import { admit } from "./intake.ts";
import type { Ledger } from "./ledger.ts";
import { parseSms } from "./parse.ts";
import type { RawSms, Txn } from "./types.ts";

export interface SearchParams { startTime: number; limit: number; offset: number }
export type Search = (params: SearchParams) => Promise<RawSms[]>;

const DAY = 86_400_000;
const BACKFILL_DAYS = 90;
/** sms.search returns at most 200 messages a call. */
const PAGE = 200;
const MAX_PAGES = 50;

/** Counts only, so the summary is safe to print. */
export interface ScanSummary { read: number; notBank: number; possibleCode: number; added: number; unread: number }

/**
 * Reads messages since the cursor, with one day of overlap for late arrivals. The cursor moves only
 * after every page was read, so a dropped connection is retried in full.
 */
export async function scan(ledger: Ledger, search: Search, now: number, complete: Complete | null): Promise<ScanSummary> {
  const cursor = Number(ledger.getMeta("cursor") ?? 0);
  const startTime = cursor ? cursor - DAY : now - BACKFILL_DAYS * DAY;
  const sum: ScanSummary = { read: 0, notBank: 0, possibleCode: 0, added: 0, unread: 0 };
  const txns: Txn[] = [];
  const handled: string[] = [];
  let newest = cursor;

  for (let page = 0; ; page++) {
    if (page === MAX_PAGES) throw new Error("Too many messages in one scan");
    const batch = await search({ startTime, limit: PAGE, offset: page * PAGE });
    sum.read += batch.length;
    for (const m of batch) newest = Math.max(newest, m.date);
    const { admitted, dropped } = admit(batch);
    sum.notBank += dropped.sender;
    sum.possibleCode += dropped.secret;
    for (const { bank, sms } of admitted) {
      if (ledger.isHandled(sms.id)) continue;
      let r = parseSms(sms, bank);
      if (r.status === "unparsed" && complete) {
        // A model outage must not lose the message: it stays unhandled and is retried in the overlap.
        r = await parseWithFallback(sms, bank, complete).catch(() => r);
      }
      if (r.status === "unparsed") { sum.unread++; continue; }
      if (r.status === "parsed") txns.push(r.txn);
      handled.push(sms.id);
    }
    if (batch.length < PAGE) break;
  }

  sum.added = ledger.addTxns(txns);
  for (const id of handled) ledger.markHandled(id);
  if (newest) ledger.setMeta("cursor", String(newest));
  ledger.setMeta("last_scan", String(now));
  return sum;
}
